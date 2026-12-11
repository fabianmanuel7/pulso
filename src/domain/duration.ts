import { int } from './num';
import type { Exercise, PlanItem } from './types';

/** 40 s de trabajo por serie. Sin pausa al cambiar dentro de una superserie
 * ni después de la última serie. No incluye calentamiento ni desplazamientos. */
export function estimatedMinutes(
  items: readonly PlanItem[],
  library: readonly Exercise[],
  fallback: number,
): number {
  const rests = new Map(library.map((ex) => [ex.id, ex.rest]));
  const count = (item: PlanItem) => Math.max(1, int(item.sets, 3));
  let seconds = 0;
  for (const [i, item] of items.entries()) {
    const next = items[i + 1];
    const sets = count(item);
    const rest = Math.max(0, int(item.rest, rests.get(item.exId ?? '') ?? fallback));
    const linked = item.superset && next?.superset === item.superset;
    const pauses = linked ? Math.max(0, sets - count(next)) : sets - (next ? 0 : 1);
    seconds += sets * 40 + pauses * rest;
  }
  return Math.ceil(seconds / 60);
}
