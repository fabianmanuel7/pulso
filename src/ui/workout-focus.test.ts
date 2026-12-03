import { describe, expect, it } from 'vitest';

import type { ActiveEntry, ActiveSet } from '@/domain/types';
import { nextFocusExercise, nextFocusStep, type FocusStep } from './workout-focus';

function exercise(
  name: string,
  sets: (number | '')[],
  done: number[] = [],
  superset?: string,
): ActiveEntry {
  return {
    exId: name,
    name,
    basis: '',
    notes: '',
    restSec: 30,
    repMin: 8,
    repMax: 12,
    superset,
    sets: sets.map((reps, i): ActiveSet => ({
      reps,
      weight: '',
      done: done.includes(i),
      ts: null,
      rpe: null,
    })),
  };
}
function log(entries: ActiveEntry[], step: FocusStep): ActiveEntry[] {
  return entries.map((entry, i) =>
    i !== step.entryIndex
      ? entry
      : {
          ...entry,
          sets: entry.sets.map((set, j) => (j !== step.setIndex ? set : { ...set, done: true })),
        },
  );
}

describe('modo súper simple', () => {
  it('retoma del estado real sin ofrecer de nuevo las series válidamente registradas', () => {
    const entries = [exercise('a', [8, '', 8], [0, 1, 2]), exercise('b', [8])];
    expect(nextFocusStep(entries)).toEqual({ entryIndex: 0, setIndex: 1 });
    expect(nextFocusExercise(entries, { entryIndex: 0, setIndex: 1 })).toBe(1);
    expect(nextFocusStep([exercise('a', [8], [0])])).toBeNull();
    expect(nextFocusStep([])).toBeNull();
  });

  it('completa una ronda de superserie antes de volver al primer ejercicio', () => {
    let entries = [
      exercise('a', [8, 8], [], 's'),
      exercise('b', [8, 8], [], 's'),
      exercise('c', [8]),
    ];
    for (const [entryIndex, setIndex] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [2, 0],
    ]) {
      expect(nextFocusStep(entries)).toEqual({ entryIndex, setIndex });
      entries = log(entries, { entryIndex, setIndex });
    }
    expect(nextFocusStep(entries)).toBeNull();
  });

  it('si los miembros tienen series distintas o se editan manualmente, no muestra los ya terminados', () => {
    const entries = [exercise('a', [8, 8, 8], [0, 1], 's'), exercise('b', [8], [0], 's')];
    expect(nextFocusStep(entries)).toEqual({ entryIndex: 0, setIndex: 2 });
    expect(nextFocusExercise(entries, { entryIndex: 0, setIndex: 2 })).toBeNull();
  });
});
