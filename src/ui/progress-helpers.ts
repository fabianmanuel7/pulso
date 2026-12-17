/**
 * Helpers puros de la pestaña Progreso (spec S1 §3.4): todo lo que antes
 * calculaba dentro de `views-stats.js` y de `app.js` con el estado global a mano.
 *
 * Nada de DOM, nada de signals: sesiones y ejercicios entran por parámetro, así
 * que los cinco bloques (resumen de sesión, récords nuevos, último estímulo por
 * grupo, tabla de PRs y chips de progresión) se prueban con Vitest.
 *
 * Convenciones heredadas que se respetan aquí:
 *
 * - una serie sin `done` no cuenta (ni para el resumen ni para un récord);
 * - los pesos salen en **kg** (`volumeOf`/`setKg` ya convierten desde la unidad
 *   de la sesión);
 * - «récord nuevo» compara contra las sesiones con fecha **estrictamente**
 *   anterior (`prsBefore`, antes `app.js:908`) con margen 0,01 kg: un empate no es
 *   un récord.
 */
import {
  daysSince,
  durationOf,
  e1rm,
  exerciseSeries,
  isTimedEntry,
  lastTrained,
  prs,
  sessionDate,
  setKg,
  setsOf,
  volumeOf,
  weeklySeries,
} from '@/domain/analytics';
import type { PersonalRecord } from '@/domain/analytics';
import { GROUPS, groupKeysInUse, groupLabel, resolveExercise } from '@/domain/data';
import { iso, label, today } from '@/domain/dates';
import { fmtTime } from '@/domain/format';
import { num } from '@/domain/num';
import { norm } from '@/domain/text';
import type { ActiveSession, Exercise, Session } from '@/domain/types';
import { toKg } from '@/domain/units';

/* ---------- resumen de una sesión (lista del historial) ---------- */

export interface SessionSummary {
  id: string;
  /** `YYYY-MM-DD` de la sesión */
  date: string;
  name: string;
  /** kg movidos (siempre kg, como los gráficos) */
  volume: number;
  sets: number;
  /** duración redondeada a minutos */
  minutes: number;
  /** etiquetas de grupo, sin repetir y en el orden de la sesión */
  groups: string[];
  /** hora local de fin (`HH:MM`), vacía si la sesión no la trae */
  time: string;
  /** se guardó un ejercicio suelto, no la rutina entera */
  partial: boolean;
}

/**
 * Lo que pinta cada fila del historial (antes `views-stats.js:161-165`): fecha,
 * nombre, volumen, series, duración y grupos. El grupo sale del catálogo si el
 * ejercicio está en la biblioteca y, si no, del respaldo `entry.group` que antes
 * guardaba en cada entrada.
 */
export function sessionSummary(session: Session, exercises: readonly Exercise[]): SessionSummary {
  const byId = new Map(exercises.map((ex) => [ex.id, ex]));
  const groups: string[] = [];
  for (const entry of session.entries) {
    const key = byId.get(entry.exId)?.group ?? entry.group ?? '';
    const label = key ? groupLabel(key) : '';
    if (label && !groups.includes(label)) groups.push(label);
  }
  return {
    id: session.id,
    date: sessionDate(session),
    name: session.name || 'Entrenamiento',
    volume: volumeOf(session),
    sets: setsOf(session),
    minutes: Math.round(durationOf(session) / 60_000),
    groups,
    time: fmtTime(session.endedAt),
    partial: session.partial === true,
  };
}

/** Evita que una fecha ausente o imposible se convierta en otra al formatearla. */
export function historyDate(raw: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) && iso(raw) === raw ? raw : '';
}

/**
 * Índice local solo para el buscador. No recorre series ni incorpora notas.
 * Los nombres guardados permiten encontrar ejercicios renombrados o retirados.
 */
export function newestSessions(list: readonly Session[]): Session[] {
  const time = (session: Session) => Date.parse(session.endedAt ?? session.startedAt) || 0;
  return [...list].sort(
    (a, b) => sessionDate(b).localeCompare(sessionDate(a)) || time(b) - time(a),
  );
}

