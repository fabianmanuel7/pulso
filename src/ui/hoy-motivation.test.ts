import { describe, it, expect } from 'vitest';
import type { Session } from '@/domain/types';
import { motivation } from './hoy-motivation';

const today = '2026-11-19';
const week = { current: 2, days: 2, goal: 3, paused: false };
const input = {
  today,
  week,
  rest: false,
  unit: 'kg' as const,
  exercises: [{ id: 'press', name: 'Press', tags: [], type: 'compuesto' as const, bw: false }],
};
function session(date: string, weight = 40, unit: Session['unit'] = 'kg'): Session {
  return {
    date,
    id: date,
    unit,
    startedAt: date,
    entries: [{ exId: 'press', sets: [{ done: true, reps: 8, weight, rpe: null, ts: date }] }],
  };
}

describe('Motivación local de Hoy', () => {
  it('prioriza descanso y pausa sobre el entrenamiento incluso cerca de la meta', () => {
    const sessions = [session('2026-11-18')];
    expect(motivation({ ...input, sessions, rest: true })).toContain('Hoy toca descansar');
    expect(motivation({ ...input, sessions, week: { ...week, paused: true } })).toContain(
      'en pausa',
    );
    expect(motivation({ ...input, sessions })).toContain('a un día');
    expect(motivation({ ...input, sessions, week: { ...week, days: 3 } })).toContain(
      'Meta semanal cumplida',
    );
    expect(motivation({ ...input, sessions, week: { ...week, days: 1 } })).toContain('constancia');
  });
  it('reconoce el regreso y omite fechas futuras, demostraciones y series pendientes', () => {
    const future = session('2026-11-20');
    const pending = session('2026-11-18');
    pending.entries[0].sets[0].done = false;
    const demo = { ...session('2026-11-16'), demo: true };
    const sessions = [future, demo, pending];
    expect(motivation({ ...input, sessions })).toBe('');
    sessions.push(session('2026-11-10'));
    expect(motivation({ ...input, sessions })).toContain('hace 9 días');
    sessions.push(session(today));
    expect(motivation({ ...input, sessions })).toContain('Volviste');
  });
  it('exige un récord frente a todo el historial comparable y convierte la unidad', () => {
    const sessions = [session(today, 100, 'lb'), session('2026-11-18', 30)];
    const message = motivation({ ...input, sessions });
    expect(message).toContain('Récord personal en Press');
    expect(message).toContain('de 38 kg a 57,46 kg');
    expect(motivation({ ...input, sessions: [sessions[0]] })).not.toContain('Récord');
    sessions.push(session('2026-10-01', 50));
    expect(motivation({ ...input, sessions })).not.toContain('Récord');
    expect(
      motivation({ ...input, sessions: [session(today, 60), session('2026-11-17', 60)] }),
    ).not.toContain('Récord');
  });
});
