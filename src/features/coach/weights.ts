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
import { isTimedEntry, recentFirst } from '@/domain/analytics';
import {
  adaptiveLoadOptions,
  afterBreak,
  buildAdaptiveDecision,
  nextPlateLoad,
} from '@/domain/adaptive';
import { fmtN } from '@/domain/format';
import { round } from '@/domain/num';
import { inventory, solvePlates } from '@/domain/plates';
import { fromKg, toKg } from '@/domain/units';
import type { EquipmentMap } from '@/domain/data';
import type { Exercise, Session, Settings } from '@/domain/types';

export interface CoachWeightSnapshot {
  todayIso?: string;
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
  /** Tope común de las series registradas, sin elevar todas a un pico aislado. */
  commonWeight: number;
  failed: boolean;
  paused: boolean;
  positions: Map<number, { weight: number; reps: number }>;
  variable: boolean;
  timed: boolean;
  ceiling?: number;
  plan?: NonNullable<Session['plan']>[number];
  count: number;
  minimum: number;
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

function histories(snap: CoachWeightSnapshot): Map<string, ExerciseHistory> {
  const out = new Map<string, ExerciseHistory>();
  const { settings } = snap;
  const unit = settings.units;
  const sessions = snap.sessions
    .filter((s) => s && !s.demo && s.source !== 'demo' && (s.unit === 'kg' || s.unit === 'lb'))
    .sort(recentFirst);
  for (const session of sessions) {
    for (const entry of session.entries ?? []) {
      if (!entry?.exId || out.has(entry.exId)) continue;
      const sets = (entry.sets ?? []).filter((set) => set.done && set.reps > 0);
      if (!sets.length) continue;
      const loads = sets.map((set) =>
        set.weight != null && Number.isFinite(set.weight) && set.weight > 0
          ? fromKg(toKg(set.weight, session.unit), unit)
          : 0,
      );
      const commonWeight = Math.min(...loads);
      const variable = loads.some((value) => Math.abs(value - commonWeight) >= 0.01);
      const positions = new Map(
        sets.map((set, i) => [
          set.setIndex ?? entry.sets.indexOf(set),
          { weight: loads[i], reps: set.reps },
        ]),
      );
      const paused = afterBreak(session, snap.todayIso);
      const plan = session.plan?.find((item) => item.exId === entry.exId);
      const failed =
        paused ||
        !!entry.adaptation?.feedback ||
        !!session.partial ||
        isTimedEntry(entry) ||
        sets.some((set) => (set.rpe ?? 0) >= 8.5) ||
        variable ||
        !!(
          plan &&
          (sets.length < (plan.sets ?? 1) || sets.some((set) => set.reps < (plan.repMax ?? 1)))
        );
      // Un último registro sin carga también invalida el ancla antigua.
      out.set(entry.exId, {
        commonWeight,
        timed: isTimedEntry(entry),
        failed,
        variable,
        paused,
        positions,
        plan,
        count: sets.length,
        minimum: Math.min(...sets.map((set) => set.reps)),
      });
    }
  }
  return out;
}

function adaptiveCeiling(exercise: Exercise, snap: CoachWeightSnapshot, evidence: ExerciseHistory) {
  if (evidence.ceiling !== undefined) return evidence.ceiling;
  const plan = evidence.plan;
  if (!plan?.sets || !plan.repMin || !plan.repMax) return Infinity;
  const { settings } = snap;
  const decision = buildAdaptiveDecision({
    todayIso: snap.todayIso,
    sessions: snap.sessions,
    exId: exercise.id,
    unit: settings.units,
    prescription: { sets: plan.sets, repMin: plan.repMin, repMax: plan.repMax },
    bodyweight: exercise.bw,
    timed: exercise.tags?.includes('isometrico'),
    increment: settings.increment,
    plates: settings.plates,
    bars: settings.bars,
    ...adaptiveLoadOptions(exercise, settings, snap.equipment),
  });
  evidence.ceiling = decision.weight;
  return evidence.ceiling;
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
  proposal: Record<string, unknown>,
  index?: number,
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
  // Una propuesta de carga única tiene que servir para todas las series.
  // En una propuesta detallada cada índice conserva su propio límite.
  const prior =
    evidence.variable && index != null
      ? evidence.positions.get(index)?.weight
      : evidence.commonWeight;
  if (!prior) return { keep: false, reason: 'sin historial fiable' };

  // Sin una receta histórica, usar el rango pedido como referencia, nunca
  // asumir que una sola serie valida el aumento en una sesión completa.
  const insufficient =
    !evidence.plan &&
    ((typeof proposal.sets === 'number' && proposal.sets > evidence.count) ||
      (typeof proposal.repMax === 'number' && proposal.repMax > evidence.minimum));
  const ceiling =
    insufficient || evidence.variable || evidence.paused || exercise.tags?.includes('isometrico')
      ? round(prior, 2)
      : adaptiveCeiling(exercise, snap, evidence);
  const maxAllowed = prior + (evidence.failed ? 0 : Math.max(0, snap.settings.increment || 0));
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
    const solved = solvePlates(raw, opts);
    const weight = display(solved.achieveKg);
    const previous = round(prior, 2);
    if (raw > display(solved.maxKg) + 1e-8)
      return { keep: false, reason: 'supera el siguiente escalón para tu historial' };
    if (weight > previous) {
      const next = evidence.failed ? null : nextPlateLoad(toKg(prior, unit), opts);
      if (next === null || weight !== display(next))
        return {
          keep: false,
          reason: evidence.paused
            ? 'retoma sin aumentar el peso tras la pausa'
            : next !== null && weight < display(next)
              ? 'la diferencia es demasiado pequeña para cambiar discos'
              : 'supera el siguiente escalón para tu historial',
        };
    }
    if (weight > ceiling)
      return { keep: false, reason: 'supera el siguiente escalón para tu historial' };
    if (weight <= 0) return { keep: false, reason: 'carga no montable dentro del límite' };
    return { keep: true, weight };
  }
  if (raw > maxAllowed + 0.1 || raw > ceiling + 0.005 || (evidence.failed && raw > round(prior, 2)))
    return { keep: false, reason: 'supera el siguiente escalón para tu historial' };
  return { keep: true, weight: raw };
}