/** Una coincidencia de sesión o de fecha no implica que todas las series coincidan. */
export function exerciseMatches(
  session: Session,
  catalog: ReadonlyMap<string, Exercise>,
  query: string,
) {
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  return session.entries.filter((entry) => {
    const current =
      catalog.get(entry.exId)?.name ?? resolveExercise([], entry.exId)?.name ?? entry.exId;
    return [current, entry.name].some(
      (name) => name && words.every((word) => norm(name).includes(word)),
    );
  });
}

export function historyIndex(list: readonly Session[], library: readonly Exercise[]) {
  const catalog = new Map(library.map((ex) => [ex.id, ex]));
  return list.map((session) => {
    const date = historyDate(sessionDate(session));
    const terms = [session.name || 'Entrenamiento'];
    if (date) terms.push(date, label(date), label(date, 'medium'));
    for (const entry of session.entries) {
      const ex = catalog.get(entry.exId) ?? resolveExercise([], entry.exId);
      const group = ex?.group || entry.group;
      terms.push(ex?.name || entry.exId, entry.name || '', group ? groupLabel(group) : '');
    }
    return { session, date, text: norm(terms.join(' ')) };
  });
}

export function filterHistory(index: ReturnType<typeof historyIndex>, query: string): Session[] {
  // Las fechas completas son exactas: 04/09 no debe traer también el 9 de abril.
  const raw = query.trim();
  const local = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(raw);
  if (local || /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const isoDate = local
      ? [local[3], local[2].padStart(2, '0'), local[1].padStart(2, '0')].join('-')
      : raw;
    return index.filter(({ date }) => date === isoDate).map(({ session }) => session);
  }
  const words = norm(query).split(' ');
  return index
    .filter(({ text }) => words.every((word) => text.includes(word)))
    .map(({ session }) => session);
}

/* ---------- récords nuevos de una sesión ---------- */

/**
 * Mejor 1RM estimado de cada ejercicio en las sesiones ANTERIORES a `iso`
 * (antes `prsBefore`, `app.js:908-930`). Las del propio día no cuentan: si haces
 * dos sesiones iguales seguidas, la segunda no «mejora» nada.
 */
export function prsBefore(sessions: readonly Session[], iso: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const session of sessions) {
    if (sessionDate(session) >= iso) continue;
    for (const entry of session.entries) {
    if (isTimedEntry(entry)) continue;
      for (const set of entry.sets) {
        if (!set.done || !set.reps) continue;
        const e = e1rm(setKg(set, session.unit), set.reps);
        if (!out[entry.exId] || e > out[entry.exId]) out[entry.exId] = e;
      }
    }
  }
  return out;
}

export interface SessionPr {
  exId: string;
  e1rm: number;
  /** peso de la serie que marca el récord, en kg */
  weight: number;
  reps: number;
}

/**
 * Récords que marca una sesión: su mejor 1RM por ejercicio supera en más de
 * 0,01 kg a lo mejor de todo lo anterior (`app.js:932-943`).
 */
export function newPrs(session: Session, prior: Record<string, number>): SessionPr[] {
  const out: SessionPr[] = [];
  for (const entry of session.entries) {
    if (isTimedEntry(entry)) continue;
    let best = 0;
    let weight = 0;
    let reps = 0;
    for (const set of entry.sets) {
      if (!set.done || !set.reps) continue;
      const kg = setKg(set, session.unit);
      const e = e1rm(kg, set.reps);
      if (e > best) {
        best = e;
        weight = kg;
        reps = num(set.reps);
      }
    }
    const before = prior[entry.exId] ?? 0;
    if (best && best > before + 0.01) out.push({ exId: entry.exId, e1rm: best, weight, reps });
  }
  return out;
}

/* ---------- último estímulo por grupo ---------- */

