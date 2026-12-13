/**
 * Validación local de las cargas que propone el coach.
 *
 * Las cifras solo se conservan si el historial contiene una serie terminada
 * de ese mismo ejercicio. Con historial se admiten cargas ya demostradas y,
 * como máximo, el siguiente escalón: con discos se calcula en el inventario
 * actual; en máquinas y material fijo se usa el incremento del perfil. Las cargas con discos se ajustan al montaje más cercano dentro del límite.
 * `0` para peso corporal y `null`/ausencia (sin prescripción) se conservan.
 *
 * Función pura: no modifica el payload ni consulta estado global.
 */
import { checkedPairs, type MountItem, type MountContext } from './mounts';
import { norm } from '@/domain/text';
import { adaptiveLoadOptions } from '@/domain/adaptive';
import { fmtN } from '@/domain/format';
import { round } from '@/domain/num';
import { inventory, solvePlates } from '@/domain/plates';
import { fromKg, toKg } from '@/domain/units';
import type { EquipmentMap } from '@/domain/data';
import type { Exercise, Session, Settings, Unit } from '@/domain/types';

export interface CoachWeightSnapshot {
  settings: MountContext['settings'] & Pick<Settings, 'increment'>;
  sessions: readonly Session[];
  equipment: EquipmentMap;
  exercises: readonly Exercise[];
}

export interface CoachWeightValidation {
  payload: unknown;
  /** Avisos resumidos; cada ejercicio aparece como máximo una vez. */
  warnings: string[];
}

interface ExerciseHistory {
  /** mayor peso de la última sesión que tuvo series completadas válidas */
  max: number;
  failed: boolean;
  at: string;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function resolvedExercise(
  item: Record<string, unknown>,
  exercises: readonly Exercise[],
): Exercise | undefined {
  const id = typeof item.exId === 'string' ? item.exId : '';
  if (id) {
    const byId = exercises.find((exercise) => exercise.id === id);
    if (byId) return byId;
  }
  const name = typeof item.name === 'string' ? norm(item.name) : '';
  if (!name) return undefined;
  const matches = exercises.filter((exercise) => norm(exercise.name) === name);
  return matches.length === 1 ? matches[0] : undefined;
}

function histories(sessions: readonly Session[], unit: Unit): Map<string, ExerciseHistory> {
  const out = new Map<string, ExerciseHistory>();
  for (const session of sessions) {
    if (!session || (session.unit !== 'kg' && session.unit !== 'lb')) continue;
    const at = String(session.endedAt || session.startedAt || session.date || '');
    for (const entry of session.entries ?? []) {
      if (!entry || typeof entry.exId !== 'string' || !entry.exId) continue;
      const valid = (entry.sets ?? []).filter(
        (set) =>
          set.done === true &&
          typeof set.weight === 'number' &&
          Number.isFinite(set.weight) &&
          set.weight > 0,
      );
      if (!valid.length) continue;
      const previous = out.get(entry.exId);
      if (previous && previous.at > at) continue;
      const max = Math.max(...valid.map((set) => fromKg(toKg(set.weight, session.unit), unit)));
      const failed =
        entry.adaptation?.feedback === 'difficulty' ||
        valid.some(
          (set) => typeof set.rpe === 'number' && Number.isFinite(set.rpe) && set.rpe >= 8.5,
        );
      if (previous?.at === at) {
        out.set(entry.exId, {
          max: Math.max(previous.max, max),
          failed: previous.failed || failed,
          at,
        });
      } else {
        out.set(entry.exId, { max, failed, at });
      }
    }
  }
  return out;
}

function needsDiscs(exercise: Exercise): boolean {
  /* Solo estos materiales usan discos ajustables. Barras fijas, mancuernas
     fijas y máquinas tienen cargas propias, aunque no haya inventario. */
  return /(^|[&|])\s*(barra_olimpica|barra_ez|mancuernas_ajustables)\s*($|[&|])/.test(
    String(exercise.equip ?? '').toLowerCase(),
  );
}

function validateWeight(
  raw: unknown,
  exercise: Exercise | undefined,
  history: Map<string, ExerciseHistory>,
  snap: CoachWeightSnapshot,
): { keep: boolean; weight?: number; reason?: string } {
  if (raw === undefined) return { keep: true };
  if (raw === null) return { keep: true };
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 500) {
    return { keep: false, reason: 'peso inválido' };
  }
  if (raw === 0) {
    return exercise && (exercise.bw || !exercise.equip)
      ? { keep: true, weight: 0 }
      : { keep: false, reason: 'peso corporal no confirmado' };
  }
  if (!exercise) return { keep: false, reason: 'ejercicio sin referencia fiable' };
  const evidence = history.get(exercise.id);
  if (!evidence) return { keep: false, reason: 'sin historial fiable' };

