/**
 * El contexto que se le pega al system prompt antes de cada petición.
 *
 * El contexto incluye tres secciones propias: `APRENDIZAJE DEL COACH`
 * (desviaciones frente a la plantilla, cambios en plena rutina y resumen de
 * `buildInsights`), `HISTORIAL CONSOLIDADO` (una ficha por ejercicio con TODO el
 * histórico, la memoria a largo plazo del modelo) y `MEMORIA DEL COACH` (el
 * markdown de `settings.ai.memory` tal cual).
 *
 * Todo entra por parámetro —ajustes, sesiones, rutinas, calendario, material,
 * biblioteca y `todayIso`—: ni estado global ni DOM, así que el texto se puede
 * comparar con `expect(...).toContain(...)` en Vitest.
 */
import {
  daysSince,
  durationOf,
  groupSets,
  groupVolume,
  lastTrained,
  prs,
  sessionDate,
  sessionsSince,
  setsOf,
  isTimedEntry,
  totals,
  volumeOf,
  weeklySeries,
} from '@/domain/analytics';
import {
  GROUPS,
  GOAL_REST,
  GOAL_REPS,
  GOAL_SETS,
  enabledEquipment,
  equipLabel,
  goalLabel,
  isAvailable,
  resolveExercise,
} from '@/domain/data';
import { addDays, dow, dowLong, label as dateLabel, startOfWeek, today } from '@/domain/dates';
import { fmtDur, fmtN, fmtVol } from '@/domain/format';
import { int, num, sum } from '@/domain/num';
import { endCapacity, exerciseBars, maxLoadable, suggestPlateMode } from '@/domain/plates';
import { supersetPosition } from '@/domain/supersets';
import { adaptiveLoadOptions, buildAdaptiveDecision } from '@/domain/adaptive';
import { fromKg, toKg, unitLabel } from '@/domain/units';
import type { Exercise, Session, Unit } from '@/domain/types';
import { consolidatedHistory } from './history';
import { buildInsights, planChangeBullets } from './insights';
import { sharedWorkoutNote } from './note-consent';
import { learningPatterns } from './learning';
import { buildLongitudinalMemory } from './longitudinal';
import type { BuildContextParams, CoachRoutine } from './types';

/** Si una sesión no tiene `endedAt`, `durationOf` recibe 0: no se inventa duración. */
const OPEN_SESSION_NOW = 0;

type NameOf = (exId: string, fallback?: unknown) => string;

/**
 * Nombre legible de un ejercicio: manda el `fallback` (el nombre que viaja con la
 * sesión), luego la biblioteca o las etiquetas históricas (`resolveExercise`) y, como
 * último recurso, el `exId` crudo. Sin esto el prompt se llenaba de slugs del
 * catálogo de 136 que no están en la semilla de 24.
 */
const nameOfFor =
  (exercises: readonly Exercise[]): NameOf =>
  (exId, fallback) =>
    String((fallback as string | undefined) ?? resolveExercise(exercises, exId)?.name ?? exId);

/** Nombres resumidos de los ejercicios de un `day.plan` (máximo 8). */
function planNames(plan: unknown, nameOf: NameOf): string[] {
  if (!Array.isArray(plan)) return [];
  const names: string[] = [];
  for (const raw of plan as unknown[]) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const exId = typeof item.exId === 'string' ? item.exId : '';
    const fallback = typeof item.name === 'string' ? item.name : undefined;
    const name = nameOf(exId, fallback);
    if (name) names.push(name);
  }
  return names.slice(0, 8);
}

/**
 * Línea de una sesión con los datos REALES serie a serie y, si salió de una
 * rutina o de un plan, el objetivo de la plantilla entre corchetes para comparar.
 *
 * `reps en rango k/n` se calcula contra el rango del ITEM (el que la plantilla pedía
 * para ese ejercicio); `goalRange` (el `GOAL_REPS` del usuario) solo entra de
 * respaldo cuando el item no trae `repMin`/`repMax`. Comparar siempre contra el
 * global era lo que hacía que la misma línea dijera «objetivo 6-10» y
 * «reps en rango 0/1» a la vez que `APRENDIZAJE` acusaba «6 reps por debajo del mínimo
 * (8)».
 */