/** Tono de una fila: fresco (`ok`), en peligro (`warn`), frío (`danger`) o sin datos. */
export type StimulusTone = 'ok' | 'warn' | 'danger' | 'muted';

export interface StimulusRow {
  key: string;
  label: string;
  color: string;
  /** último día en que se entrenó el grupo, o `null` si nunca */
  iso: string | null;
  /** días desde ese día, o `null` si no hay datos */
  days: number | null;
  tone: StimulusTone;
}

/**
 * «Último estímulo» de cada grupo (antes `lastTrainedList`, `views-stats.js:76-89`):
 * sin cardio ni movilidad (se miden en minutos, no en días) y ordenado por
 * días SIN entrenar: lo más descuidado arriba y los que nunca se tocaron
 * primeros (antes les daba 999, así que encabezan la lista).
 */
export function lastStimulusRows(
  sessions: readonly Session[],
  exercises: readonly Exercise[],
  todayIso: string = today(),
): StimulusRow[] {
  const last = lastTrained(sessions, exercises);
  /* Solo los grupos que tienes: un grupo sin ejercicios saldría siempre «nunca» */
  const inUse = groupKeysInUse(exercises);
  return GROUPS.filter((g) => g.key !== 'cardio' && g.key !== 'movilidad' && inUse.has(g.key))
    .map((g) => {
      const iso = last[g.key] ?? null;
      const days = daysSince(iso, todayIso);
      const tone: StimulusTone =
        days === null ? 'muted' : days <= 3 ? 'ok' : days <= 7 ? 'warn' : 'danger';
      return { key: g.key, label: g.label, color: g.color, iso, days, tone };
    })
    .sort((a, b) => (b.days ?? 999) - (a.days ?? 999));
}

/* ---------- récords y chips de progresión ---------- */

/** La tabla completa de récords, del mayor 1RM estimado al menor. */
export function prRows(sessions: readonly Session[]): PersonalRecord[] {
  return Object.values(prs(sessions)).sort((a, b) => b.e1rm - a.e1rm);
}

export interface TopExercise {
  id: string;
  /** cuántas sesiones del historial lo traen */
  n: number;
}

/**
 * Los ejercicios más repetidos (chips de «Progresión», antes `exercisePickerRow`).
 * El orden es frecuencia → ★ → id: los favoritos solo DESATAMPAN un empate (la
 * frecuencia manda, que es lo que mide el chip) y el id sigue ahí para que dos
 * ejercicios con el mismo número de sesiones no cambien de orden entre repintados.
 *
 * `exercises` es opcional y solo se leen sus ★, así que el orden sin favoritos
 * es idéntico al de siempre.
 */
