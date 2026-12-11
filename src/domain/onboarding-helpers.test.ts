import { describe, expect, it } from 'vitest';

import { equipPreset, seedExercises } from '@/domain/data';
import { firstRoutineForOnboarding } from './onboarding-helpers';

describe('firstRoutineForOnboarding', () => {
  it('solo propone ejercicios realizables con el preset sin equipo', () => {
    const draft = firstRoutineForOnboarding(seedExercises(), equipPreset('ninguno'), 'hipertrofia');
    expect(draft.items.map((item) => item.exId)).toEqual(['plancha', 'flexiones-diamante']);
    expect(draft.items.every((item) => !('weight' in item))).toBe(true);
  });

  it('elige ejercicios disponibles con el equipo seleccionado', () => {
    const draft = firstRoutineForOnboarding(seedExercises(), equipPreset('basico'), 'fuerza');
    const equipment = equipPreset('basico');
    expect(draft.items.length).toBeGreaterThan(0);
    expect(draft.name).toBe('Full body A');
    expect(
      draft.items.every((item) => {
        const exercise = seedExercises().find((candidate) => candidate.id === item.exId);
        return (
          exercise &&
          (exercise.equip === '' || exercise.equip.split('|').some((key) => equipment[key]))
        );
      }),
    ).toBe(true);
  });
});

it('ajusta las repeticiones al objetivo sin cambiar los segundos de plancha', () => {
  const draft = firstRoutineForOnboarding(seedExercises(), equipPreset('ninguno'), 'hipertrofia');
  expect(draft.items.find((item) => item.exId === 'plancha')).toMatchObject({
    repMin: 30,
    repMax: 60,
  });
  expect(draft.items.find((item) => item.exId === 'flexiones-diamante')).toMatchObject({
    repMin: 8,
    repMax: 12,
  });
});
