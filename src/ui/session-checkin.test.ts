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
