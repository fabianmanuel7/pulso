import { isTimedEntry, sessionDate, setKg } from '@/domain/analytics';
import { addDays, diffDays, iso } from '@/domain/dates';
import type { Exercise, Session, SessionEntry } from '@/domain/types';

export interface LearningPattern {
  title: string;
  evidence: string;
  confidence: 'inicial' | 'moderada';
}

interface Attempt {
  date: string;
  variant: string;
  sets: { kg: number; reps: number }[];
}

function completion(session: Session): boolean | null {
  if (!session.plan?.length) return null;
  const targets = new Map<string, number>();
  for (const item of session.plan) {
    if (!item.sets || item.sets < 1) return null;
    targets.set(item.exId, (targets.get(item.exId) ?? 0) + item.sets);
  }
  for (const entry of session.entries) {
    if (targets.has(entry.exId))
      targets.set(
        entry.exId,
        targets.get(entry.exId)! - entry.sets.filter((set) => set.done && set.reps > 0).length,
      );
  }
  return [...targets.values()].every((left) => left <= 0);
}

function attempt(
  session: Session,
  entry: SessionEntry,
  date: string,
  ex: Exercise,
): Attempt | null {
  const timed = isTimedEntry(entry);
  const plan = session.plan?.find((item) => item.exId === entry.exId);
  if (
    entry.adaptation?.feedback === 'time' ||
    !entry.sets.length ||
    (plan?.sets && plan.sets !== entry.sets.length) ||
    (session.unit !== 'kg' && session.unit !== 'lb') ||
    timed !== !!ex.tags?.includes('isometrico') ||
    entry.sets.some(
      (set, i) =>
        !set.done ||
        !(set.reps > 0) ||
        (set.setIndex ?? i) !== i ||
        (!ex.bw && !timed && !(setKg(set, session.unit) > 0)),
    )
  )
    return null;
  return {
    date,
    variant: JSON.stringify([
      entry.sets.length,
      plan?.sets,
      plan?.repMin,
      plan?.repMax,
      plan?.rest ?? entry.restSec,
      Boolean(entry.superset ?? plan?.superset),
    ]),
    sets: entry.sets.map((set) => ({ kg: setKg(set, session.unit), reps: set.reps })),
  };
}

// El registro marca el final de cada serie. El intervalo incluye la ejecución de la siguiente.
interface Gap {
  seconds: number;
  retained: boolean;
}

function gaps(session: Session, entry: SessionEntry, sample: Attempt): Gap[] {
  if (entry.superset || session.plan?.some((item) => item.exId === entry.exId && item.superset))
    return [];
  const start = Date.parse(session.startedAt),
    end = Date.parse(session.endedAt ?? '');
  const times = entry.sets.map((set) => Date.parse(set.ts ?? ''));
  if (!times.every((t) => t >= start && t <= end)) return [];
  const values: Gap[] = [];
  for (let i = 1; i < times.length; i++) {
    const seconds = (times[i] - times[i - 1]) / 1000;
    if (seconds < 20 || seconds > 600) return [];
    if (Math.abs(sample.sets[i].kg - sample.sets[i - 1].kg) < 0.05)
      values.push({ seconds, retained: sample.sets[i].reps >= sample.sets[i - 1].reps });
  }
  return values;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round((sorted[mid] + sorted[sorted.length - 1 - mid]) / 2);
}

const ratio = (values: boolean[]) => values.filter(Boolean).length + '/' + values.length;

