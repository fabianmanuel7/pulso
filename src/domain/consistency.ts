import { sessionDate } from './analytics';
import { addDays, iso, startOfWeek } from './dates';
import { validSetReps } from './session';
import type { Session, Settings } from './types';

type Preferences = Pick<Settings, 'daysPerWeek' | 'consistency'>;
type History = NonNullable<Settings['consistency']>;

export interface Consistency {
  current: number;
  best: number;
  days: number;
  goal: number;
  shields: number;
  paused: boolean;
  protectedLast: boolean;
  earnedWeeks: number;
}

function goalOf(value: number): number {
  return Number.isFinite(value) ? Math.min(7, Math.max(1, Math.trunc(value))) : 1;
}

/** Un día puede tener varias sesiones o ejercicios registrados por separado. */
export function trainingDays(sessions: readonly Session[], todayIso: string): Set<string> {
  const dates = new Set<string>();
  for (const session of sessions) {
    if (!Array.isArray(session?.entries)) continue;
    const date = sessionDate(session);
    if (
      session.demo ||
      session.source === 'demo' ||
      typeof date !== 'string' ||
      date > todayIso ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      iso(date) !== date ||
      dates.has(date)
    )
      continue;
    if (
      session.entries.some(
        (entry) =>
          Array.isArray(entry?.sets) &&
          entry.sets.some((set) => set?.done && validSetReps(set.reps)),
      )
    )
      dates.add(date);
  }
  return dates;
}

/** Reconstruir el saldo permite editar o borrar entrenos sin premiar dos veces una semana. */
export function weeklyConsistency(
  sessions: readonly Session[],
  settings: Preferences,
  todayIso: string,
): Consistency {
  const thisWeek = startOfWeek(todayIso);
  const lastWeek = addDays(thisWeek, -7);
  const counts = new Map<string, number>();
  let first = thisWeek;
  for (const date of trainingDays(sessions, todayIso)) {
    const week = startOfWeek(date);
    counts.set(week, (counts.get(week) ?? 0) + 1);
    if (week < first) first = week;
  }
  const history = settings.consistency;
  const goals = history?.goals ?? {};
  const pauses = history?.pauses ?? {};
  // Los cambios de meta y las pausas pueden preceder al primer entreno conservado.
  for (const date of [...Object.keys(goals), ...Object.keys(pauses)]) {
    if (date < first && /^\d{4}-\d{2}-\d{2}$/.test(date) && startOfWeek(date) === date)
      first = date;
  }
  let goal = goalOf(history?.initialGoal ?? settings.daysPerWeek);
  let paused = false;
  let current = 0;
  let best = 0;
  let shields = 0;
  let earnedWeeks = 0;
  let protectedLast = false;
  for (let week = first; week <= thisWeek; week = addDays(week, 7)) {
    if (goals[week] !== undefined) goal = goalOf(goals[week]);
    const event = pauses[week];
    if (event === 'resume') paused = false;
    if (event === 'pause' || event === 'after') paused = true;
    if (paused && event !== 'after') continue;
    if ((counts.get(week) ?? 0) >= goal) {
      current++;
      best = Math.max(best, current);
      earnedWeeks++;
      if (earnedWeeks % 4 === 0) shields = Math.min(3, shields + 1);
    } else if (!paused && week !== thisWeek && current > 0) {
      if (shields > 0) {
        shields--;
        if (week === lastWeek) protectedLast = true;
      } else current = 0;
    }
  }
  return {
    current,
    best,
    days: counts.get(thisWeek) ?? 0,
    goal,
    shields,
    paused,
    protectedLast,
    earnedWeeks,
  };
}

/** La meta de una semana ganada queda fijada. El cambio se aplica el próximo lunes. */
export function changeWeeklyGoal(
  sessions: readonly Session[],
  settings: Preferences,
  goal: number,
  todayIso: string,
): History {
  const current = weeklyConsistency(sessions, settings, todayIso);
  const week = startOfWeek(todayIso);
  const goals = { ...settings.consistency?.goals };
  const next = addDays(week, 7);
  delete goals[next];
  goals[current.days >= current.goal ? next : week] = goalOf(goal);
  return {
    ...settings.consistency,
    initialGoal: settings.consistency?.initialGoal ?? settings.daysPerWeek,
    goals,
  };
}

export function changePause(
  sessions: readonly Session[],
  settings: Preferences,
  paused: boolean,
  todayIso: string,
): History {
  const current = weeklyConsistency(sessions, settings, todayIso);
  const history = settings.consistency ?? {};
  if (paused === current.paused) return history;
  const week = startOfWeek(todayIso);
  const event = !paused ? 'resume' : current.days >= current.goal ? 'after' : 'pause';
  return { ...history, pauses: { ...history.pauses, [week]: event } };
}
