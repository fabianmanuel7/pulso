import { describe, expect, it } from 'vitest';
import { muscleRecovery } from './recovery';
import type { ActiveSession, Session } from './types';

const today = '2026-12-12';

function workout(date: string, count: number, rpe?: number): Session {
  return {
    id: date,
    date,
    startedAt: date + 'T12:00:00',
    unit: 'kg',
    entries: [
      {
        exId: 'press',
        group: 'pecho',
        sets: Array.from({ length: count }, () => ({ done: true, reps: 8, weight: 20, rpe })),
      },
    ],
  };
}

function chest(sessions: Session[], active: ActiveSession | null = null) {
  return muscleRecovery(sessions, [], today, active).find((row) => row.key === 'pecho');
}

describe('mapa orientativo de recuperación', () => {
  it('mantiene en gris grupos sin datos, fechas inválidas, futuras y series pendientes', () => {
    const unfinished = workout(today, 1);
    unfinished.entries[0].sets[0].done = false;
    const rows = muscleRecovery(
      [unfinished, workout('2026-12-13', 2), workout('2026-11-31', 8)],
      [],
      today,
    );
    expect(rows.every((row) => row.status === 'unknown')).toBe(true);
    expect(rows.some((row) => ['cardio', 'movilidad'].includes(row.key))).toBe(false);
  });
  it.each([
    [today, 'fatigue', 'intense'],
    ['2026-12-11', 'partial', 'fatigue'],
    ['2026-12-10', 'recovered', 'partial'],
    ['2026-12-09', 'recovered', 'recovered'],
  ])('estima el último día %s con y sin esfuerzo', (date, normal, intense) => {
    expect(chest([workout(date, 5)])?.status).toBe(normal);
    expect(chest([workout(date, 5, 9)])?.status).toBe(intense);
    expect(chest([workout(date, 6)])?.status).toBe(intense);
  });
  it('agrega el mismo día sin mezclar días, RPE inválido ni repeticiones vacías', () => {
    const invalid = workout(today, 1, 10);
    invalid.entries[0].sets[0].reps = 0;
    const previous = workout('2026-12-01', 10, 10);
    const latest = workout(today, 3, 8);
    expect(chest([previous, latest, invalid, workout(today, 2, 11), previous])).toMatchObject({
      last: { date: today, sets: 5, maxRpe: 8 },
      status: 'fatigue',
    });
  });
  it('solo suma series completadas de la sesión en curso', () => {
    const active: ActiveSession = {
      id: 'a',
      name: 'Plan',
      dayIso: today,
      startedAt: today + 'T12:00:00',
      source: 'free',
      notes: '',
      routineId: null,
      unit: 'kg',
      entries: [
        {
          exId: 'press',
          group: 'pecho',
          name: 'Press',
          repMin: 6,
          repMax: 10,
          notes: '',
          sets: [true, false].map((done) => ({ done, weight: 20, reps: 8, ts: null, rpe: null })),
        },
      ],
    };
    expect(chest([workout(today, 5)], active)).toMatchObject({
      last: { sets: 6 },
      status: 'intense',
    });
  });
});
