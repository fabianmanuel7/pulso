import { sessionDate } from './analytics';
import { GROUPS } from './catalog';
import { diffDays, iso } from './dates';
import type { ActiveSession, Exercise, Session } from './types';

interface Stimulus {
  date: string;
  sets: number;
  maxRpe: number | null;
}

/** Lectura visual del último día con trabajo directo. No prescribe descansos. */
function status(
  last: Stimulus | undefined,
  today: string,
): 'unknown' | 'intense' | 'fatigue' | 'partial' | 'recovered' {
  if (!last) return 'unknown';
  const days = diffDays(today, last.date);
  const intense = last.sets >= 6 || (last.maxRpe ?? 0) >= 9;
  if (days === 0 && intense) return 'intense';
  if (days === 0 || (days === 1 && intense)) return 'fatigue';
  if (days === 1 || (days === 2 && intense)) return 'partial';
  return 'recovered';
}

export function muscleRecovery(
  sessions: readonly Session[],
  exercises: readonly Exercise[],
  today: string,
  active: ActiveSession | null = null,
) {
  const keys = new Map(exercises.map((ex) => [ex.id, ex.group]));
  const latest = new Map<string, Stimulus>();
  function add(date: string, entries: Session['entries'] | ActiveSession['entries'], live = false) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || iso(date) !== date) return;
    for (const entry of entries) {
      const key = keys.get(entry.exId) ?? entry.group;
      if (!key) continue;
      const previous = latest.get(key);
      if (previous && previous.date > date) continue;
      const row: Stimulus = previous?.date === date ? previous : { date, sets: 0, maxRpe: null };
      for (const { done, reps, rpe } of entry.sets) {
        if ((live ? done !== true : done === false) || !Number.isFinite(reps) || Number(reps) <= 0)
          continue;
        row.sets++;
        if (typeof rpe === 'number' && rpe >= 1 && rpe <= 10)
          row.maxRpe = Math.max(row.maxRpe ?? 0, rpe);
      }
      if (row.sets) latest.set(key, row);
    }
  }
  for (const session of sessions) add(sessionDate(session), session.entries);
  if (active) add(active.dayIso, active.entries, true);
  return GROUPS.filter(({ key }) => key !== 'movilidad' && key !== 'cardio').map(
    ({ key, label }) => {
      const last = latest.get(key);
      return { key, label, last, status: status(last, today) };
    },
  );
}
