import { BARS_DEFAULT, PLATES_DEFAULT } from '@/domain/defaults';
import { describe, expect, it } from 'vitest';

import type { Exercise, PlateStock, Session } from '@/domain/types';
import { validateCoachPayloadWeights } from './weights';
import type { CoachWeightSnapshot } from './weights';

const weighted: Exercise = {
  id: 'press', name: 'Press de banca', group: 'pecho', equip: 'barra_olimpica',
  type: 'compuesto', sets: 3, repMin: 6, repMax: 10, rest: 120,
  allowed: true, custom: false, bw: false, tags: [], tips: '',
};
const machine: Exercise = { ...weighted, id: 'jalon', name: 'Jalón', equip: 'maquina_polea' };
const bodyweight: Exercise = { ...weighted, id: 'dominadas', name: 'Dominadas', equip: '', bw: true };
const plates: PlateStock[] = [{ w: 2.5, unit: 'kg', discs: 4, on: true }];

function session(
  exId: string,
  weight: number,
  done = true,
  unit: 'kg' | 'lb' = 'kg',
  date = '2026-12-01',
  failed = false,
): Session {
  return {
    id: `s-${exId}-${date}`, date, startedAt: `${date}T10:00:00.000Z`,
    endedAt: `${date}T11:00:00.000Z`, unit,
    entries: [{
      exId, name: exId, sets: [{ weight, reps: 8, done }],
      ...(failed ? { adaptation: { recommended: { sets: [] }, feedback: 'difficulty' as const } } : {}),
    }],
  };
}

function snapshot(overrides: Partial<CoachWeightSnapshot> = {}): CoachWeightSnapshot {
  const settings: CoachWeightSnapshot['settings'] = {
    units: 'kg', increment: 2.5, plates, bars: { olimpica: 20, ez: 8, mancuerna: 2 }, plateModes: {},
  };
  return {
    settings,
    sessions: [session('press', 20), session('jalon', 40)],
    equipment: { barra_olimpica: true },
    exercises: [weighted, machine, bodyweight],
    ...overrides,
  };
}

describe('validateCoachPayloadWeights', () => {
  it('omite cargas sin historial completado y mantiene ausente, null y peso corporal 0', () => {
    const out = validateCoachPayloadWeights({ exercises: [
      { exId: 'sin-historial', name: 'Ejercicio nuevo', weight: 10 },
      { exId: 'press', weight: null },
      { exId: 'dominadas', weight: 0 },
      { exId: 'dominadas' },
    ] }, snapshot({ sessions: [] }));
    expect(out.payload).toEqual({ exercises: [
      { exId: 'sin-historial', name: 'Ejercicio nuevo' },
      { exId: 'press', weight: null },
      { exId: 'dominadas', weight: 0 },
      { exId: 'dominadas' },
    ] });
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toContain('referencia fiable');
  });

  it('permite el siguiente peso montable real y ajusta pesos intermedios y rechaza saltos', () => {
    const out = validateCoachPayloadWeights({ exercises: [
      { exId: 'press', name: 'Press de banca', weight: 25 },
      { exId: 'press', name: 'Press de banca', weight: 30 },
      { exId: 'press', name: 'Press de banca', weight: 22.5 },
    ] }, snapshot());
    expect(out.payload).toEqual({ exercises: [
      { exId: 'press', name: 'Press de banca', weight: 25 },
      { exId: 'press', name: 'Press de banca' },
      { exId: 'press', name: 'Press de banca', weight:20 },
    ] });
    expect(out.warnings).toHaveLength(2);
  });

  it('valida suggestion, plan semanal y rutina anidada sin exigir discos a máquinas', () => {
    const out = validateCoachPayloadWeights({
      exercises: [{ exId: 'jalon', name: 'Jalón', weight: 42.5 }],
      days: [{ items: [{ exId: 'jalon', name: 'Jalón', weight: 50 }] }],
      routine: { title: 'Rutina', items: [{ exId: 'jalon', name: 'Jalón', weight: 42.5 }] },
    }, snapshot({ settings: {
      ...snapshot().settings,
      /* No hay inventario de discos: una máquina conserva el incremento del perfil. */
      plates: [],
    } }));
    expect(out.payload).toEqual({
      exercises: [{ exId: 'jalon', name: 'Jalón', weight: 42.5 }],
      days: [{ items: [{ exId: 'jalon', name: 'Jalón' }] }],
      routine: { title: 'Rutina', items: [{ exId: 'jalon', name: 'Jalón', weight: 42.5 }] },
    });
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toContain('siguiente escalón');
  });

  it('omite barra ajustable si el inventario de discos está vacío', () => {
    const out = validateCoachPayloadWeights({ exercises: [{ exId: 'press', weight: 20 }] }, snapshot({
      settings: { ...snapshot().settings, plates: [] },
    }));
    expect(out.payload).toEqual({ exercises: [{ exId: 'press' }] });
    expect(out.warnings[0]).toContain('inventario de discos');
  });

  it('convierte el historial de lb a unidad de usuario antes de fijar el siguiente escalón', () => {
    const out = validateCoachPayloadWeights({ exercises: [{ exId: 'jalon', weight: 22.5 }] }, snapshot({
      sessions: [session('jalon', 44.09, true, 'lb')],
    }));
    expect(out.payload).toEqual({ exercises: [{ exId: 'jalon', weight: 22.5 }] });
  });

  it('toma la sesión más reciente, no el récord antiguo, y bloquea el salto tras dificultad', () => {
    const out = validateCoachPayloadWeights({ exercises: [
      { exId: 'jalon', weight: 42.5 },
    ] }, snapshot({ sessions: [
      session('jalon', 60, true, 'kg', '2026-11-30'),
      session('jalon', 40, true, 'kg', '2026-12-02', true),
    ] }));
    expect(out.payload).toEqual({ exercises: [{ exId: 'jalon' }] });
    expect(out.warnings[0]).toContain('siguiente escalón');
  });
});

