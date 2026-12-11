import { describe, expect, it } from 'vitest';
import type { Exercise, Session } from '@/domain/types';
import { buildLongitudinalMemory } from './longitudinal';

const exercise: Exercise = {
  id: 'bench', name: 'Press banca', group: 'pecho', equip: '', type: 'compuesto',
  sets: 3, repMin: 6, repMax: 10, rest: 90, allowed: true, custom: false, bw: false, tags: [], tips: '',
};
const session = (id: string, date: string, sets: Session['entries'][number]['sets'], plan: NonNullable<Session['plan']>[number], extra: Partial<Session> = {}): Session => ({
  id, date, startedAt: `${date}T10:00:00`, unit: 'kg', entries: [{ exId: 'bench', name: 'Press banca', sets }], plan: [plan], ...extra,
});
const planA = { exId: 'bench', sets: 3, repMin: 6, repMax: 10 };
const planB = { exId: 'bench', sets: 4, repMin: 8, repMax: 12 };
const done = (weight: number, reps: number) => ({ weight, reps, done: true });
const summary = (sessions: Session[]) => buildLongitudinalMemory(sessions, [exercise], [], '2026-10-30', 'kg');

describe('memoria deportiva longitudinal', () => {
  it('resume tendencia, series recientes y el resultado frente a la recomendación', () => {
    const a = session('a', '2026-10-20', [done(60, 8), done(60, 7)], planA);
    const b = session('b', '2026-10-22', [done(62.5, 8), done(62.5, 7)], planA, {
      entries: [{ exId: 'bench', name: 'Press banca', personalNote: 'NO COMPARTIR ESTA NOTA', sets: [done(62.5, 8), done(62.5, 7)], adaptation: { recommended: { sets: [{ weight: 62.5, reps: 8 }, { weight: 62.5, reps: 8 }] }, feedback: 'time' } }],
    });
    const lines = summary([a, b]).join('\n');
    expect(lines).toContain('Press banca [3×6-10]: 2 sesiones');
    expect(lines).toContain('mejora de e1RM');
    expect(lines).toContain('recomendó 62,5 kg×8, 62,5 kg×8 y se registraron 1/2 series iguales');
    expect(lines).toContain('feedback: tiempo');
    expect(lines).not.toContain('NO COMPARTIR ESTA NOTA');
  });

  it('mantiene aparte variantes con rangos y sets distintos', () => {
    const text = summary([
      session('a', '2026-10-20', [done(60, 8)], planA),
      session('b', '2026-10-22', [done(50, 10)], planB),
    ]).join('\n');
    expect(text).toContain('Press banca [3×6-10]: 1 sesiones');
    expect(text).toContain('Press banca [4×8-12]: 1 sesiones');
  });

  it('identifica pausas, estabilidad reciente y carga semanal/mensual por perfil y grupo', () => {
    const text = summary([
      session('a', '2026-09-20', [done(60, 8)], planA),
      session('b', '2026-10-08', [done(60, 8)], planA),
      session('c', '2026-10-20', [done(60, 8)], planA),
      session('d', '2026-10-27', [done(60, 8)], planA),
    ]).join('\n');
    expect(text).toContain('pausa de 18 días');
    expect(text).toContain('últimas 3 sesiones sin cambio de e1RM apreciable');
    expect(text).toContain('7 días: 1 sesiones, 1 series');
    expect(text).toContain('30 días: 3 sesiones, 3 series');
    expect(text).toContain('Pecho: 3 días desde estímulo, 1 series/7d');
  });

  it('no crea patrones cuando no hay sesiones', () => {
    expect(summary([])).toEqual(['Sin sesiones registradas todavía.', 'Perfil reciente: 7 días: 0 sesiones, 0 series, 0 kg; 30 días: 0 sesiones, 0 series, 0 kg.']);
  });
});
