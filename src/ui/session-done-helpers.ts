/**
 * El resumen que se enseña al TERMINAR una sesión (hoja `SessionDoneSheet`).
 *
 * Es aritmética pura sobre datos ya guardados, igual que `progress-helpers.ts`:
 * lo que se compara, lo que se cuenta y lo que se destaca tiene que poder
 * probarse sin navegador. La vista solo formatea.
 *
 * Decisiones que conviene no «arreglar» sin querer:
 *
 * - **La comparación es contra la sesión ANTERIOR**, no contra la media: la media
 *   esconde el caso que importa (una sesión mala tras una buena, o al revés) y
 *   con pocas sesiones ni existe. Si no hay anterior, `delta` es `null` y la
 *   vista calla en vez de inventar una comparación contra cero.
 * - **Los récords nuevos comparan contra lo ESTRICTAMENTE anterior** a la fecha
 *   de la sesión (`prsBefore`), con margen 0,01 kg: repetir el mismo peso no es
 *   un récord. Dos sesiones el mismo día no se comparan entre sí.
 * - **La racha se mide con la sesión ya dentro del historial**: es la racha de
 *   hoy, que es lo que el usuario quiere ver justo al terminar.
 */
import { durationOf, setsOf, volumeOf } from '@/domain/analytics';
import { achievements, type Achievement } from '@/domain/achievements';
import { weeklyConsistency, type Consistency } from '@/domain/consistency';
import { DEFAULT_SETTINGS } from '@/domain/defaults';
import type { Session, Settings } from '@/domain/types';

import { newPrs, prsBefore } from './progress-helpers';
import type { SessionPr } from './progress-helpers';

export interface SessionDoneSummary {
  /** la sesión recién guardada */
  session: Session;
  volume: number;
  sets: number;
  exercises: number;
  /** duración en MILISEGUNDOS (así la devuelve `durationOf`; `fmtDur` la formatea) */
  duration: number;
  /** Racha semanal y objetivo efectivo al guardar esta sesión. */
  week: Consistency;
  weekCompleted: boolean;
  unlocked: Achievement[];
  /** récords nuevos, vacío si ninguno */
  records: SessionPr[];
  /** diferencia de volumen con la sesión anterior, `null` si no hay anterior */
  delta: number | null;
  /** nombre de la sesión anterior con la que se compara, para el texto */
  previousName: string | null;
  previousDate: string | null;
  /** La sesión anterior con la misma rutina o los mismos ejercicios, para comparar el estímulo. */
  comparableDate: string | null;
  comparableName: string | null;
  comparableDelta: number | null;
}

/** La sesión inmediatamente anterior por fecha (no cuenta la propia). */
function previousSession(sessions: readonly Session[], current: Session): Session | null {
  const date = sessionDateOf(current);
  let best: Session | null = null;
  let bestDate = '';
  for (const session of sessions) {
    if (session.id === current.id) continue;
    const candidate = sessionDateOf(session);
    /* el orden importa: a igual fecha gana la de `endedAt` más tardía */
    const later =
      candidate > bestDate ||
      (candidate === bestDate && (session.endedAt ?? '') > (best?.endedAt ?? ''));
    if (candidate <= date && later) {
      best = session;
      bestDate = candidate;
    }
  }
  return best;
}

function sessionDateOf(session: Session): string {
  return String(session.date ?? '');
}

function previousComparable(sessions: readonly Session[], current: Session): Session | null {
  const currentDate = sessionDateOf(current);
  const ids = [...new Set(current.entries.map((entry) => entry.exId))].sort();
  let best: Session | null = null;
  for (const candidate of sessions) {
    if (candidate.id === current.id || sessionDateOf(candidate) >= currentDate) continue;
    const sameRoutine = !!current.routineId && current.routineId === candidate.routineId;
    const otherIds = [...new Set(candidate.entries.map((entry) => entry.exId))].sort();
    const sameExercises =
      ids.length > 0 &&
      ids.length === otherIds.length &&
      ids.every((id, index) => id === otherIds[index]);
    if (!(sameRoutine || sameExercises)) continue;
    if (
      !best ||
      sessionDateOf(candidate) > sessionDateOf(best) ||
      (sessionDateOf(candidate) === sessionDateOf(best) &&
        (candidate.endedAt ?? '') > (best.endedAt ?? ''))
    )
      best = candidate;
  }
  return best;
}

/**
 * `sessions` es el historial COMPLETO ya con `current` dentro (es lo que acaba
 * de escribir `commitSession`). De ahí salen la anterior y la racha.
 */
export function sessionDoneSummary(
  current: Session,
  sessions: readonly Session[],
  todayIso: string,
  settings: Pick<Settings, 'daysPerWeek' | 'consistency'> = DEFAULT_SETTINGS,
): SessionDoneSummary {
  const before = sessions.filter((session) => session.id !== current.id);
  const previousWeekState = weeklyConsistency(before, settings, todayIso);
  const week = weeklyConsistency(sessions, settings, todayIso);
  const prior = achievements(before, previousWeekState.best, todayIso);
  const unlocked = achievements(sessions, week.best, todayIso).filter(
    (badge) => badge.unlocked && !prior.some((old) => old.id === badge.id && old.unlocked),
  );
  const volume = volumeOf(current);
  const previous = previousSession(sessions, current);
  const comparable = previousComparable(sessions, current);
  const records = newPrs(current, prsBefore(sessions, sessionDateOf(current)));

  return {
    session: current,
    volume,
    sets: setsOf(current),
    exercises: current.entries.length,
    duration: durationOf(current),
    week,
    weekCompleted: !week.paused && week.days >= week.goal && previousWeekState.days < week.goal,
    unlocked,
    records,
    delta: previous ? volume - volumeOf(previous) : null,
    previousName: previous ? (previous.name ?? null) : null,
    previousDate: previous ? sessionDateOf(previous) : null,
    comparableDate: comparable ? sessionDateOf(comparable) : null,
    comparableName: comparable?.name ?? null,
    comparableDelta: comparable ? volume - volumeOf(comparable) : null,
  };
}
