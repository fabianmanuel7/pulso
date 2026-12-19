import { expect, it } from 'vitest';
import { estimatedMinutes } from './duration';

it('respeta descansos nulos y omite la pausa final', () => {
  expect(estimatedMinutes([], [], 90)).toBe(0);
  expect(estimatedMinutes([{ sets: 3, rest: 0 }], [], 90)).toBe(2);
  expect(estimatedMinutes([{ sets: 3 }], [], 90)).toBe(5);
});
it('descansa entre rondas de una superserie', () => {
  const pair = Array.from({ length: 2 }, () => ({ sets: 3, superset: 'par', rest: 60 }));
  expect(estimatedMinutes(pair, [], 90)).toBe(6);
});

it('usa los segundos prescritos por serie para estimar los isométricos', () => {
  expect(estimatedMinutes([{ exId: 'plancha', sets: 3, targetReps: [120, 90, 90], rest: 30 }], [], 90)).toBe(6);
});
