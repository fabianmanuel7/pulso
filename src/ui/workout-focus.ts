import { validSetReps } from '@/domain/session';
import { groupOf } from '@/domain/supersets';
import type { ActiveEntry, ActiveSet } from '@/domain/types';

export interface FocusStep {
  entryIndex: number;
  setIndex: number;
}

export function markedForFocus(set: ActiveSet): boolean {
  return set.done && validSetReps(set.reps);
}

/**
 * Resume from the live session, without writing a cursor. Within a consecutive
 * superset, take one series per exercise before returning for the next round.
 * A set completed manually in the full routine is never offered again.
 */
export function nextFocusStep(entries: readonly ActiveEntry[]): FocusStep | null {
  const indexes = entries.map((entry) => entry.sets.findIndex((set) => !markedForFocus(set)));
  const first = indexes.findIndex((index) => index >= 0);
  if (first < 0) return null;
  let entryIndex = first;
  const group = groupOf(entries, first);
  for (const member of group?.indices ?? []) {
    const memberSet = indexes[member];
    if (memberSet >= 0 && memberSet < indexes[entryIndex]) entryIndex = member;
  }
  return { entryIndex, setIndex: indexes[entryIndex] };
}

/** The next exercise after this one, including the next leg of a superset. */
export function nextFocusExercise(entries: readonly ActiveEntry[], step: FocusStep): number | null {
  const preview = entries.map((entry, index) =>
    index !== step.entryIndex
      ? entry
      : {
          ...entry,
          sets: entry.sets.map((set, j) =>
            j === step.setIndex ? { ...set, done: true, reps: 1 } : set,
          ),
        },
  );
  const immediate = nextFocusStep(preview)?.entryIndex;
  if (immediate !== undefined && immediate !== step.entryIndex) return immediate;
  const next = entries.findIndex(
    (entry, i) => i > step.entryIndex && entry.sets.some((set) => !markedForFocus(set)),
  );
  return next < 0 ? null : next;
}
