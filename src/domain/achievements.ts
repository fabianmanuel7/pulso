import { e1rm, isTimedEntry, sessionDate, setKg } from './analytics';
import { diffDays, iso } from './dates';
import { validSetReps } from './session';
import type { Session } from './types';

export interface Achievement {
  id: string;
  title: string;
  icon: string;
  requirement: string;
  progress: number;
  target: number;
  unlocked: boolean;
}

/** Una mejora de e1RM por ejercicio y día. La primera marca solo fija la referencia. */
function recordCount(days: Map<string, Map<string, number>>): number {
  const best = new Map<string, number>();
  let count = 0;
  for (const date of [...days.keys()].sort()) {
    for (const [id, value] of days.get(date)!) {
      const prior = best.get(id);
      if (prior !== undefined && value > prior + 0.01) count++;
      if (prior === undefined || value > prior) best.set(id, value);
    }
  }
  return count;
}

/** Se recalcula con el historial del perfil. No se mantienen banderas entre perfiles. */
export function achievements(
  history: readonly Session[],
  bestWeeks: number,
  todayIso: string,
): Achievement[] {
  const sessions = new Set<string>();
  const days = new Map<string, Map<string, number>>();
  for (const session of history) {
    const date = sessionDate(session);
    if (
      session.demo ||
      session.source === 'demo' ||
      sessions.has(session.id) ||
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      date > todayIso ||
      iso(date) !== date
    )
      continue;
    for (const entry of session.entries) {
      for (const set of entry.sets) {
        if (!set.done || !validSetReps(set.reps)) continue;
        sessions.add(session.id);
        if (!days.has(date)) days.set(date, new Map());
        const marks = days.get(date)!;
        if (session.unit !== 'kg' && session.unit !== 'lb') continue;
        if (isTimedEntry(entry)) continue;
        const value = e1rm(setKg(set, session.unit), set.reps);
        if (value > (marks.get(entry.exId) ?? 0)) marks.set(entry.exId, value);
      }
    }
  }
  const returned = [...days.keys()]
    .sort()
    .some((date, i, sorted) => i > 0 && diffDays(date, sorted[i - 1]) >= 14);
  function badge(
    id: string,
    title: string,
    icon: string,
    requirement: string,
    count: number,
    target: number,
  ): Achievement {
    return {
      id,
      title,
      icon,
      requirement,
      progress: Math.min(count, target),
      target,
      unlocked: count >= target,
    };
  }
  return [
    badge(
      'first',
      'Primer entrenamiento',
      'zap',
      'Guarda tu primera sesión con series completadas.',
      sessions.size,
      1,
    ),
    ...[4, 12, 52].map((weeks, i) =>
      badge(
        'week-' + weeks,
        weeks + ' semanas',
        ['calendar', 'fire', 'sparkles'][i],
        'Alcanza una racha de ' + weeks + ' semanas cumpliendo tu meta semanal.',
        bestWeeks,
        weeks,
      ),
    ),
    badge(
      'hundred',
      '100 sesiones',
      'dumbbell',
      'Completa 100 sesiones de entrenamiento.',
      sessions.size,
      100,
    ),
    badge(
      'records',
      '10 récords',
      'target',
      'Supera 10 marcas previas de 1RM estimado. Cuenta una mejora por ejercicio y día.',
      recordCount(days),
      10,
    ),
    badge(
      'return',
      'De vuelta',
      'refresh',
      'Vuelve a entrenar tras 14 días o más entre sesiones.',
      Number(returned),
      1,
    ),
  ];
}