/** Solo datos estructurados del perfil actual. No hay memoria persistente ni lectura de notas. */
export function learningPatterns(
  sessions: readonly Session[],
  exercises: readonly Exercise[],
  todayIso: string,
): LearningPattern[] {
  const since = addDays(todayIso, -89);
  const history = sessions
    .filter(
      (s) =>
        !s.demo &&
        s.source !== 'demo' &&
        s.entries.some((entry) => entry.sets.some((set) => set.done && set.reps > 0)),
    )
    .map((s) => ({ s, date: sessionDate(s) }))
    .filter(({ date }) => date >= since && date <= todayIso && iso(date) === date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const catalog = new Map(exercises.map((ex) => [ex.id, ex]));
  const stats = new Map<
    string,
    {
      previous?: Attempt;
      reps: number;
      weight: number;
      pairs: number;
      days: Set<string>;
      difficult: Set<string>;
      intervals: Map<string, Gap[]>;
    }
  >();
  const short: boolean[] = [],
    long: boolean[] = [],
    consecutive: boolean[] = [],
    spaced: boolean[] = [];
  const dates = new Set(history.map((item) => item.date));
  const patterns: LearningPattern[] = [];
  function add(title: string, evidence: string, n: number) {
    patterns.push({ title, evidence, confidence: n >= 8 ? 'moderada' : 'inicial' });
  }
  for (const { s, date } of history) {
    const complete = s.partial ? null : completion(s);
    if (complete !== null) {
      const minutes = (Date.parse(s.endedAt ?? '') - Date.parse(s.startedAt)) / 60000;
      if (minutes >= 5 && minutes <= 240) (minutes <= 70 ? short : long).push(complete);
      if (date >= addDays(since, 2))
        (dates.has(addDays(date, -1)) && dates.has(addDays(date, -2)) ? consecutive : spaced).push(
          complete,
        );
    }
    for (const entry of s.entries) {
      const ex = catalog.get(entry.exId);
      if (!ex?.allowed || ex.type === 'cardio' || ex.type === 'movilidad') continue;
      if (!stats.has(ex.id))
        stats.set(ex.id, {
          reps: 0,
          weight: 0,
          pairs: 0,
          days: new Set(),
          difficult: new Set(),
          intervals: new Map(),
        });
      const stat = stats.get(ex.id)!;
      const prev = stat.previous;
      stat.previous = undefined;
      if (s.partial || !entry.sets.some((set) => set.done && set.reps > 0)) continue;
      stat.days.add(date);
      if (entry.adaptation?.feedback === 'difficulty') stat.difficult.add(date);
      const current = attempt(s, entry, date, ex);
      if (!current) continue;
      stat.previous = current;
      // El tiempo de ejecución está incluido en el intervalo. En isométricos
      // una serie más larga parecería un descanso mayor por sí sola.
      const intervals = isTimedEntry(entry) ? [] : gaps(s, entry, current);
      if (intervals.length) stat.intervals.set(date, intervals);
      if (
        !prev ||
        prev.variant !== current.variant ||
        date === prev.date ||
        diffDays(date, prev.date) >= 14
      )
        continue;
      stat.pairs++;
      const changes = current.sets.map((set, i) => ({
        kg: set.kg - prev.sets[i].kg,
        reps: set.reps - prev.sets[i].reps,
      }));
      if (
        changes.every((d) => Math.abs(d.kg) < 0.05 && d.reps >= 0) &&
        changes.some((d) => d.reps > 0)
      )
        stat.reps++;
      if (changes.every((d) => d.kg > -0.05 && d.reps >= 0) && changes.some((d) => d.kg >= 0.05))
        stat.weight++;
    }
  }
  // Una observación por categoría. Preferimos la de mayor respaldo.
  const rows = [...stats].map(([id, stat]) => ({
    ...stat,
    name: catalog.get(id)!.name.slice(0, 48),
    metric: catalog.get(id)!.tags?.includes('isometrico') ? 'segundos' : 'repeticiones',
  }));
  const progression = rows
    .filter((r) => r.pairs >= 3 && r.reps + r.weight >= 2)
    .sort((a, b) => b.pairs - a.pairs)[0];
  if (progression)
    add(
      'Progresión · ' + progression.name,
      `En ${progression.pairs} comparaciones, subiste ${progression.metric} con la misma carga en ${progression.reps} y carga sin perder ${progression.metric} en ${progression.weight}.`,
      progression.pairs,
    );
  const difficulty = rows
    .filter((r) => r.days.size >= 3 && r.difficult.size >= 2)
    .sort((a, b) => b.difficult.size - a.difficult.size)[0];
  if (difficulty)
    add(
      'Dificultad · ' + difficulty.name,
      `Marcaste dificultad en ${difficulty.difficult.size} de ${difficulty.days.size} días con este ejercicio.`,
      difficulty.difficult.size,
    );
  const rest = rows.sort((a, b) => b.intervals.size - a.intervals.size)[0];
  if (rest && rest.intervals.size >= 3) {
    const days = [...rest.intervals.values()];
    const before = days.filter((day) => day.some((g) => g.seconds < 150)).length;
    const after = days.filter((day) => day.some((g) => g.seconds >= 150)).length;
    const intervals = days.flat();
    const retained = (longer: boolean) =>
      ratio(intervals.filter((g) => g.seconds >= 150 === longer).map((g) => g.retained));
    if (before >= 3 && after >= 3) {
      add(
        'Descanso · ' + rest.name,
        `Con la misma carga mantuviste o superaste las reps en ${retained(false)} intervalos de menos de 150 s y ${retained(true)} de 150 s o más. Incluyen la ejecución.`,
        Math.min(before, after),
      );
    } else {
      add(
        'Descanso · ' + rest.name,
        `Mediana entre finales de series con la misma carga: ${median(intervals.map((g) => g.seconds))} s en ${rest.intervals.size} días. Incluye la ejecución. Faltan datos para comparar.`,
        rest.intervals.size,
      );
    }
  }
  if (short.length >= 3 && long.length >= 3)
    add(
      'Duración',
      `Completaste las series previstas en ${ratio(short)} sesiones de hasta 70 min y en ${ratio(long)} más largas.`,
      Math.min(short.length, long.length),
    );
  if (consecutive.length >= 3 && spaced.length >= 3)
    add(
      'Días consecutivos',
      `Completaste las series previstas en ${ratio(consecutive)} sesiones tras entrenar los dos días previos y en ${ratio(spaced)} sin esa racha.`,
      Math.min(consecutive.length, spaced.length),
    );
  return patterns;
}
