import { describe, expect, it } from 'vitest';

import type { PlanItem, RoutineItem } from '@/domain/types';

import { checkInRoutineItems, sessionCheckInPrompt } from './session-checkin';

describe('session check-in', () => {
  it('incluye los cuatro datos y la sesión actual en el turno explícito', () => {
    const items: PlanItem[] = [{ exId: 'press', sets: 4, repMin: 6, repMax: 8, rest: 120 }];
    const prompt = sessionCheckInPrompt(
      { energy: 2, sleepHours: 5.5, minutes: 30, soreness: 'hombro derecho' },
      items,
      (id) => (id === 'press' ? 'Press banca' : id),
    );
    expect(prompt).toContain('Energía: 2/5');
    expect(prompt).toContain('Sueño: 5.5 horas');
    expect(prompt).toContain('Tiempo disponible: 30 minutos');
    expect(prompt).toContain('Molestias: hombro derecho');
    expect(prompt).toContain('Press banca: 4 series, 6-8 repeticiones');
    expect(prompt).toContain('No cambies ninguna rutina ni el calendario');
  });

  it('no inventa molestias cuando el campo está vacío y clona al aceptar', () => {
    const item: RoutineItem = { exId: 'press', sets: 3 };
    const prompt = sessionCheckInPrompt(
      { energy: 3, sleepHours: 7, minutes: 60, soreness: '   ' },
      [{ exId: 'press' }],
      (id) => id,
    );
    const accepted = checkInRoutineItems([item]);
    expect(prompt).toContain('Molestias: ninguna indicada');
    expect(accepted).toEqual([item]);
    expect(accepted[0]).not.toBe(item);
  });
});

it('identifica el par sin enviar el id interno y distingue las cargas previstas por serie', () => {
  const prompt = sessionCheckInPrompt(
    { energy: 4, sleepHours: 7, minutes: 45, soreness: '' },
    [
      { exId: 'remo', superset: 'coach-privado', weight: 18 },
      { exId: 'plancha', superset: 'coach-privado' },
      { exId: 'curl', sets: 2, sourceUnit: 'kg', recommendation: {
        sets: [{ weight: 9.77, reps: 12 }, { weight: 12, reps: 8 }],
      } },
    ],
    id => id,
    'lb',
  );
  expect(prompt).toContain('superserie A (1/2)');
  expect(prompt).toContain('superserie A (2/2)');
  expect(prompt).not.toContain('coach-privado');
  expect(prompt).toContain('cargas por serie 9.77/12 kg');
});