function sessionLine(
  session: Session,
  routines: readonly CoachRoutine[],
  nameOf: NameOf,
  goalRange: readonly [number, number],
  displayUnit: Unit,
): string {
  const routine = session.routineId
    ? (routines.find((candidate) => candidate.id === session.routineId) ?? null)
    : null;
  const parts: string[] = [];
  session.entries.forEach((entry) => {
    const timed = isTimedEntry(entry);
    const suffix = timed ? ' s' : '';
    const done = entry.sets.filter((set) => set.done);
    if (!done.length) return;
    const detail = done
      .map(
        (set) =>
          `${set.weight === null ? 'sin peso anotado' : `${fmtN(fromKg(toKg(set.weight, session.unit), displayUnit), 2)} ${unitLabel(displayUnit)}`}×${fmtN(set.reps)}${suffix}` +
          (set.rpe != null ? `@${fmtN(set.rpe, 1)}` : ''),
      )
      .join(', ');
    let target = '';
    const item =
      session.plan?.find((candidate) => candidate.exId === entry.exId) ??
      routine?.items.find((candidate) => candidate.exId === entry.exId);
    if (item) {
      const repMin = int(item.repMin, timed ? 30 : goalRange[0]);
      const repMax = int(item.repMax, timed ? 60 : goalRange[1]);
      const goalSets = int(item.sets, 3);
      const cumplidas = done.filter((set) => {
        const reps = num(set.reps);
        return reps >= repMin && reps <= repMax;
      }).length;
      target =
        ` [objetivo plantilla: ${goalSets}x${repMin}-${repMax}${suffix}` +
        ` · descanso ${int(item.rest, 90)}s · ${timed ? "tiempos" : "reps"} en rango ${cumplidas}/${done.length}]`;
      if (done.length < goalSets) target += ` (series ${done.length}/${goalSets})`;
    }
    const sharedNote = sharedWorkoutNote(entry);
    const notes = sharedNote ? ` [feedback compartido: ${sharedNote}]` : '';
    const adaptive = entry.adaptation as
      | { recommended?: { sets?: { weight?: number | null; reps?: number }[] }; feedback?: string }
      | undefined;
    const recommendedSets = Array.isArray(adaptive?.recommended?.sets)
      ? adaptive.recommended.sets
      : [];
    const feedbackLabel =
      adaptive?.feedback === 'time'
        ? 'tiempo insuficiente reportado'
        : adaptive?.feedback === 'difficulty'
          ? 'dificultad reportada'
          : '';
    const comparedSets = done
      .map((actual) => ({ actual, index: Number((actual as { setIndex?: unknown }).setIndex) }))
      .map(({ actual, index }, fallbackIndex) => ({
        actual,
        recommended: recommendedSets[Number.isInteger(index) && index >= 0 ? index : fallbackIndex],
      }))
      .filter((pair) => pair.recommended !== undefined);
    const compared = comparedSets.length;
    const matched = comparedSets.filter(({ actual, recommended }) => {
      const recommendedWeight = recommended.weight ?? null;
      return actual.weight === recommendedWeight && num(actual.reps) === num(recommended.reps);
    }).length;
    const adaptiveText = recommendedSets.length
      ? ` [recomendación inicial: ${recommendedSets
          .map((set) => `${set.weight === null ? 'sin peso' : `${fmtN(fromKg(toKg(set.weight ?? 0, session.unit), displayUnit), 2)} ${unitLabel(displayUnit)}`}×${fmtN(set.reps ?? 0)}${suffix}`)
          .join(', ')}${compared ? ` · ${matched}/${compared} series registradas coinciden` : ''}${feedbackLabel ? ` · ${feedbackLabel}` : ''}]`
      : '';
    const cue = entry.cue?.trim() ? ` [consejo de rutina: ${entry.cue.trim()}]` : '';
    parts.push(`${nameOf(entry.exId, entry.name)}: ${detail}${notes}${target}${cue}${adaptiveText}`);
  });

  /* Ejercicios que estaban en el plan y no llegaron a hacerse (ninguna serie
     marcada). Se dicen al final de la línea para que el modelo vea QUÉ faltó,
     no solo lo que sí se hizo. */
  const skipped: string[] = [];
  if (session.plan?.length) {
    for (const planned of session.plan) {
      const exId = typeof planned.exId === 'string' && planned.exId.trim() ? planned.exId : '';
      if (!exId) continue;
      const done = session.entries.some(
        (entry) => entry.exId === exId && entry.sets.some((set) => set.done),
      );
      const fallback: unknown = (planned as unknown as Record<string, unknown>).name;
      if (!done) skipped.push(nameOf(exId, fallback));
    }
  }

  if (!parts.length) return '';
  const flags: string[] = [];
  if (session.partial === true) flags.push('[PARCIAL · bloque suelto]');
  if (session.rpe != null) flags.push(`RPE ${fmtN(session.rpe, 1)}`);
  return (
    `${dateLabel(sessionDate(session), 'medium')} · ${session.name || 'Sesión'}` +
    (flags.length ? ` ${flags.join(' · ')}` : '') +
    ` (${fmtVol(volumeOf(session))} kg, ${setsOf(session)} series,` +
    ` ${fmtDur(durationOf(session, OPEN_SESSION_NOW))}): ${parts.join(' | ')}` +
    (skipped.length ? ` · [dejó sin hacer: ${skipped.join(', ')}]` : '')
  );
}

