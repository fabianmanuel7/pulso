import { isAvailable, type EquipmentMap } from '@/domain/data';
import { norm } from '@/domain/text';
import type { Exercise, PlanItem, RoutineItem } from '@/domain/types';

export const lightModes = {
  ten: { label: 'Solo tengo 10 minutos', count: 2, sets: 2, reps: 8, rest: 60 },
  tired: { label: 'Estoy cansado', count: 2, sets: 1, reps: 5, rest: 90 },
  motivation: { label: 'No tengo motivación', count: 1, sets: 1, reps: 6, rest: 60 },
  easy: { label: 'Prefiero algo ligero', count: 3, sets: 1, reps: 8, rest: 75 },
};
export type LightMode = keyof typeof lightModes;

export function lightOptions(
  library: readonly Exercise[],
  equipment: EquipmentMap,
  plan: readonly PlanItem[],
) {
  const planned = new Set(plan.map((item) => item.exId));
  const demanding =
    /dominada|diamante|burpee|sprint|hiit|salto|pliometr|explosiv|avanzad|muscle up|kroc|arrancada|peso muerto|pistol|handstand|lastrad|al fallo|alta intensidad/;
  const score = (ex: Exercise) =>
    Number(planned.has(ex.id)) * 10 +
    Number(ex.fav ?? false) * 3 +
    Number(ex.type === 'movilidad') * 5 +
    Number(ex.type === 'aislado') * 2 +
    Number(!ex.equip) -
    ex.rest / 180;
  return library
    .filter((ex) => ex.allowed && !ex.hidden && isAvailable(ex, equipment))
    .filter(
      (ex) =>
        ex.type !== 'cardio' &&
        ex.rest <= 120 &&
        !demanding.test(norm([ex.name, ...ex.tags].join(' '))),
    )
    .sort((a, b) => score(b) - score(a));
}

// Tanto la selección local como la del modelo pasan por los mismos topes.
// Reconstruimos cada serie para que el inicio no reaplique cargas del historial.
export function lightItems(
  mode: LightMode,
  available: readonly Exercise[],
  plan: readonly PlanItem[],
  proposed?: readonly RoutineItem[],
): PlanItem[] {
  const limits = lightModes[mode];
  const plannedSets = plan.reduce((n, item) => n + (item.sets ?? 3), 0);
  let remaining = plannedSets ? Math.max(1, plannedSets - 1) : limits.count * limits.sets;
  const items: PlanItem[] = [];
  const source: readonly RoutineItem[] = proposed ?? available.map((ex) => ({ exId: ex.id }));
  for (const item of source) {
    if (!remaining || items.length >= limits.count) break;
    const ex = available.find((ex) => ex.id === item.exId);
    if (!ex || items.some((prev) => prev.exId === item.exId)) continue;
    const original = plan.find((prev) => prev.exId === ex.id);
    const isHold = ex.tags.includes('isometrico');
    const max = isHold ? (mode === 'tired' ? 10 : 15) : limits.reps;
    const reps = Math.max(1, Math.min(max, ex.repMin, original?.repMin ?? max, item.repMin ?? max));
    const sets = Math.max(
      1,
      Math.min(remaining, limits.sets, original?.sets ?? limits.sets, item.sets ?? limits.sets),
    );
    items.push({
      exId: ex.id,
      sets,
      repMin: reps,
      repMax: reps,
      rest: limits.rest,
      weight: null,
      basis: 'Sesión breve · esfuerzo cómodo',
      recommendation: { sets: Array.from({ length: sets }, () => ({ reps, weight: null })) },
    });
    remaining -= sets;
  }
  return items;
}
