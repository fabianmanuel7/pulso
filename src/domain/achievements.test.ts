import { describe, expect, it } from 'vitest';
import { achievements } from './achievements';
import { addDays } from './dates';
import type { Session } from './types';
const today = '2026-12-10';
function workout(i: number, weight = 50): Session {
  const date = addDays(today, i);
  return {
    id: String(i),
    date,
    startedAt: date + 'T12:30:00',
    unit: 'kg',
    entries: [{ exId: 'press', sets: [{ done: true, weight, reps: 6 }] }],
  };
}
const badges = (sessions: Session[], best = 0) => achievements(sessions, best, today);
describe('logros locales del perfil', () => {
  it('ignora demos, fechas futuras, sesiones vacías y entradas sin completar', () => {
    const undone = workout(-3);
    undone.entries[0].sets[0].done = false;
    expect(
      badges([
        undone,
        { ...workout(-1), demo: true },
        workout(1),
        { ...workout(0), entries: [] },
      ]).some((item) => item.unlocked),
    ).toBe(false);
    expect(
      badges([workout(0)])
        .filter((item) => item.unlocked)
        .map((item) => item.id),
    ).toEqual(['first']);
    expect(badges([]).every((item) => !item.unlocked)).toBe(true);
  });
  it('aplica los umbrales de la mejor racha, sin perder logros al romperla', () => {
    for (const weeks of [4, 12, 52]) {
      const reached = (n: number) =>
        badges([workout(0)], n).find((b) => b.id === 'week-' + weeks)?.unlocked;
      expect(reached(weeks - 1)).toBe(false);
      expect(reached(weeks)).toBe(true);
    }
  });
  it('requiere 100 sesiones distintas y 14 días para la vuelta', () => {
    const history = Array.from({ length: 99 }, (_, i) => workout(-i));
    const unlocked = (s: Session[], id: string) => badges(s).find((b) => b.id === id)?.unlocked;
    expect(unlocked([...history, workout(0)], 'hundred')).toBe(false);
    expect(unlocked([...history, workout(-99)], 'hundred')).toBe(true);
    expect(unlocked([workout(0), workout(-13)], 'return')).toBe(false);
    expect(unlocked([workout(0), workout(-14)], 'return')).toBe(true);
  });
  it('los récords requieren mejora frente a otra fecha, normalizan unidades y agrupan el día', () => {
    const marks = Array.from({ length: 10 }, (_, i) => workout(i - 10, 50 + i));
    const record = (s: Session[]) => badges(s).find((b) => b.id === 'records')!;
    expect(record(marks).progress).toBe(9);
    expect(record([...marks, { ...workout(0, 130), unit: 'lb' }]).unlocked).toBe(false);
    expect(record([workout(0, 60), ...marks].reverse()).unlocked).toBe(true);
    expect(record([workout(-1), workout(0, 52), { ...workout(0, 53), id: 'late' }]).progress).toBe(
      1,
    );
    expect(record([workout(-1, 0), workout(0, 55)]).progress).toBe(0);
  });
});