  let maxAllowed = evidence.max + (evidence.failed ? 0 : Math.max(0, snap.settings.increment || 0));
  if (!exercise.bw && needsDiscs(exercise) && snap.settings.plateModes[exercise.id] !== 'none') {
    if (!inventory(snap.settings.plates).length)
      return { keep: false, reason: 'inventario de discos desconocido o vacío' };
    const unit = snap.settings.units;
    const opts = {
      plates: snap.settings.plates,
      bars: snap.settings.bars,
      unit,
      ...adaptiveLoadOptions(exercise, snap.settings, snap.equipment),
    };
    const display = (kg: number) => round(fromKg(kg, unit), 2);
    const previous = solvePlates(evidence.max, opts);
    const next =
      display(previous.achieveKg) > round(evidence.max, 2) ? previous.achieveKg : previous.aboveKg;
    maxAllowed = !evidence.failed && next !== null ? display(next) : round(evidence.max, 2);
    if (raw > display(previous.maxKg) + 1e-8)
      return { keep: false, reason: 'supera el siguiente escalón respaldado por historial' };
    const solved = solvePlates(raw, opts);
    const weight = display(solved.achieveKg);
    if (weight > maxAllowed)
      return { keep: false, reason: 'supera el siguiente escalón respaldado por historial' };
    if (weight <= 0) return { keep: false, reason: 'carga no montable dentro del límite' };
    return { keep: true, weight };
  }
  if (raw > maxAllowed + 0.1)
    return { keep: false, reason: 'supera el siguiente escalón respaldado por historial' };
  return { keep: true, weight: raw };
}

/**
 * Valida pesos en sugerencias, planes semanales y bloques de rutina del chat.
 * Acepta payload directo o envuelto en `routine`; devuelve una copia con las
 * cargas no justificadas retiradas (campo omitido) y avisos de lectura humana.
 */
export function validateCoachPayloadWeights(
  payload: unknown,
  snap: CoachWeightSnapshot,
): CoachWeightValidation {
  const history = histories(snap.sessions, snap.settings.units);
  const warnings: string[] = [];
  const warned = new Set<string>();

  const warn = (item: Record<string, unknown>, reason: string): void => {
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Ejercicio';
    const message = `${name}: se omitió la carga (${reason}).`;
    if (!warned.has(message)) {
      warned.add(message);
      warnings.push(message);
    }
  };

  const adjusted = (item: Record<string, unknown>, raw: unknown, weight?: number) => {
    if (typeof raw !== 'number' || weight === undefined || raw === weight) return;
    const name = typeof item.name === 'string' ? item.name : 'Ejercicio';
    const message = `${name}: carga ajustada de ${fmtN(raw, 2)} a ${fmtN(weight, 2)} ${snap.settings.units} según tus discos.`;
    if (!warned.has(message)) {
      warned.add(message);
      warnings.push(message);
    }
    delete item.basis;
  };

  const cleanExercise = (value: unknown): unknown => {
    const item = record(value);
    if (!item) return value;
    const exercise = resolvedExercise(item, snap.exercises);
    const copy: Record<string, unknown> = { ...item };
    const main = validateWeight(item.weight, exercise, history, snap);
    if (main.keep) {
      adjusted(copy, item.weight, main.weight);
      if (item.weight !== undefined && item.weight !== null) copy.weight = main.weight;
    } else {
      delete copy.weight;
      delete copy.basis;
      warn(item, main.reason ?? 'no validada');
    }

    const recommendation = record(item.recommendation);
    if (recommendation && Array.isArray(recommendation.sets)) {
      const sets = (recommendation.sets as unknown[]).map((value) => {
        const set = record(value);
        if (!set || set.weight === undefined || set.weight === null) return value;
        const checked = validateWeight(set.weight, exercise, history, snap);
        if (checked.keep) {
          adjusted(copy, set.weight, checked.weight);
          return { ...set, weight: checked.weight };
        }
        warn(item, checked.reason ?? 'recomendación no validada');
        return { ...set, weight: null };
      });
      copy.recommendation = { ...recommendation, sets };
    }
    return copy;
  };

  const cleanList = (value: unknown[]): unknown => {
    const cleaned = value.map(cleanExercise);
    const mounts = cleaned.map((row): MountItem => {
      const item = record(row);
      if (!item || typeof item.superset !== 'string' || !item.superset.trim()) return {};
      const ex = resolvedExercise(item, snap.exercises);
      const rec = record(item.recommendation);
      const sets = Array.isArray(rec?.sets)
        ? rec.sets.map((set: unknown) => ({ weight: record(set)?.weight }))
        : undefined;
      return {
        exId: ex?.id,
        superset: item.superset.trim(),
        rest: typeof item.rest === 'number' ? item.rest : undefined,
        sets: typeof item.sets === 'number' ? item.sets : undefined,
        weight: typeof item.weight === 'number' ? item.weight : null,
        ...(rec
          ? {
              recommendation: {
                sets: (sets ?? []).map((set) => ({
                  weight: typeof set.weight === 'number' ? set.weight : null,
                })),
              },
            }
          : {}),
      };
    });
    const safe = checkedPairs(mounts, snap, () =>
      warnings.push(
        'Se separó una superserie porque no se confirmó un montaje compatible o las superseries están desactivadas.',
      ),
    );
    return cleaned.map((row, i) => {
      const item = record(row);
      if (!item || !mounts[i].superset || safe[i].superset) return row;
      delete item.superset;
      if (safe[i].rest !== undefined) item.rest = safe[i].rest;
      return item;
    });
  };

  const cleanNode = (value: unknown): unknown => {
    const item = record(value);
    if (!item) return value;
    const copy: Record<string, unknown> = { ...item };
    for (const key of ['exercises', 'items']) {
      if (Array.isArray(item[key])) copy[key] = cleanList(item[key]);
    }
    if (Array.isArray(item.days)) {
      copy.days = (item.days as unknown[]).map((day) => {
        const dayRecord = record(day);
        return dayRecord ? cleanNode(dayRecord) : day;
      });
    }
    if (record(item.routine)) copy.routine = cleanNode(item.routine);
    return copy;
  };

  return { payload: cleanNode(payload), warnings };
}
