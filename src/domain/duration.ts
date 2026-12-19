import { int } from './num';
import type { Exercise, PlanItem } from './types';

/** Duración prescrita en isométricos y 40 s por serie en los demás. Sin pausa al cambiar dentro de una superserie
 * ni después de la última serie. No incluye calentamiento ni desplazamientos. */
export function estimatedMinutes(
  items: readonly PlanItem[],
  library: readonly Exercise[],
  fallback: number,
): number {
  const byId = new Map(library.map((ex) => [ex.id, ex]));
  const count = (item: PlanItem) => Math.max(1, int(item.sets, 3));
  let seconds = 0;
  for (const [i, item] of items.entries()) {
    const next = items[i + 1];
    const sets = count(item);
    const ex = byId.get(item.exId ?? '');
    const rest = Math.max(0, int(item.rest, ex?.rest ?? fallback));
    const linked = item.superset && next?.superset === item.superset;
    const pauses = linked ? Math.max(0, sets - count(next)) : sets - (next ? 0 : 1);
    const timed = ex?.tags?.includes('isometrico') || item.exId === 'plancha';
    const duration = ((item.repMin ?? ex?.repMin ?? 30) + (item.repMax ?? ex?.repMax ?? 60)) / 2;
    const work = timed
      ? Array.from(
          { length: sets },
          (_, i) => item.targetReps?.[i] ?? item.recommendation?.sets[i]?.reps ?? duration,
        ).reduce((total, value) => total + value, 0)
      : sets * 40;
    seconds += work + pauses * rest;
  }
  return Math.ceil(seconds / 60);
}