it('ajusta las series y la carga principal con el mismo límite y no modifica el original', () => {
  const input = {
    items: [
      { exId: 'press', weight: 24, recommendation: { sets: [{ weight: 24 }, { weight: 30 }] } },
    ],
  };
  const result = validateCoachPayloadWeights(input, snapshot());
  expect(result.payload).toEqual({
    items: [
      { exId: 'press', weight: 25, recommendation: { sets: [{ weight: 25 }, { weight: null }] } },
    ],
  });
  expect(input.items[0].weight).toBe(24);
  expect(result.warnings).toHaveLength(2);
});

it('respeta el modo sin discos aunque no haya inventario', () => {
  const input = { items: [{ exId: 'press', weight: 21 }] };
  const snap = snapshot();
  snap.settings.plateModes.press = 'none';
  snap.settings.plates = [];
  expect(validateCoachPayloadWeights(input, snap).payload).toEqual(input);
});

it('comprueba el escalón tras ajustar a discos y rechaza exceder el inventario', () => {
  const snap = snapshot({ sessions: [session('press', 9.54)] });
  snap.settings.bars = BARS_DEFAULT;
  snap.settings.plates = [...PLATES_DEFAULT];
  snap.settings.plateModes.press = 'db2';
  const result = validateCoachPayloadWeights(
    {
      items: [
        { exId: 'press', weight: 10 },
        { exId: 'press', weight: 10.54 },
        { exId: 'press', weight: 100 },
      ],
    },
    snap,
  );
  expect(result.payload).toEqual({
    items: [{ exId: 'press', weight: 9.77 }, { exId: 'press' }, { exId: 'press' }],
  });
});

it('una serie pesada aislada o un rango incompleto no autorizan progresar', () => {
  const s = session('jalon', 40);
  const payload = { exercises: [{ exId: 'jalon', weight: 42.5 }] };
  const validate = () => validateCoachPayloadWeights(payload, snapshot({ sessions: [s] })).payload;
  s.plan = [{ exId: 'jalon', sets: 3, repMin: 8, repMax: 12 }];
  s.entries[0].sets = [50, 40, 40].map(weight => ({ weight, reps: 12, done: true }));
  const variable = validate() as { exercises: Record<string, unknown>[] };
  expect(variable.exercises[0]).not.toHaveProperty('weight');
  expect(variable.exercises[0]).toMatchObject({
    recommendation: { sets: [{ weight: 50 }, { weight: 40 }, { weight: 40 }] },
  });
  s.entries[0].sets[0] = { weight: 40, reps: 10, done: true };
  expect(validate()).toEqual({ exercises: [{ exId: 'jalon' }] });
  s.entries[0].sets[0].reps = 12;
  expect(validate()).toEqual(payload);
  s.entries[0].adaptation = { feedback: 'time', recommended: { sets: [] } };
  expect(validate()).toEqual({ exercises: [{ exId: 'jalon' }] });
});

