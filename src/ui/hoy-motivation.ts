import { sessionDate } from '@/domain/analytics';
import { trainingDays } from '@/domain/consistency';
import { diffDays } from '@/domain/dates';
import type { Exercise, Session, Unit } from '@/domain/types';
import { fromKg, prettyWeight } from '@/domain/units';
import { newPrs, prsBefore } from './progress-helpers';

interface MotivationInput {
  today: string;
  rest: boolean;
  week: { current: number; paused: boolean; days: number; goal: number };
  sessions: readonly Session[];
  exercises: readonly Pick<Exercise, 'id' | 'name' | 'type' | 'tags' | 'bw'>[];
  unit: Unit;
}

/** Solo datos del perfil. Una fecha sin registro no implica que se faltara a una sesión. */
export function motivation({
  today,
  rest,
  week,
  sessions,
  exercises,
  unit,
}: MotivationInput): string {
  if (week.paused) return 'La racha está en pausa. Puedes retomar tu ritmo cuando te venga bien.';
  if (rest) return 'Hoy toca descansar. El descanso también forma parte de tu plan.';
  const dates = [...trainingDays(sessions, today)].sort().reverse();
  if (!dates.length) return '';
  const [latest, previous] = dates;
  const age = diffDays(today, latest);
  if (age <= 1) {
    const validDates = new Set(dates);
    const history = sessions.filter(
      (session) =>
        !session.demo &&
        session.source !== 'demo' &&
        validDates.has(session.date) &&
        (session.unit === 'kg' || session.unit === 'lb'),
    );
    const prior = prsBefore(history, latest);
    const records = history
      .filter((session) => sessionDate(session) === latest)
      .flatMap((session) => newPrs(session, prior))
      .sort((a, b) => b.e1rm - a.e1rm);
    for (const record of records) {
      const before = prior[record.exId];
      const ex = exercises.find((item) => item.id === record.exId);
      if (
        !ex ||
        ex.bw ||
        ex.tags?.includes('isometrico') ||
        ex.type === 'cardio' ||
        ex.type === 'movilidad' ||
        !(before > 0)
      )
        continue;
      const old = prettyWeight(fromKg(before, unit), unit);
      const best = prettyWeight(fromKg(record.e1rm, unit), unit);
      if (old !== best)
        return `Récord personal en ${ex.name}. ${age ? 'Ayer' : 'Hoy'} tu 1RM estimado pasó de ${old} a ${best}.`;
    }
  }
  if (!age && previous && diffDays(latest, previous) >= 5) {
    return `Volviste a entrenar tras ${diffDays(latest, previous)} días entre registros. Esta sesión ya cuenta para tu semana.`;
  }
  if (age >= 5)
    return `Tu último registro fue hace ${age} días. Cuando quieras volver, una sesión corta puede ser un buen comienzo.`;
  if (week.days >= week.goal) return 'Meta semanal cumplida. Disfruta del descanso entre sesiones.';
  if (week.days && week.goal - week.days === 1)
    return 'Estás a un día de tu meta semanal. Elige el momento que mejor te venga.';
  if (week.current >= 2) return 'Tu constancia se nota semana a semana. Sigue a tu ritmo.';
  if (!age) return 'La sesión de hoy ya cuenta para tu meta semanal.';
  return '';
}
