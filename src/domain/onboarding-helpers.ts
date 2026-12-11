import { GOAL_REPS, groupLabel, isAvailable, type EquipmentMap } from './data';
import { DEFAULT_SETTINGS } from './defaults';
import { routineFromTemplate, type RoutineDraft } from './plan';
import type { Exercise } from './types';

/** La vista previa y el alta de la rutina usan la misma selección determinista. */
export function firstRoutineForOnboarding(
  exercises: readonly Exercise[],
  equipment: EquipmentMap,
  goal: string,
): RoutineDraft {
  const input = { exercises, equipment, sessions: [], settings: DEFAULT_SETTINGS };
  const template = routineFromTemplate(input, 'full_a', { source: 'onboarding' });
  const available = exercises.filter((ex) => ex.allowed && isAvailable(ex, equipment));
  const onlyBodyweight = available.every((ex) => !ex.equip);
  // La plantilla de cuerpo completo no incluye tríceps. Con solo peso corporal
  // añadimos también las flexiones en lugar de sugerir únicamente planchas.
  const fallback = available.slice(0, 3);
  const draft =
    !onlyBodyweight && template?.items.length
      ? template
      : {
          name: onlyBodyweight ? 'Peso corporal' : 'Primer entrenamiento',
          focus: [...new Set(fallback.map((ex) => groupLabel(ex.group)))].join(' · '),
          items: fallback.map((ex) => ({
            exId: ex.id,
            sets: ex.sets,
            repMin: ex.repMin,
            repMax: ex.repMax,
            rest: ex.rest,
          })),
          source: 'onboarding',
          notes: '',
        };
  const range = GOAL_REPS[goal];
  return {
    ...draft,
    items: draft.items.map((item) => {
      const ex = exercises.find((candidate) => candidate.id === item.exId);
      if (!range || ex?.tags?.includes('isometrico')) return item;
      const min = Math.max(range[0], item.repMin);
      const max = Math.min(range[1], item.repMax);
      return min <= max ? { ...item, repMin: min, repMax: max } : item;
    }),
  };
}