it('no autoriza aumentar el lastre por completar una plancha larga', () => {
  const snap = snapshot({ exercises: [{ ...bodyweight, id: 'plancha', tags: ['isometrico'] }], sessions: [session('plancha', 5)] });
  const payload = { exercises: [{ exId: 'plancha', weight: 7.5 }] };
  expect(validateCoachPayloadWeights(payload, snap).payload).toEqual({ exercises: [{ exId: 'plancha' }] });
});

it('en registros libres evita recomendar tres series más pesadas por una sola serie anterior', () => {
  const item = { exId: 'jalon', sets: 3, repMin: 6, repMax: 8 };
  const out = validateCoachPayloadWeights({ exercises: [{ ...item, weight: 42.5 }] }, snapshot());
  expect(out.payload).toEqual({ exercises: [item] });
});

it('el límite compartido con el coach permite 12,8 pero evita 12,04 kg por mano', () => {
  const last = session('press', 12);
  last.entries[0].sets = Array.from({ length: 4 }, () => ({ weight: 12, reps: 12, done: true }));
  last.plan = [{ exId: 'press', sets: 4, repMin: 8, repMax: 12 }];
  const snap = snapshot({ sessions: [last] });
  snap.settings.plates = [...PLATES_DEFAULT];
  snap.settings.bars = BARS_DEFAULT;
  snap.settings.plateModes.press = 'db2';
  const input = { items: [12.04, 12.8, 14.5].map((weight) => ({ exId: 'press', weight })) };
  expect(validateCoachPayloadWeights(input, snap).payload).toEqual({
    items: [{ exId: 'press' }, { exId: 'press', weight: 12.8 }, { exId: 'press' }],
  });
});

it('al retomar el entrenamiento respeta el último tiempo y no permite más lastre', () => {
  const snap = snapshot({
    exercises: [{ ...bodyweight, id: 'plancha', tags: ['isometrico'] }],
    sessions: [session('plancha', 5)],
    todayIso: '2026-12-15',
  });
  const item = { exId: 'plancha', weight: 10, sets: 1, repMin: 30, repMax: 60, targetReps: [60] };
  const result = validateCoachPayloadWeights({ items: [item] }, snap);
  expect(result.payload).toMatchObject({
    items: [
      {
        targetReps: [8],
        repMin: 8,
        recommendation: { sets: [{ weight: 5, reps: 8 }] },
      },
    ],
  });
  expect(result.warnings).toHaveLength(1);
});

it('completa el objetivo de peso corporal si Gemini omite las series y respeta una propuesta más suave', () => {
  const last = session('dominadas', 0);
  last.entries[0].sets = [12, 10, 10, 8].map(reps => ({ done: true, weight: null, reps, rpe: 7 }));
  const item = { exId: 'dominadas', weight: 0, sets: 4, repMin: 8, repMax: 12 };
  last.plan = [item];
  const check = (targetReps?: number[]) => validateCoachPayloadWeights(
    { exercises: [{ ...item, targetReps }] }, snapshot({ sessions: [last] }),
  ).payload;
  expect(check()).toMatchObject({ exercises: [{ targetReps: [12, 10, 10, 9] }] });
  expect(check([12, 12, 12, 12])).toMatchObject({ exercises: [{ targetReps: [12, 10, 10, 9] }] });
  expect(check([9, 9, 9, 8])).toMatchObject({ exercises: [{ targetReps: [9, 9, 9, 8] }] });
  last.entries[0].sets[3].rpe = 9;
  expect(check([12, 12, 12, 12])).toMatchObject({ exercises: [{ targetReps: [12, 10, 10, 8] }] });
});

it('limita la subida de duración a cinco segundos en una serie de la plancha', () => {
  const ex = { ...bodyweight, id: 'plancha', tags: ['isometrico'] };
  const last = session(ex.id, 0);
  last.entries[0].sets = [45, 35, 30].map(reps => ({ done: true, weight: null, reps }));
  const item = { exId: ex.id, sets: 3, repMin: 30, repMax: 60, targetReps: [60, 60, 60] };
  const snap = snapshot({ sessions: [last], exercises: [ex] });
  expect(validateCoachPayloadWeights({ items: [item] }, snap).payload)
    .toMatchObject({ items: [{ targetReps: [45, 35, 35] }] });
});
