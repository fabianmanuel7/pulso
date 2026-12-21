import { describe, expect, it } from 'vitest';
import type { Exercise, Session, Unit } from '@/domain/types';
import { proactiveSignals } from './proactive';

const bench: Exercise = {
  id: 'bench',
  name: 'Press banca',
  group: 'pecho',
  equip: '',
  type: 'compuesto',
  sets: 2,
  repMin: 6,
  repMax: 10,
  rest: 90,
  allowed: true,
  custom: false,
  bw: false,
  tags: [],
  tips: '',
};
const row = { ...bench, id: 'row', name: 'Remo', group: 'espalda' };
function session(day: number, reps = 8, weight = 50, ex = bench): Session {
  const date = '2026-10-' + String(day).padStart(2, '0');
  return {
    id: date,
    date,
    startedAt: date + 'T08:00:00',
    unit: 'kg',
    plan: [{ exId: ex.id, sets: 2, repMin: 6, repMax: 10 }],
    notes: 'privada',
    entries: [
      {
        exId: ex.id,
        personalNote: 'privada',
        notes: 'privada',
        sets: [
          { done: true, weight, reps },
          { done: true, weight, reps: reps - 1 },
        ],
      },
    ],
  };
}
const signals = (sessions: Session[], units: Unit = 'kg', exercises = [bench, row]) =>
  proactiveSignals({ sessions, settings: { units }, exercises, todayIso: '2026-10-30' });

describe('señales proactivas de Hoy', () => {
  it('ordena por día, compara kg y lb y muestra exclusivamente la unidad elegida', () => {
    const middle = session(26, 8, 110.23);
    middle.unit = 'lb';
    const history = [session(29), session(23), middle];
    const [signal] = signals(history, 'lb');
    expect(signal.kind).toBe('plateau');
    expect(signal.evidence).toContain('110,23 lb × 8, 110,23 lb × 7');
    expect(JSON.stringify(signal)).not.toMatch(/privada|kg/);
    expect(signals(history)[0].evidence).toContain('50 kg × 8');
    middle.unit = 'kg';
    expect(signals(history)).toEqual([]);
  });

  it('exige tres días comparables y recientes', () => {
    for (const middle of [
      session(29),
      { ...session(26), demo: true },
      { ...session(26), partial: true },
      { ...session(26), plan: [{ exId: bench.id, sets: 2, repMin: 8, repMax: 12 }] },
      session(26, 8, 0),
      session(26, 9),
      session(31),
    ])
      expect(signals([session(23), middle, session(29)])).toEqual([]);
    expect(signals([session(15), session(18), session(22)])).toEqual([]);
  });

  it('omite series incompletas, cambios de contexto y menor esfuerzo', () => {
    const a = session(23),
      b = session(26),
      c = session(29);
    const history = [a, b, c];
    b.entries[0].superset = 'pair';
    expect(signals(history)).toEqual([]);
    b.entries[0].superset = null;
    b.entries[0].sets[1].done = false;
    expect(signals(history)).toEqual([]);
    b.entries[0].sets[1].done = true;
    for (const extra of [{ tags: ['isometrico'] }, { allowed: false }])
      expect(signals(history, 'kg', [{ ...bench, ...extra }])).toEqual([]);
    a.entries[0].sets.forEach((set) => (set.rpe = 9));
    c.entries[0].sets.forEach((set) => (set.rpe = 7));
    expect(signals(history)).toEqual([]);
  });

  it('pregunta por fatiga sin atribuir causas y solo plantea descarga con dos esfuerzos altos', () => {
    const a = session(23, 10),
      b = session(26, 9),
      c = session(29, 8);
    const history = [a, b, c];
    c.entries[0].sets[1].rpe = 9;
    expect(signals(history)[0].kind).toBe('decline');
    expect(signals(history)[0].question).toContain('si hay fatiga');
    b.entries[0].adaptation = { recommended: { sets: [] }, feedback: 'difficulty' };
    expect(signals(history)[0].kind).toBe('deload');
    expect(signals(history)[0].question).toContain('descarga');
    c.entries[0].adaptation = { recommended: { sets: [] }, feedback: 'time' };
    expect(signals(history)).toEqual([]);
  });

  it('prioriza la pausa y conserva el aviso al volver sin atribuir el motivo', () => {
    const history = [session(9), session(15)];
    expect(signals(history)[0].evidence).toContain('15 días');
    const result = signals([...history, session(29)]);
    expect(result).toHaveLength(1);
    expect(result[0].kind).toBe('return');
    expect(result[0].evidence).toContain('14 días');
    expect(signals([session(15)])).toEqual([]);
  });

  it('requiere antecedentes del grupo y tres días distintos con otros grupos', () => {
    const history = [session(10), session(16), session(20, 8, 50, row), session(24, 9, 50, row)];
    expect(signals([...history, session(24, 9, 50, row)])).toEqual([]);
    history.push(session(29, 10, 50, row));
    expect(signals(history)[0].kind).toBe('group');
    expect(signals(history)[0].title).toContain('Pecho');
    expect(signals(history.slice(1))).toEqual([]);
    expect(signals([...history, session(30)])).toEqual([]);
  });
});

it('detecta estancamiento y bajadas sin lastre sin contar el cero como descenso', () => {
  const ex = { ...bench, bw: true };
  const history = [session(23, 10, 0), session(26, 10, 0), session(29, 10, 0)];
  const check = () => signals(history, 'kg', [ex]);
  expect(check()[0].kind).toBe('plateau');
  expect(check()[0].evidence).toContain('10 reps, 9 reps');
  history[2].entries[0].sets[1].reps--;
  expect(check()).toEqual([]);
  history[1].entries[0].sets[0].reps--;
  history[2].entries[0].sets[0].reps--;
  expect(check()[0].kind).toBe('decline');
  for (const s of history.slice(1)) s.entries[0].sets[1].rpe = 9;
  expect(check()[0].kind).toBe('deload');
});

it('expresa una plancha en segundos y descarta muestras medidas en repeticiones', () => {
  const ex = { ...bench, bw: true, tags: ['isometrico'] };
  const history = [23, 26, 29].map((d) => session(d, 40, 0));
  for (const s of history) s.entries[0].timed = true;
  expect(signals(history, 'kg', [ex])[0].evidence).toContain('40 s, 39 s');
  history[1].entries[0].timed = false;
  expect(signals(history, 'kg', [ex])).toEqual([]);
});
