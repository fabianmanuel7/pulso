import { describe, expect, it } from 'vitest';

import { toggleSet } from '@/domain/session';
import type { ActiveEntry, ActiveSession, ActiveSet } from '@/domain/types';
import {
  canUndoFocusSet,
  focusStepAfter,
  nextFocusStep,
  nudgeFocusReps,
  type FocusStep,
} from './workout-focus';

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
    expect(focusStepAfter(entries, { entryIndex: 0, setIndex: 1 })).toEqual({
      entryIndex: 1,
      setIndex: 0,
    });
    expect(nextFocusStep([exercise('a', [8], [0])])).toBeNull();
    expect(nextFocusStep([])).toBeNull();
  });

  it('anticipa la serie inmediata aunque se repita el ejercicio y el cierre si es la última', () => {
    const entries = [exercise('a', [8, 8]), exercise('b', [8])];
    expect(focusStepAfter(entries, { entryIndex: 0, setIndex: 0 })).toEqual({
      entryIndex: 0,
      setIndex: 1,
    });
    const pair = [exercise('a', [8, 8], [0], 's'), exercise('b', [8, 8], [], 's')];
    expect(focusStepAfter(pair, { entryIndex: 1, setIndex: 0 })).toEqual({
      entryIndex: 0,
      setIndex: 1,
    });
    expect(focusStepAfter([exercise('a', [8])], { entryIndex: 0, setIndex: 0 })).toBeNull();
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
    expect(focusStepAfter(entries, { entryIndex: 0, setIndex: 2 })).toBeNull();
  });
});

describe('ajustes rápidos de repeticiones', () => {
  it.each([
    ['', 1, 1],
    ['', -1, null],
    [0, 1, 1],
    [1, -1, null],
    [10, 1, 11],
    [10, -1, 9],
    [99, 1, null],
    [99, -1, 98],
  ] as const)('reps %s, ajuste %i → %s', (reps, delta, result) => {
    expect(nudgeFocusReps(reps, delta)).toBe(result);
  });
});

describe('recibo de una serie en el modo enfocado', () => {
  const stamp = '2026-12-04T09:30:00.000Z';
  const begin = (entries: ActiveEntry[]): ActiveSession => ({
    id: 'session',
    name: 'Entreno',
    startedAt: stamp,
    dayIso: '2026-12-04',
    unit: 'kg',
    notes: '',
    routineId: null,
    source: 'manual',
    entries,
  });
  const toggle = (session: ActiveSession, step: FocusStep, on: boolean, restRunning: boolean) =>
    toggleSet(session, step.entryIndex, step.setIndex, {
      on,
      autoRest: true,
      restDefault: 30,
      now: stamp,
      restRunning,
    })!;

  it('deshace la última serie manteniendo los valores y el cursor natural', () => {
    const step = { entryIndex: 0, setIndex: 1 };
    const before = begin([exercise('a', [8, 12], [0])]);
    const { session } = toggle(before, step, true, false);
    expect(nextFocusStep(session.entries)).toBeNull();
    const receipt = { ...step, session };
    expect(canUndoFocusSet(session, receipt)).toBe(true);
    const undone = toggle(session, step, false, false);
    expect(nextFocusStep(undone.session.entries)).toEqual(step);
    expect(undone.session.entries[0].sets.map((s) => [s.reps, s.done])).toEqual([
      [8, true],
      [12, false],
    ]);
    expect(canUndoFocusSet(undone.session, receipt)).toBe(false);
  });

  it('el recibo viejo no permite desmarcar otra serie ni cancelar su descanso en una superserie', () => {
    const first = { entryIndex: 0, setIndex: 0 };
    const second = { entryIndex: 1, setIndex: 0 };
    const initial = begin([exercise('a', [8, 8], [], 's'), exercise('b', [8, 8], [], 's')]);
    const a = toggle(initial, first, true, false);
    expect(a.rest.action).toBe('none');
    const receiptA = { session: a.session, ...first };
    const b = toggle(a.session, second, true, false);
    expect(b.rest.action).toBe('start');
    expect(canUndoFocusSet(b.session, receiptA)).toBe(false);
    expect(canUndoFocusSet(b.session, { session: b.session, ...second })).toBe(true);
    const undoB = toggle(b.session, second, false, true);
    expect(undoB.rest.action).toBe('cancel');
    expect(nextFocusStep(undoB.session.entries)).toEqual(second);
  });

  it('no reconstruye un recibo tras recargar, sincronizar o cambiar de sesión', () => {
    const session = begin([exercise('a', [8], [0])]);
    const receipt = { session, entryIndex: 0, setIndex: 0 };
    expect(canUndoFocusSet(null, receipt)).toBe(false);
    expect(canUndoFocusSet(session, null)).toBe(false);
    expect(canUndoFocusSet({ ...session }, receipt)).toBe(false);
    expect(canUndoFocusSet(session, { ...receipt, setIndex: 1 })).toBe(false);
  });
});

it('admite hasta una hora solo para ejercicios cronometrados', () => {
  expect(nudgeFocusReps(99, 1, true)).toBe(100);
  expect(nudgeFocusReps(3600, 1, true)).toBeNull();
  expect(nudgeFocusReps(99, 1)).toBeNull();
});