/** Las series individuales se reconstruyen con datos locales tanto al recibir
 * el plan como al aplicarlo. Nunca se toma una recomendación arbitraria de IA
 * como si fuera una serie ya realizada. */
export function coachSeriesLimits(snap: CoachWeightSnapshot, history = histories(snap)) {
  return (exercise: Exercise, proposal: Record<string, unknown>) => {
    const evidence = history.get(exercise.id);
    if (!evidence) return null;
    if (!evidence.paused && !evidence.variable) {
      // Sin cambio de carga ni de receta, se puede acotar la propuesta de
      // Gemini por serie. Se respetan sus objetivos más suaves.
      const timed = !!exercise.tags?.includes('isometrico');
      const { sets, repMin, repMax } = proposal;
      if (
        (!timed && (!exercise.bw || evidence.commonWeight > 0)) ||
        evidence.timed !== timed ||
        typeof sets !== 'number' ||
        !Number.isInteger(sets) ||
        sets < 1 ||
        sets > 12 ||
        typeof repMin !== 'number' ||
        typeof repMax !== 'number' ||
        !Number.isInteger(repMin) ||
        !Number.isInteger(repMax) ||
        repMin < 1 ||
        repMax < repMin ||
        sets !== evidence.count ||
        evidence.positions.size !== sets ||
        (evidence.plan &&
          (sets !== evidence.plan.sets ||
            repMin !== evidence.plan.repMin ||
            repMax !== evidence.plan.repMax)) ||
        (proposal.weight ?? 0) !== round(evidence.commonWeight, 2)
      )
        return null;
      const decision = buildAdaptiveDecision({
        todayIso: snap.todayIso,
        sessions: snap.sessions,
        exId: exercise.id,
        unit: snap.settings.units,
        bodyweight: exercise.bw,
        timed,
        prescription: { sets, repMin, repMax },
      });
      const requested = proposal.targetReps;
      const valid =
        Array.isArray(requested) &&
        requested.length === sets &&
        requested.every((n) => Number.isInteger(n) && n >= repMin && n <= repMax);
      const targetReps = decision.targetReps.map((cap, i) =>
        valid ? Math.min(cap, Number(requested[i])) : cap,
      );
      if (valid && targetReps.every((n, i) => requested[i] === n)) return null;
      const weight = typeof proposal.weight === 'number' ? proposal.weight : null;
      return {
        sets,
        repMin: Math.min(repMin, ...targetReps),
        targetReps,
        recommendation: { sets: targetReps.map((reps) => ({ weight, reps })) },
        basis: targetReps.every((n, i) => n === decision.targetReps[i])
          ? decision.basis
          : 'Objetivos ajustados a tus últimas series con la misma carga.',
      };
    }
    const requestedSets = typeof proposal.sets === 'number' ? proposal.sets : exercise.sets;
    const count = Math.min(12, Math.max(1, Math.trunc(requestedSets)));
    // Las series omitidas no desplazan las que sí tienen un índice guardado.
    const lastIndex = Math.max(0, ...evidence.positions.keys());
    const length = evidence.paused ? Math.min(lastIndex + 1, count) : count;
    const targets = Array.isArray(proposal.targetReps) ? proposal.targetReps : [];
    const low = typeof proposal.repMin === 'number' ? proposal.repMin : exercise.repMin;
    const high = typeof proposal.repMax === 'number' ? proposal.repMax : exercise.repMax;
    const sets = Array.from({ length }, (_, i) => {
      const prior = evidence.positions.get(i);
      const target = Number.isInteger(targets[i])
        ? Number(targets[i])
        : Math.round((low + high) / 2);
      const requested = Math.max(1, Math.min(high, Math.max(low, target)));
      const reps = evidence.paused
        ? Math.min(requested, prior?.reps ?? evidence.minimum)
        : requested;
      const load =
        typeof proposal.weight === 'number' && proposal.weight < round(evidence.commonWeight, 2)
          ? proposal.weight
          : prior?.weight;
      const checked = validateWeight(load, exercise, history, snap, proposal, i);
      const weight = checked.keep && checked.weight != null ? round(checked.weight, 2) : null;
      return { reps, weight };
    });
    const basis = evidence.paused
      ? 'Tras la pausa, retoma sin subir el peso ni el objetivo de cada serie.'
      : 'Mantén la carga de cada serie según tu último entrenamiento.';
    return {
      sets: length,
      repMin: Math.min(low, ...sets.map((s) => s.reps)),
      targetReps: sets.map((s) => s.reps),
      recommendation: { sets },
      basis,
    };
  };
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
  const history = histories(snap);
  const seriesLimits = coachSeriesLimits(snap, history);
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
    const main = validateWeight(item.weight, exercise, history, snap, item);
    if (main.keep) {
      adjusted(copy, item.weight, main.weight);
      if (item.weight !== undefined && item.weight !== null) copy.weight = main.weight;
    } else {
      delete copy.weight;
      delete copy.basis;
      warn(item, main.reason ?? 'no validada');
    }

    const limits = exercise && seriesLimits(exercise, copy);
    if (limits) {
      const adjusted: Record<string, unknown> = { ...copy, ...limits };
      // Si varía la carga, no mostrar un mismo peso para toda la sesión.
      const first = limits.recommendation.sets[0]?.weight;
      if (limits.recommendation.sets.some((set) => set.weight !== first)) delete adjusted.weight;
      return adjusted;
    }

    const recommendation = record(item.recommendation);
    if (recommendation && Array.isArray(recommendation.sets)) {
      const sets = (recommendation.sets as unknown[]).map((value, index) => {
        const set = record(value);
        if (!set || set.weight === undefined || set.weight === null) return value;
        const checked = validateWeight(set.weight, exercise, history, snap, item, index);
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
    const mounts = cleaned.map((row) => proposalMount(row, snap.exercises));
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

export function proposalMount(row: unknown, library: readonly Exercise[]): MountItem {
  const item = record(row);
  if (!item || typeof item.superset !== 'string' || !item.superset.trim()) return {};
  const ex = resolvedExercise(item, library);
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
}
