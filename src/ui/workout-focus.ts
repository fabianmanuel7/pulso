import { HOLD_SECONDS_MAX, validSetReps } from '@/domain/session';
import { groupOf, nextInSuperset } from '@/domain/supersets';
import type { ActiveEntry, ActiveSession, ActiveSet } from '@/domain/types';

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
  const entryIndex = entries.findIndex((entry) => entry.sets.some((set) => !markedForFocus(set)));
  if (entryIndex < 0) return null;
  const group = groupOf(entries, entryIndex);
  if (group) return nextInSuperset(entries, group, markedForFocus);
  return {
    entryIndex,
    setIndex: entries[entryIndex].sets.findIndex((set) => !markedForFocus(set)),
  };
}

/** Preview the actual next series, not just the next different exercise on the list. */
export function focusStepAfter(entries: readonly ActiveEntry[], step: FocusStep): FocusStep | null {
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
  return nextFocusStep(preview);
}

/** The two shortcuts never submit the form. An empty field starts at one. */
export function nudgeFocusReps(reps: ActiveSet['reps'], by: -1 | 1, timed = false): number | null {
  const value = Number(reps);
  if (!Number.isFinite(value)) return null;
  const next = Math.round(value) + by;
  return next < 1 || next > (timed ? HOLD_SECONDS_MAX : 99) ? null : next;
}

export interface FocusReceipt extends FocusStep {
  /** An immutable, in-memory snapshot, never persisted or synchronized. */
  session: ActiveSession;
}

/** One-step undo only. Don't undo somebody else's later edit, sync or mark. */
export function canUndoFocusSet(live: ActiveSession | null, receipt: FocusReceipt | null): boolean {
  if (!live || !receipt || live !== receipt.session) return false;
  const set = live.entries[receipt.entryIndex]?.sets[receipt.setIndex];
  return !!set && markedForFocus(set);
}