export function topExercises(
  sessions: readonly Session[],
  limit = 8,
  exercises: readonly Exercise[] = [],
): TopExercise[] {
  const fav = new Set(exercises.filter((e) => e.fav === true).map((e) => e.id));
  const counts = new Map<string, number>();
  for (const session of sessions) {
    for (const entry of session.entries) {
      counts.set(entry.exId, (counts.get(entry.exId) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([id, n]) => ({ id, n }))
    .sort(
      (a, b) =>
        b.n - a.n ||
        (fav.has(b.id) ? 1 : 0) - (fav.has(a.id) ? 1 : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .slice(0, Math.max(0, limit));
}

/**
 * Los ids con al menos una entrada en el historial: los que deja elegir el
 * picker de «Progresión» (antes `onlyDone` → `S.familiarity`, que contaba
 * entradas, no series marcadas).
 */
export function historyExerciseIds(sessions: readonly Session[]): string[] {
  const ids = new Set<string>();
  for (const session of sessions) {
    for (const entry of session.entries) ids.add(entry.exId);
  }
  return [...ids];
}

export interface ExerciseSessionReps {
  id: string;
  date: string;
  unit: Session['unit'];
  sets: ExerciseComparisonSet[];
}

export interface ExerciseComparisonSet {
  weight: number | null;
  reps: number;
  /** Occurrence of the exercise and original set position, both zero-based. */
  occurrence: number;
  setIndex: number;
}

export interface ExerciseComparisonPair {
  latest: ExerciseSessionReps;
  previous: ExerciseSessionReps | null;
  /** Per-set delta, only when completed positions and known loads match. */
  repsDelta: number[] | null;
}

export interface ExerciseSessionComparison extends ExerciseComparisonPair {
  /** Optional alternative to the previous session, never selected silently. */
  comparable: { previous: ExerciseSessionReps; repsDelta: number[] } | null;
}

/** Newest first: the logged workout date wins over an unreliable legacy timestamp. */
function exerciseHistory(sessions: readonly Session[], exId: string): ExerciseSessionReps[] {
  const rows = sessions.flatMap((session) => {
    const sets = session.entries
      .filter((entry) => entry.exId === exId)
      .flatMap((entry, occurrence) => entry.sets.flatMap((set, index) =>
        set.done && Number.isFinite(set.reps) && set.reps > 0
          ? [{
              weight: typeof set.weight === 'number' && Number.isFinite(set.weight) ? set.weight : null,
              reps: set.reps,
              occurrence,
              setIndex: Number.isInteger(set.setIndex) && (set.setIndex ?? -1) >= 0 ? (set.setIndex ?? index) : index,
            }]
          : [],
      ));
    if (!sets.length) return [];
    sets.sort((a, b) => a.occurrence - b.occurrence || a.setIndex - b.setIndex);
    const time = Date.parse(session.endedAt ?? session.startedAt);
    return [{
      time: Number.isFinite(time) ? time : 0,
      snapshot: { id: session.id, date: sessionDate(session), unit: session.unit, sets },
    }];
  });
  rows.sort((a, b) => b.snapshot.date.localeCompare(a.snapshot.date) ||
    b.time - a.time || b.snapshot.id.localeCompare(a.snapshot.id));
  return rows.map(({ snapshot }) => snapshot);
}

function repDeltas(
  latest: ExerciseSessionReps, previous: ExerciseSessionReps, bodyweight: boolean,
): number[] | null {
  if (latest.sets.length !== previous.sets.length) return null;
  const deltas: number[] = [];
  for (const [index, set] of latest.sets.entries()) {
    const old = previous.sets[index];
    const priorSet = latest.sets[index - 1];
    if (!old || set.occurrence !== old.occurrence || set.setIndex !== old.setIndex ||
      (priorSet?.occurrence === set.occurrence && priorSet.setIndex === set.setIndex)) return null;
    if (set.weight === null || old.weight === null) {
      // No external load is meaningful for known bodyweight exercises only.
      if (!bodyweight || (set.weight ?? 0) !== 0 || (old.weight ?? 0) !== 0) return null;
    } else if (Math.abs(toKg(set.weight, latest.unit) - toKg(old.weight, previous.unit)) >= 0.01) {
      return null;
    }
    deltas.push(set.reps - old.reps);
  }
  return deltas;
}

function compareHistory(rows: ExerciseSessionReps[], bodyweight: boolean): ExerciseSessionComparison | null {
  const [latest, previous] = rows;
  if (!latest) return null;
  const repsDelta = previous ? repDeltas(latest, previous, bodyweight) : null;
  let comparable: ExerciseSessionComparison['comparable'] = null;
  if (!repsDelta) {
    for (let index = 2; index < rows.length; index++) {
      const older = rows[index];
      if (!older) continue;
      const delta = repDeltas(latest, older, bodyweight);
      if (delta) {
        comparable = { previous: older, repsDelta: delta };
        break;
      }
    }
  }
  return { latest, previous: previous ?? null, repsDelta, comparable };
}

export function compareExerciseSessions(
  sessions: readonly Session[], exId: string, bodyweight = false,
): ExerciseSessionComparison | null {
  return compareHistory(exerciseHistory(sessions, exId), bodyweight);
}

/** Snapshot para el encabezado de esta semana (semana local de lunes a domingo). */
export function currentWeekSummary(
  sessions: readonly Session[],
  todayIso: string,
): {
  sessions: number;
  sets: number;
  volume: number;
} {
  const week = weeklySeries(sessions, 1, todayIso)[0];
  return { sessions: week?.sessions ?? 0, sets: week?.sets ?? 0, volume: week?.volume ?? 0 };
}

export interface MuscleWeekRow {
  key: string;
  label: string;
  color: string;
  sets: number;
  reps: number;
  exercises: { id: string; name: string; sets: number }[];
}

/** Actual completed sets for each muscle group during the local calendar week.
 * Completed sets in an active workout are included immediately; unfinished
 * prescriptions never count as work. */
export function muscleWeekMap(
  sessions: readonly Session[],
  exercises: readonly Exercise[],
  from: string,
  to: string,
  active: ActiveSession | null = null,
): MuscleWeekRow[] {
  const groups = new Map(GROUPS.map((group) => [group.key, {
    key: group.key, label: group.label, color: group.color, sets: 0, reps: 0,
    exercises: new Map<string, { id: string; name: string; sets: number }>(),
  }]));
  const names = new Map(exercises.map((exercise) => [exercise.id, exercise.name]));
  const keys = new Map(exercises.map((exercise) => [exercise.id, exercise.group]));
  const addEntries = (entries: readonly { exId: string; name?: string; group?: string; sets: readonly { done?: boolean; reps: number | ''; setIndex?: number }[] }[], requireDone = false) => {
    for (const entry of entries) {
      const key = keys.get(entry.exId) ?? entry.group ?? '';
      const row = groups.get(key);
      if (!row) continue;
      for (const set of entry.sets) {
        if ((requireDone ? set.done !== true : set.done === false) || !Number.isFinite(Number(set.reps)) || Number(set.reps) <= 0) continue;
        row.sets++;
        row.reps += Number(set.reps);
        const exercise = row.exercises.get(entry.exId) ?? {
          id: entry.exId, name: names.get(entry.exId) ?? entry.name ?? entry.exId, sets: 0,
        };
        exercise.sets++;
        row.exercises.set(entry.exId, exercise);
      }
    }
  };
  for (const session of sessions) {
    if (session.demo || session.source === 'demo') continue;
    const date = sessionDate(session);
    if (date >= from && date <= to) addEntries(session.entries);
  }
  if (active && active.dayIso >= from && active.dayIso <= to) addEntries(active.entries, true);
  return [...groups.values()].filter((row) => row.sets > 0).map(({ exercises: items, ...row }) => ({
    ...row,
    exercises: [...items.values()].sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name, 'es')),
  })).sort((a, b) => b.sets - a.sets || a.label.localeCompare(b.label, 'es'));
}

/** Récords personales más recientemente mejorados, por fecha del último PR vigente. */
export function latestRecords(sessions: readonly Session[], limit = 3): PersonalRecord[] {
  return Object.values(prs(sessions))
    .filter((record) => record.e1rm > 0)
    .sort((a, b) => b.date.localeCompare(a.date) || b.e1rm - a.e1rm || a.exId.localeCompare(b.exId))
    .slice(0, Math.max(0, limit));
}

export interface ExerciseProgressSummary {
  date: string;
  /** Mejor serie registrada en la sesión más reciente: kg (null para peso corporal) y reps. */
  latest: { weight: number | null; reps: number };
  /** Mejor serie histórica por 1RM estimado, con peso corporal como reps si no hay carga. */
  best: { weight: number | null; reps: number; e1rm: number; date: string };
  /** 1RM estimado por sesión (kg), usado por el gráfico de tendencia. */
  trend: { date: string; e1rm: number }[];
  /** Máximas reps de cada sesión; permite seguir el progreso sin cargas externas. */
  repsTrend: { date: string; reps: number }[];
}

/** Última sesión y mejor serie de un ejercicio. Un empate conserva la serie más antigua. */
export function exerciseProgressSummary(
  sessions: readonly Session[],
  exId: string,
  timed = false,
): ExerciseProgressSummary | null {
  if (
    timed ||
    sessions.some((session) =>
      session.entries.some((entry) => entry.exId === exId && isTimedEntry(entry)),
    )
  ) {
    const rows = exerciseHistory(sessions, exId)
      .reverse()
      .map((row) => {
        const longest = row.sets.reduce((a, b) => (b.reps > a.reps ? b : a));
        const weight = longest.weight === null ? null : toKg(longest.weight, row.unit);
        return { date: row.date, weight, reps: longest.reps };
      });
    const last = rows[rows.length - 1];
    if (!last) return null;
    const best = rows.reduce((a, b) => (b.reps > a.reps ? b : a));
    return {
      date: last.date,
      latest: { weight: last.weight, reps: last.reps },
      best: { ...best, e1rm: 0 },
      trend: [],
      repsTrend: rows.map(({ date, reps }) => ({ date, reps })),
    };
  }
  const points = exerciseSeries(sessions, exId);
  if (!points.length) return null;
  const matching = sessions
    .filter((session) =>
      session.entries.some(
        (entry) => entry.exId === exId && entry.sets.some((set) => set.done && set.reps > 0),
      ),
    )
    .sort((a, b) => {
      const ta = Date.parse(a.endedAt ?? a.startedAt);
      const tb = Date.parse(b.endedAt ?? b.startedAt);
      return (
        (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0) ||
        sessionDate(b).localeCompare(sessionDate(a)) ||
        b.id.localeCompare(a.id)
      );
    });
  const lastSession = matching[0];
  if (!lastSession) return null;
  const latestEntries = lastSession.entries.filter((entry) => entry.exId === exId);
  const latestDone = latestEntries.flatMap((entry) =>
    entry.sets.filter((set) => set.done && set.reps > 0),
  );
  if (!latestDone.length) return null;
  const bestSet = (sets: typeof latestDone, unit: Session['unit']) =>
    sets.reduce((best, set) => {
      const e = e1rm(setKg(set, unit), set.reps);
      const bestE = e1rm(setKg(best, unit), best.reps);
      return e > bestE || (e === bestE && e === 0 && set.reps > best.reps) ? set : best;
    });
  const lastBest = bestSet(latestDone, lastSession.unit);
  const allDone = sessions.flatMap((session) =>
    session.entries
      .filter((entry) => entry.exId === exId)
      .flatMap((entry) =>
        entry.sets.filter((set) => set.done && set.reps > 0).map((set) => ({ session, set })),
      ),
  );
  const best = allDone.reduce(
    (bestSoFar, current) => {
      const e = e1rm(setKg(current.set, current.session.unit), current.set.reps);
      return e > bestSoFar.e1rm ||
        (e === bestSoFar.e1rm && e === 0 && current.set.reps > bestSoFar.reps)
        ? {
            weight: current.set.weight == null ? null : setKg(current.set, current.session.unit),
            reps: current.set.reps,
            e1rm: e,
            date: sessionDate(current.session),
          }
        : bestSoFar;
    },
    { weight: null as number | null, reps: 0, e1rm: 0, date: '' },
  );
  return {
    date: sessionDate(lastSession),
    latest: {
      weight: lastBest.weight == null ? null : setKg(lastBest, lastSession.unit),
      reps: lastBest.reps,
    },
    best,
    trend: points.map((point) => ({ date: point.iso, e1rm: point.e1rm })),
    repsTrend: sessions
      .map((session) => {
        const reps = session.entries
          .filter((entry) => entry.exId === exId)
          .flatMap((entry) => entry.sets)
          .filter((set) => set.done && set.reps > 0)
          .reduce((bestReps, set) => Math.max(bestReps, set.reps), 0);
        return { date: sessionDate(session), reps };
      })
      .filter((point) => point.reps > 0)
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}
