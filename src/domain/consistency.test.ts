import { describe, expect, it } from 'vitest';
import { changePause, changeWeeklyGoal, weeklyConsistency } from './consistency';
import { addDays } from './dates';
import type { Session } from './types';

const monday = '2026-11-02';
const week = (n: number) => addDays(monday, 7 * n);
const workout = (date: string): Session => ({
  id: date,
  date,
  startedAt: date,
  unit: 'kg',
  entries: [{ exId: 'remo', sets: [{ weight: null, reps: 10, done: true }] }],
});
const sequence = (count: number) => Array.from({ length: count }, (_, n) => workout(week(n)));
const once = { daysPerWeek: 1 };

describe('constancia por semanas locales', () => {
  it('cuenta días distintos con series reales y respeta domingo, lunes, fechas futuras y demo', () => {
    const sessions = [
      workout(monday),
      { ...workout(monday), id: 'otro' },
      { ...workout('2026-11-03'), entries: [] },
      { ...workout('2026-11-04'), source: 'demo' },
      { ...workout('2026-11-05'), demo: true },
      {
        ...workout('2026-11-06'),
        entries: [{ exId: 'x', sets: [{ weight: 2, reps: 5, done: false }] }],
      },
      {
        ...workout('2026-11-07'),
        entries: [{ exId: 'x', sets: [{ weight: 2, reps: 0, done: true }] }],
      },
      workout('2026-11-08'),
    ];
    const settings = { daysPerWeek: 2 };
    expect(weeklyConsistency(sessions, settings, '2026-11-07')).toMatchObject({
      days: 1,
      current: 0,
    });
    expect(weeklyConsistency(sessions, settings, '2026-11-08')).toMatchObject({
      days: 2,
      current: 1,
    });
    expect(weeklyConsistency(sessions, settings, week(1))).toMatchObject({ days: 0, current: 1 });
    expect(weeklyConsistency(sessions, settings, week(2))).toMatchObject({ current: 0, best: 1 });
  });

  it('recupera la fecha local de startedAt y descarta registros incompletos o fechas imposibles', () => {
    const sessions = [
      { ...workout(''), startedAt: '2026-11-02T23:50:00' },
      { ...workout(''), startedAt: 'inválida' },
      workout('2026-10-34'),
      { ...workout('2026-11-04'), entries: undefined } as unknown as Session,
      { ...workout('2026-11-05'), entries: [{ exId: 'x' }] } as Session,
    ];
    expect(weeklyConsistency(sessions, once, '2026-11-08')).toMatchObject({ days: 1, current: 1 });
  });

  it('el cuarto cumplimiento da un protector y solo una semana cerrada lo consume', () => {
    const sessions = sequence(4);
    expect(weeklyConsistency(sessions, once, week(4))).toMatchObject({
      current: 4,
      shields: 1,
      protectedLast: false,
    });
    expect(weeklyConsistency(sessions, once, week(5))).toMatchObject({
      current: 4,
      shields: 0,
      protectedLast: true,
      earnedWeeks: 4,
    });
    expect(weeklyConsistency(sessions, once, week(6))).toMatchObject({
      current: 0,
      best: 4,
      protectedLast: false,
    });
    sessions.push(workout(week(5)));
    expect(weeklyConsistency(sessions, once, week(5))).toMatchObject({
      current: 5,
      best: 5,
      earnedWeeks: 5,
    });
  });

  it('limita el saldo a tres, incluso si se cruza el cambio de año', () => {
    const sessions = sequence(16);
    expect(weeklyConsistency(sessions, once, week(16)).shields).toBe(3);
    expect(weeklyConsistency(sessions, once, week(19))).toMatchObject({ current: 16, shields: 0 });
    expect(weeklyConsistency(sessions, once, week(20))).toMatchObject({ current: 0, best: 16 });
  });

  it('una pausa larga mantiene el saldo, no suma semanas y permite reanudar', () => {
    const sessions = sequence(4);
    const paused = { ...once, consistency: changePause(sessions, once, true, week(4)) };
    sessions.push(workout(week(6)));
    expect(weeklyConsistency(sessions, paused, week(8))).toMatchObject({
      current: 4,
      earnedWeeks: 4,
      shields: 1,
      paused: true,
    });
    const resumed = { ...once, consistency: changePause(sessions, paused, false, week(8)) };
    sessions.push(workout(week(8)));
    expect(weeklyConsistency(sessions, resumed, week(8))).toMatchObject({
      current: 5,
      paused: false,
      shields: 1,
    });
  });

  it('pausar después de cumplir conserva lo ganado, incluso el protector', () => {
    const sessions = sequence(4);
    const paused = { ...once, consistency: changePause(sessions, once, true, week(3)) };
    expect(weeklyConsistency(sessions, paused, week(3))).toMatchObject({
      current: 4,
      paused: true,
      shields: 1,
    });
    expect(weeklyConsistency(sessions, paused, week(10))).toMatchObject({
      current: 4,
      paused: true,
      shields: 1,
    });
  });

  it('no reescribe semanas anteriores ni la ganada cuando cambia la meta varias veces', () => {
    const sessions = sequence(4);
    const three = { daysPerWeek: 3, consistency: changeWeeklyGoal(sessions, once, 3, week(3)) };
    const two = { daysPerWeek: 2, consistency: changeWeeklyGoal(sessions, three, 2, week(3)) };
    expect(weeklyConsistency(sessions, two, week(3))).toMatchObject({ current: 4, goal: 1 });
    expect(weeklyConsistency(sessions, two, week(4))).toMatchObject({ current: 4, goal: 2 });
    sessions.push(workout(week(4)));
    const one = { ...once, consistency: changeWeeklyGoal(sessions, two, 1, week(4)) };
    expect(weeklyConsistency(sessions, one, week(4))).toMatchObject({ current: 5, goal: 1 });
  });
});
