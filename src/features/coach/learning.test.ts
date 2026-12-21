import { describe, expect, it } from 'vitest';
import type { Exercise, Session } from '@/domain/types';
import { learningPatterns } from './learning';

const exercise: Exercise = {
  id: 'press',
  name: 'Press',
  group: 'pecho',
  equip: '',
  type: 'compuesto',
  sets: 2,
  repMin: 6,
  repMax: 12,
  rest: 90,
  allowed: true,
  custom: false,
  bw: false,
  tags: [],
  tips: '',
};
function session(day: number, reps = 8, weight = 50): Session {
  const date = '2026-09-' + String(day).padStart(2, '0');
  return {
    id: date,
    date,
    startedAt: date + 'T09:00:00Z',
    endedAt: date + 'T10:00:00Z',
    unit: 'kg',
    plan: [{ exId: 'press', sets: 2, repMin: 6, repMax: 12 }],
    entries: [
      {
        exId: 'press',
        personalNote: 'privada',
        notes: 'privada',
        sets: [
          { done: true, weight, reps, ts: date + 'T09:10:00Z' },
          { done: true, weight, reps, ts: date + 'T09:12:30Z' },
        ],
      },
    ],
  };
}
const learn = (history: Session[]) => learningPatterns(history, [exercise], '2026-09-29');
describe('aprendizaje por perfil', () => {
  it('actualiza progresión y confianza, con unidades normalizadas y sin estado entre perfiles', () => {
    const history = [session(1, 6), session(2, 7, 110.23), session(3, 8), session(4, 8, 55)];
    history[1].unit = 'lb';
    expect(learn(history).find((p) => p.title.startsWith('Progresión'))?.evidence).toContain(
      'misma carga en 2 y carga sin perder repeticiones en 1',
    );
    for (let d = 5; d <= 9; d++) history.push(session(d, 8, 55 + d));
    expect(learn(history.reverse())[0].confidence).toBe('moderada');
    expect(learn([])).toEqual([]);
    expect(JSON.stringify(learn(history))).not.toContain('privada');
  });
  it('excluye sesiones de muestra, futuras, antiguas, parciales y variantes no comparables', () => {
    const history = [session(1, 6), session(2, 7), session(3, 8), session(4, 9)];
    history[2].plan![0].repMin = 8;
    expect(learn(history).some((p) => p.title.startsWith('Progresión'))).toBe(false);
    expect(
      learn([
        { ...session(1), partial: true },
        { ...session(2), demo: true },
        session(30),
        { ...session(5), date: '2025-09-05' },
      ]),
    ).toEqual([]);
  });
  it('solo estima intervalos con marcas cronológicas, dentro de la sesión y sin superseries', () => {
    const history = [session(1), session(2), session(3)];
    expect(learn(history)[0].evidence).toContain('150 s en 3 días');
    for (const ts of [undefined, 'invalida', '2026-09-03T09:09:00Z', '2026-09-03T11:00:00Z']) {
      const last = session(3);
      last.entries[0].sets[1].ts = ts;
      expect(learn([...history.slice(0, 2), last])).toEqual([]);
    }
    history[0].entries[0].superset = 'a';
    expect(learn(history)).toEqual([]);
  });
  it('contrasta repeticiones sostenidas solo si hay varios días por intervalo', () => {
    const history = [1, 2, 3, 4, 5, 6].map((day) => session(day));
    for (const s of history.slice(0, 3)) {
      s.entries[0].sets[1].ts = s.date + 'T09:11:00Z';
      s.entries[0].sets[1].reps--;
    }
    expect(learn(history)[0].evidence).toContain(
      '0/3 intervalos de menos de 150 s y 3/3 de 150 s o más',
    );
  });

  it('distingue dificultad declarada de tiempo insuficiente y no infiere dolor', () => {
    const history = [session(1), session(2), session(3)];
    for (const s of history)
      s.entries[0].adaptation = { recommended: { sets: [] }, feedback: 'time' };
    expect(learn(history)).toEqual([]);
    for (const s of history.slice(0, 2)) s.entries[0].adaptation!.feedback = 'difficulty';
    expect(learn(history)[0].evidence).toContain('dificultad en 2 de 3 días');
    expect(JSON.stringify(learn(history))).not.toMatch(/dolor|molestia/);
  });
  it('compara series completadas con su plan, por duración y rachas de tres días', () => {
    const history = [1, 2, 3, 6, 7, 8, 11, 12, 13].map((day, i) => {
      const s = session(day);
      if (i % 3 === 2) {
        s.endedAt = s.date + 'T10:11:00Z';
        s.entries[0].sets.pop();
      }
      return s;
    });
    const result = learn(history);
    expect(result.find((p) => p.title === 'Duración')?.evidence).toContain(
      '6/6 sesiones de hasta 70 min y en 0/3 más largas',
    );
    expect(result.find((p) => p.title === 'Días consecutivos')?.evidence).toContain(
      '0/3 sesiones tras entrenar los dos días previos',
    );
    history[2].endedAt = undefined;
    expect(learn(history).some((p) => p.title === 'Duración')).toBe(false);
  });
});

it('aprende de series sin lastre y separa segundos de repeticiones y descansos', () => {
  const history = [1, 2, 3, 4].map(day => session(day, 6 + day, 0));
  for (const s of history) for (const set of s.entries[0].sets) set.weight = null;
  const bw = { ...exercise, bw: true };
  const compare = (ex: Exercise) => learningPatterns(history, [ex], '2026-09-29');
  expect(compare(exercise)).toEqual([]);
  expect(compare(bw)[0].evidence).toContain('subiste repeticiones');
  for (const s of history) s.entries[0].timed = true;
  expect(compare(bw)).toEqual([]);
  const result = compare({ ...bw, tags: ['isometrico'] });
  expect(result).toHaveLength(1);
  expect(result[0].evidence).toContain('subiste segundos');
  expect(result[0].evidence).not.toContain('repeticiones');
});