/**
 * Monta el bloque de contexto completo. `opts.todayIso` hace el texto
 * determinista (si falta, se usa el reloj) y `opts.maxSessions` limita el
 * HISTORIAL (por defecto 10, como ).
 */
export function buildContext(params: BuildContextParams): string {
  const {
    settings,
    routines,
    equipment,
    exercises,
    opts = {},
  } = params;
  const shareHistory = settings.ai.shareTrainingHistory !== false;
  const sessions = shareHistory ? params.sessions : [];
  const schedule: BuildContextParams['schedule'] = shareHistory ? params.schedule : {};
  const active = shareHistory ? params.active : null;
  const todayIso = opts.todayIso ?? today();
  const lim = Math.max(1, int(opts.maxSessions, 10));
  const nameOf = nameOfFor(exercises);
  const out: string[] = [];

  /* ---------- perfil ---------- */
  out.push('=== PERFIL ===');
  out.push(`Fecha de hoy: ${todayIso} (${dowLong(todayIso)})`);
  out.push(
    `Nombre: ${settings.name || 'sin especificar'} | Nivel: ${settings.level} |` +
      ` Objetivo: ${goalLabel(settings.goal)} | Días/semana: ${settings.daysPerWeek}`,
  );
  out.push(
    `Unidades: ${settings.units} | Incremento habitual: ${fmtN(settings.increment)}` +
      ` ${unitLabel(settings.units)} | Descanso base: ${settings.restDefault}s`,
  );
  const goalReps: readonly [number, number] = GOAL_REPS[settings.goal] ?? [8, 12];
  out.push(
    `Rango de repeticiones objetivo del objetivo: ${goalReps[0]}-${goalReps[1]} reps,` +
      ` ${GOAL_SETS[settings.goal] ?? 4} series, descanso ~${GOAL_REST[settings.goal] ?? 90}s`,
  );
  out.push('');

  /* ---------- equipamiento ---------- */
  out.push('=== EQUIPAMIENTO ===');
  const enabled = enabledEquipment(equipment).map(equipLabel);
  out.push(enabled.length ? enabled.join(', ') : 'solo peso corporal');
  const plates = (settings.plates ?? [])
    .filter((plate) => plate.on !== false)
    .map(
      (plate) =>
        `${fmtN(toKg(plate.w, plate.unit), 2)} kg` +
        `${plate.unit === 'lb' ? ` (${fmtN(plate.w)} lb)` : ''} · ${plate.discs} discos`,
    )
    .join(', ');
  out.push(
    `Inventario de discos (unidades = discos sueltos; en kg, con original entre paréntesis si es lb): ${plates || 'sin discos'}`,
  );
  const pair = maxLoadable({ plates: settings.plates, bars: settings.bars, mode: 'db2' });
  const single = maxLoadable({ plates: settings.plates, bars: settings.bars, mode: 'db1' });
  const load = maxLoadable({ plates: settings.plates, bars: settings.bars, mode: 'bar' });
  out.push(
    `Con dos mancuernas iguales indica el peso por mano (máximo ${fmtN(pair.totalKg, 2)} kg por mano). Con una, máximo ${fmtN(single.totalKg, 2)} kg. Para barra indica el peso total. Todos los mangos comparten discos en kg y lb.`,
    `Kit de dos mangos de ${fmtN(settings.bars.mancuerna, 2)} kg y conector de ${fmtN(settings.bars.conector ?? 0, 2)} kg, máximo ${endCapacity(settings.bars)} discos por extremo. Mango independiente de hierro: ${fmtN(settings.bars.hierro ?? 0, 2)} kg. Superseries ${settings.supersets ? 'activadas' : 'desactivadas'}.`,
    `Barra principal: ${fmtN(load.handleKg, 2)} kg | Máximo cargable total: ${fmtN(load.totalKg, 2)} kg`,
  );
  out.push('');

  /* ---------- ejercicios ---------- */
  out.push('=== EJERCICIOS PERMITIDOS (usa estos nombres exactos) ===');
  const usable = exercises.filter((ex) => ex.allowed && isAvailable(ex, equipment));
  const mounts = new Map<string, string[]>();
  for (const ex of usable) {
    if (ex.bw || !/mancuernas_ajustables|barra_olimpica|barra_ez/.test(ex.equip)) continue;
    const mode = suggestPlateMode(ex, { saved: settings.plateModes[ex.id] });
    const bars = exerciseBars(settings.bars, ex);
    let label: string;
    if (mode === 'bar') {
      const layout = bars.barType;
      label = layout === 'olimpica' || layout === 'ez' ? layout : 'barra del kit, dos mangos';
      if (layout === 'kit') label += ', solo exteriores';
      if (layout === 'interior') label += ', interior y exterior';
    } else if (mode === 'db2') {
      label = 'par del kit, dos mangos';
    } else if (mode === 'db1') {
      const automatic = bars.spareIron && bars.byExercise?.[ex.id]?.iron === undefined;
      label = bars.iron ? 'mango de hierro' : automatic ? 'un mango del kit o el de hierro' : 'un mango del kit';
    } else {
      label = 'sin discos';
    }
    const names = mounts.get(label) ?? [];
    names.push(ex.name);
    mounts.set(label, names);
  }
  for (const [kind, names] of mounts) out.push(`Montaje · ${kind}: ${names.join(', ')}`);
  /* los ★ primero dentro de cada grupo (estables: el resto sigue el orden del
     catálogo) y marcados con «★ », que es como los pide la petición */
  const byFav = (a: Exercise, b: Exercise): number =>
    (b.fav === true ? 1 : 0) - (a.fav === true ? 1 : 0);
  const favs = usable.filter((ex) => ex.fav === true);
  if (favs.length) out.push(`FAVORITOS (prefiere estos): ${favs.map((ex) => ex.name).join(', ')}`);
  for (const group of GROUPS) {
    const list = usable.filter((ex) => ex.group === group.key).sort(byFav);
    if (!list.length) continue;
    const names = list.map((ex) => (ex.fav === true ? `★ ${ex.name}` : ex.name));
    out.push(`${group.label} (${list.length}): ${names.join(', ')}`);
  }
  const holds = usable.filter(ex => ex.tags?.includes('isometrico'));
  if (holds.length) out.push('Isométricos (segundos por serie, carga adicional): ' +
    holds.map(ex => `${ex.name} ${ex.repMin}–${ex.repMax} s`).join(' · '));
  const banned = exercises.filter((ex) => !ex.allowed);
  if (banned.length) {
    out.push(
      `PROHIBIDOS (no los propongas): ${banned
        .slice(0, 40)
        .map((ex) => ex.name)
        .join(', ')}`,
    );
  }
  const unavailable = exercises
    .filter((ex) => ex.allowed && !isAvailable(ex, equipment))
    .slice(0, 30);
  if (unavailable.length) {
    out.push(
      `NO DISPONIBLES por falta de material: ${unavailable.map((ex) => ex.name).join(', ')}`,
    );
  }
  out.push('');

  /* ---------- sesión en curso (rutina abierta sin cerrar) ---------- */
  if (active && active.entries.length) {
    out.push('=== SESIÓN EN CURSO (rutina abierta sin cerrar) ===');
    out.push(
      `${active.name || 'Sesión'} · ${active.dayIso}`,
    );
    for (const entry of active.entries) {
      const done = entry.sets.filter((set) => set.done).length;
      const total = entry.sets.length;
      const pending = total - done;
      const nextIndex = entry.sets.findIndex((set) => !set.done);
      const next = entry.sets[nextIndex];
      const timed = isTimedEntry(entry);
      const nextSet = next
        ? ` · próxima serie ${nextIndex + 1}: ` +
          (next.weight === ''
            ? 'sin peso anotado'
            : `${fmtN(fromKg(toKg(next.weight, active.unit), settings.units), 2)} ${unitLabel(settings.units)} anotados`) +
          (timed ? (next.reps === '' ? ', sin duración' : `, ${fmtN(next.reps)} s`) : next.reps === '' ? ', sin reps anotadas' : `, ${fmtN(next.reps)} reps anotadas`) +
          (next.target === undefined ? '' : ` (objetivo: ${fmtN(next.target)} ${timed ? 's' : 'reps'})`)
        : '';
      const note = sharedWorkoutNote(entry);
      const sharedNote = note ? ` · feedback compartido: ${note}` : '';
      out.push(
        `- ${nameOf(entry.exId, entry.name)}: ${done}/${total} hechas` +
          (pending ? ` (${pending} ${pending === 1 ? 'pendiente' : 'pendientes'})` : '') +
          (entry.basis ? ` · base: ${entry.basis}` : '') +
          (entry.cue?.trim() ? ` · consejo de rutina: ${entry.cue.trim()}` : '') +
          nextSet + sharedNote,
      );
    }
    out.push('');
  }

  /* ---------- historial ---------- */
  out.push(
    '=== HISTORIAL (datos REALES registrados serie a serie, más reciente primero;' +
      ' el objetivo de la plantilla va entre corchetes para comparar) ===',
  );
  const recent = [...sessions]
    .sort((a, b) => (sessionDate(a) < sessionDate(b) ? 1 : -1))
    .slice(0, lim);
  if (!recent.length) out.push('Sin sesiones registradas todavía.');
  for (const session of recent) {
    const line = sessionLine(session, routines, nameOf, goalReps, settings.units);
    if (line) out.push(line);
  }
  out.push('');

  /* ---------- estado actual ---------- */
  out.push('=== ESTADO ACTUAL ===');
  const last = lastTrained(sessions, exercises);
  const last7 = sessionsSince(sessions, 7, todayIso);
  const vol7 = groupVolume(last7, exercises);
  const sets7 = groupSets(last7, exercises);
  out.push('Días desde el último estímulo y volumen de los últimos 7 días:');
  for (const group of GROUPS) {
    const days = last[group.key] ? daysSince(last[group.key], todayIso) : null;
    const volume = vol7[group.key] ?? 0;
    const sets = sets7[group.key] ?? 0;
    if (days === null && !volume) continue;
    out.push(
      `- ${group.label}: ${days === null ? 'sin datos' : `${days} días`} |` +
        ` ${sets} series | ${fmtVol(volume)} kg`,
    );
  }
  const records = prs(sessions);
  const prLines = Object.keys(records)
    .map((exId) => ({ exId, pr: records[exId] }))
    .sort((a, b) => b.pr.e1rm - a.pr.e1rm)
    .slice(0, 15)
    .map(
      ({ exId, pr }) =>
        `${nameOf(exId)}: 1RM est. ${fmtN(pr.e1rm)} kg` +
        ` (${fmtN(fromKg(pr.weight, settings.units), 2)} ${unitLabel(settings.units)}×${fmtN(pr.reps)} el ${pr.date})`,
    );
  if (prLines.length) out.push(`Récords (1RM estimado): ${prLines.join(' | ')}`);
  const tot = totals(sessions, todayIso);
  out.push(
    `Totales: ${tot.sessions} sesiones, ${fmtVol(tot.volume)} kg movidos,` +
      ` media ${fmtDur(tot.avgDuration)} por sesión.`,
  );
  out.push('');

  /* ---------- historial consolidado: la memoria a largo plazo ---------- */
  out.push(
    '=== HISTORIAL CONSOLIDADO (UNA ficha por ejercicio con TODO el histórico,' +
      ' sin ventana temporal, más reciente primero; pesos en ' +
      `${unitLabel(settings.units)}) ===`,
  );
  const consolidated = consolidatedHistory(sessions, {
    exercises,
    changes: true,
    unit: settings.units,
  });
  if (consolidated.length) out.push(...consolidated);
  else out.push('Sin sesiones registradas todavía.');
  out.push('');

  /* ---------- memoria deportiva derivada (por ejercicio y variante) ---------- */
  out.push('=== MEMORIA DEPORTIVA LONGITUDINAL (derivada del historial del perfil) ===');
  out.push(...buildLongitudinalMemory(sessions, exercises, routines, todayIso, settings.units));
  out.push('');

  /* ---------- rutinas ---------- */
  out.push(
    '=== RUTINAS GUARDADAS (prescripcion/objetivo de las plantillas;' +
      ' NO es lo realizado, eso está en HISTORIAL) ===',
  );
  if (!routines.length) out.push('Sin rutinas guardadas todavía.');
  const lastUsedOf = (routine: CoachRoutine): string | null => {
    let last: string | null = null;
    for (const session of sessions) {
      const iso = sessionDate(session);
      if (session.routineId === routine.id && (!last || iso > last)) last = iso;
    }
    return last;
  };
  /* Las rutinas del plan semanal se generan solas y pueden ser muchas: sin
     priorizar, empujaban las rutinas MANUALES (las del usuario) fuera del tope. */
  const recencyOf = (routine: CoachRoutine): string => {
    const stamps = [
      lastUsedOf(routine),
      typeof routine.updatedAt === 'string' ? routine.updatedAt : '',
      typeof routine.createdAt === 'string' ? routine.createdAt : '',
    ].filter((stamp): stamp is string => !!stamp);
    return stamps.sort().pop() ?? '';
  };
  const sortedRoutines = [...routines].sort((a, b) => {
    const manual = (a.source === 'manual' ? 0 : 1) - (b.source === 'manual' ? 0 : 1);
    if (manual) return manual;
    const ra = recencyOf(a);
    const rb = recencyOf(b);
    return ra === rb ? 0 : ra > rb ? -1 : 1;
  });
  for (const routine of sortedRoutines.slice(0, 12)) {
    const lastUsed = lastUsedOf(routine);
    const items = routine.items
      .map((item, idx) => {
        const ss = supersetPosition(routine.items, idx);
        const hold = holds.find(ex => ex.id === item.exId);
        const weight =
          item.weight !== null && item.weight !== undefined
            ? ` @ ${fmtN(item.weight)} ${unitLabel(settings.units)}`
            : '';
        const note = item.notes?.trim() ? ` (${item.notes.trim()})` : '';
        return (
          `${nameOf(item.exId)} ${int(item.sets, 3)}x` +
          `${int(item.repMin, hold?.repMin ?? goalReps[0])}-${int(item.repMax, hold?.repMax ?? goalReps[1])}${hold ? ' s' : ''}` +
          `${item.rest ? `@${item.rest}s` : ''}${weight}` +
          `${ss ? ` [SS ${ss.letter}]` : ''}${note}`
        );
      })
      .join(', ');
    const focus = routine.focus?.trim() ? ` · foco: ${routine.focus.trim().slice(0, 140)}` : '';
    const notes =
      typeof routine.notes === 'string' && routine.notes.trim()
        ? ` · notas de rutina: ${routine.notes.trim().slice(0, 140)}`
        : '';
    out.push(
      `- ${routine.name} [${routine.source ?? 'manual'}]${focus}${notes}` +
        `${lastUsed ? ` · última vez ${dateLabel(lastUsed, 'medium')}` : ' · sin usar'}: ${items}`,
    );
  }
  out.push('');

  /* ---------- decisiones adaptativas locales para rutinas relevantes ---------- */
  const weekStart = startOfWeek(opts.weekFrom ?? todayIso);
  if (opts.includeLocalDecisions !== false) {
    const referenceStart = opts.weekFrom ? weekStart : todayIso;
    out.push(opts.weekFrom
      ? '=== DECISIONES LOCALES PARA LA SEMANA SOLICITADA ==='
      : '=== DECISIONES LOCALES PARA LA PRÓXIMA SESIÓN ===');
    const relevantIds = [
      ...(opts.weekFrom ? [] : [active?.routineId]),
      ...Array.from({ length: 7 }, (_, index) => schedule[addDays(referenceStart, index)]?.routineId),
    ].filter((id): id is string => typeof id === 'string' && id.length > 0);
    const relevantRoutines = relevantIds.length
      ? sortedRoutines.filter((routine) => relevantIds.includes(routine.id)).slice(0, 2)
      : sortedRoutines.slice(0, 1);
    if (!relevantRoutines.length) {
      out.push('Sin rutina guardada relevante para calcular una carga.');
    } else {
      for (const routine of relevantRoutines) {
        out.push(`${routine.name} (mismo motor local que usa la sesión; respeta series/reps de la prescripción):`);
        for (const item of routine.items.slice(0, 8)) {
          const exercise = exercises.find((candidate) => candidate.id === item.exId);
          const decision = buildAdaptiveDecision({
            todayIso,
            sessions,
            exId: item.exId,
            prescription: {
              sets: int(item.sets, 3),
              repMin: int(item.repMin, exercise?.repMin ?? goalReps[0]),
              repMax: int(item.repMax, exercise?.repMax ?? goalReps[1]),
              ...(item.weight !== undefined ? { weight: item.weight } : {}),
            },
            unit: settings.units,
            increment: settings.increment,
            plates: settings.plates,
            bars: settings.bars,
            bodyweight: exercise?.bw,
            timed: exercise?.tags?.includes('isometrico'),
            ...adaptiveLoadOptions(exercise, settings, equipment),
          });
          const rec = decision.recommendation.sets
            .map(
              (set) =>
                `${set.weight === null ? 'sin peso fijado' : `${fmtN(set.weight, 2)} ${unitLabel(settings.units)}`}×${fmtN(set.reps)}${exercise?.tags?.includes('isometrico') ? ' s' : ''}`,
            )
            .join(', ');
          out.push(`- ${nameOf(item.exId)}: ${rec} · ${decision.basis}`);
        }
      }
    }
    out.push('');
  }

  /* ---------- volumen semanal ---------- */
  out.push('=== VOLUMEN POR SEMANA (últimas 8) ===');
  const weeks = weeklySeries(sessions, 8, todayIso);
  out.push(
    weeks
      .map(
        (week) =>
          `${week.label}: ${fmtVol(week.volume)} kg, ${week.sessions} ses,` +
          ` ${week.sets} series, ${week.minutes} min`,
      )
      .join(' | '),
  );
  if (weeks.length >= 2) {
    const current = weeks[weeks.length - 1];
    const previous = weeks[weeks.length - 2];
    const delta = (value: number): string => `${value > 0 ? '+' : ''}${value}`;
    out.push(
      `Cambio observado frente a la semana anterior (semana actual parcial hasta ${todayIso}; sin inferir causas): ` +
        `${delta(Math.round(current.volume - previous.volume))} kg de volumen, ` +
        `${delta(current.sets - previous.sets)} series, ${delta(current.sessions - previous.sessions)} sesiones.`,
    );
  }
  out.push('');

  /* ---------- plan semanal ---------- */
  const weekEnd = addDays(weekStart, 6);
  const horizonEnd = addDays(todayIso, 6);
  const planEnd = opts.weekFrom ? weekEnd : horizonEnd > weekEnd ? horizonEnd : weekEnd;
  out.push(
    opts.weekFrom
      ? `=== PLAN SEMANAL (${weekStart} → ${weekEnd}, día a día) ===`
      : '=== PLAN SEMANAL (semana en curso, día a día) ===',
  );
  for (let iso = weekStart; iso <= planEnd; iso = addDays(iso, 1)) {
    const day = schedule[iso] ?? {};
    const routine = day.routineId ? (routines.find((r) => r.id === day.routineId) ?? null) : null;
    const daySessions = sessions.filter((session) => sessionDate(session) === iso);
    let line = routine ? routine.name : day.title || day.type || 'libre';
    if (daySessions.length || day.status === 'done') {
      line += ` [HECHO: ${Math.round(sum(daySessions, (session) => volumeOf(session)))} kg]`;
      if (daySessions.length) {
        const names = [
          ...new Set(
            daySessions.flatMap((session) =>
              session.entries.map((entry) => nameOf(entry.exId, entry.name)),
            ),
          ),
        ].slice(0, 8);
        line += ` ejercicios: ${names.join(', ')}`;
      }
    } else if (day.status === 'rest') line += ' [DESCANSO]';
    else if (day.status === 'skipped') line += ' [SALTADO]';

    /* Plan suelto (sin rutina): los ejercicios viajan en `day.plan`. */
    if (!routine) {
      const names = planNames(day.plan, nameOf);
      if (names.length) line += ` · plan: ${names.join(', ')}`;
    }
    /* Se entrenó, pero no la rutina que el día tenía asignada. */
    if (daySessions.length && routine && !daySessions.some((s) => s.routineId === routine.id)) {
      line += ' [entrenó distinto al plan]';
    }
    /* Día ya pasado con plan y sin sesión: ni se entrenó ni se marcó descanso. */
    if (
      iso < todayIso &&
      !daySessions.length &&
      day.status !== 'done' &&
      day.status !== 'rest' &&
      (routine || (Array.isArray(day.plan) && day.plan.length))
    ) {
      line += ' [SALTADO / SIN HACER]';
    }
    out.push(`- ${dateLabel(iso, 'medium')} (${dow(iso)}): ${line}`);
  }
  out.push('');

  /* ---------- aprendizaje (nuevo en v2) ---------- */
  out.push('=== APRENDIZAJE DEL COACH ===');
  const patterns = learningPatterns(sessions, exercises, todayIso);
  if (patterns.length) {
    out.push(
      'Patrones personales de 90 días. Pondera la evidencia y la confianza según la muestra. ' +
        'No infieras causas ni diagnósticos. Si faltan datos, pregunta antes de ajustar el plan.',
    );
    for (const pattern of patterns) {
      out.push(`- ${pattern.title} (confianza ${pattern.confidence}): ${pattern.evidence}`);
    }
  }
  const insights = buildInsights({
    sessions,
    routines,
    exercises,
    todayIso,
    unit: settings.units,
    goal: settings.goal,
    maxSessions: lim,
  });
  if (insights.summary.length) {
    out.push('Resumen:');
    for (const bullet of insights.summary) out.push(`- ${bullet}`);
  } else {
    out.push('Sin datos todavía para aprender (empieza a registrar sesiones).');
  }
  const planBullets = planChangeBullets(insights.planChanges);
  if (planBullets.length) {
    out.push('Cambios en plena rutina (frente a la rutina que tenías al empezar):');
    for (const bullet of planBullets) out.push(`- ${bullet}`);
  } else {
    out.push(
      'Sin cambios en plena rutina (las sesiones respetaron el plan o no venían de una rutina).',
    );
  }
  const notable = insights.deviations
    .filter((deviation) => deviation.verdict !== 'matched')
    .slice(0, 8);
  if (notable.length) {
    out.push('Desviaciones destacadas (hecho frente a lo recomendado):');
    for (const deviation of notable) out.push(`- ${deviation.date} · ${deviation.text}`);
  } else {
    out.push('Sin desviaciones destacadas frente a las rutinas.');
  }
  out.push('');

  /* ---------- memoria (nuevo en v2) ---------- */
  out.push('=== MEMORIA DEL COACH ===');
  const memory = String(settings.ai.memory ?? '').trim();
  if (!memory) {
    out.push('(sin memoria todavía)');
  } else {
    const sections = memory.split(/(?=^##\s)/m);
    const confirmed: string[] = [];
    const observed: string[] = [];
    const unclassified: string[] = [];
    for (const section of sections) {
      const headingText = section.match(/^##\s+([^\n]+)/)?.[1]?.trim();
      const heading = headingText?.toLowerCase();
      const body = headingText ? section.replace(/^##\s+[^\n]+\n?/, '').trim() : section.trim();
      if (!body) continue;
      if (heading === 'patrones aprendidos') observed.push(`## ${headingText}\n${body}`);
      else if (heading && ['perfil', 'preferencias', 'qué le funciona', 'qué falla'].includes(heading))
        confirmed.push(`## ${headingText}\n${body}`);
      else unclassified.push(section.trim());
    }
    if (confirmed.length) {
      out.push('Aportes de las secciones editables Perfil/Preferencias/Qué le funciona/Qué falla (procedencia aportada; no extraigas causas adicionales):');
      out.push(...confirmed);
    }
    if (observed.length) {
      out.push('Patrones observados por el coach (hipótesis que no equivalen a preferencias confirmadas):');
      out.push(...observed);
    }
    if (unclassified.length) {
      out.push('Texto de memoria personalizado o de formato antiguo (conserva la redacción; procedencia no clasificada):');
      out.push(...unclassified);
    }
  }

  if (opts.extra) {
    out.push('');
    out.push(opts.extra);
  }
  return out.join('\n');
}
