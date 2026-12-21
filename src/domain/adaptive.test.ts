import { describe, expect, it } from 'vitest';

import { adaptiveLoadOptions, buildAdaptiveDecision } from './adaptive';
import { BARS_DEFAULT, PLATES_DEFAULT } from './defaults';
import type { Exercise, Session, SessionEntry, SetLog } from './types';
import { fromKg } from './units';

const prescription = { exId: 'press', sets: 4, repMin: 8, repMax: 12 };
const set = (weight: number | null, reps: number, rpe?: number): SetLog => ({
  weight, reps, done: true, ts: '2026-09-01T10:00:00.000Z', rpe: rpe ?? null,
});
function session(date: string, reps: number[], weight = 20, rpe?: number, target = prescription): Session {
  const entry: SessionEntry = {
    exId: 'press',
    sets: reps.map((count) => set(weight, count, rpe)),
  };
  return {
    id: date, date, startedAt: `${date}T10:00:00.000Z`, unit: 'kg', entries: [entry],
    plan: [{ exId: target.exId, sets: target.sets, repMin: target.repMin, repMax: target.repMax }],
  };
}

function recommended(attempt: Session, weight: number, reps: number, fromWeight?: number): Session {
  const entry = attempt.entries[0];
  entry.adaptation = {
    recommended: {
      sets: Array.from({ length: 4 }, () => ({ weight, reps })),
      ...(fromWeight !== undefined ? { fromWeight, jump: true } : { jump: false }),
    },
  };
  return attempt;
}

const options = (sessions: Session[], extra: Record<string, unknown> = {}) => ({
  sessions,
  exId: 'press',
  prescription,
  unit: 'kg' as const,
  ...extra,
});

function exercise(name: string, equip: string, bw = false): Exercise {
  return {
    id: 'press', name, equip, group: 'pecho', type: 'compuesto', sets: 4,
    repMin: 8, repMax: 12, rest: 120, allowed: true, custom: false, bw,
    tags: [], tips: '',
  };
}

describe('progresión adaptativa', () => {
  it('resuelve override, barra EZ, mancuerna, máquina y ausencia de inventario igual que la calculadora', () => {
    const settings = {
      plates: [{ w: 1.25, unit: 'kg' as const, discs: 4, on: true }],
      bars: { olimpica: 20, ez: 8, mancuerna: 5 },
      plateModes: {},
    };
    expect(adaptiveLoadOptions(exercise('Press banca con barra EZ', 'barra_ez'), settings, { barra_ez: true }))
      .toEqual({ mode: 'bar', handleKg: 8, barKey: 'ez' });
    expect(adaptiveLoadOptions(exercise('Máquina', '', false), {
      ...settings, plateModes: { press: 'db2' },
    })).toEqual({ mode: 'db2', handleKg: 5 });
    expect(adaptiveLoadOptions(exercise('Dominadas', '', true), settings)).toEqual({ mode: 'none' });
    expect(adaptiveLoadOptions(exercise('Press banca con barra', 'barra_olimpica'), {
      ...settings, plates: [],
    })).toEqual({});
  });

  it('sube tras completar todas las series al máximo y usa un salto montable', () => {
    const out = buildAdaptiveDecision(options([session('2026-09-01', [12, 12, 12, 12])], {
      mode: 'bar', bars: { olimpica: 20, ez: 8, mancuerna: 5 },
      plates: [{ w: 1.25, unit: 'kg', discs: 4, on: true }],
    }));
    expect(out.weight).toBe(22.5);
    expect(out.recommendation.sets).toHaveLength(4);
    expect(out.basis).toContain('salto montable');
  });

  it('convierte el salto montable de kg a lb en la carga mostrada', () => {
    const last = session('2026-09-01', [12, 12, 12, 12], 20);
    last.unit = 'lb';
    for (const set of last.entries[0].sets) set.weight = fromKg(20, 'lb');
    const out = buildAdaptiveDecision(options([last], {
      unit: 'lb', increment: 5,
      mode: 'bar', handleKg: 20,
      plates: [{ w: 1.25, unit: 'kg', discs: 4, on: true }],
    }));
    expect(out.weight).toBeCloseTo(fromKg(22.5, 'lb'), 2);
  });

  it('mantiene la carga y suma una repetición a la última serie peorable', () => {
    const out = buildAdaptiveDecision(options([session('2026-09-01', [10, 9, 8, 8]) ]));
    expect(out.weight).toBe(20);
    expect(out.targetReps).toEqual([10, 9, 8, 9]);
    expect(out.targetSetIndex).toBe(3);
  });

  it('conserva el índice real y no evalúa como fallo una sesión parcial', () => {
    const partial = session('2026-09-01', [9, 8]);
    partial.entries[0].sets[0].setIndex = 1;
    partial.entries[0].sets[1].setIndex = 3;
    const out = buildAdaptiveDecision(options([partial]));
    expect(out.weight).toBe(20);
    expect(out.targetReps).toEqual([10, 9, 10, 9]);
    expect(out.targetSetIndex).toBe(3);
  });

  it('baja un escalón montable tras dos fallos con esfuerzo alto a la misma carga', () => {
    const out = buildAdaptiveDecision(options([
      session('2026-09-02', [7, 7, 7, 7], 22.5, 9),
      session('2026-09-01', [7, 7, 7, 7], 22.5, 9),
    ], {
      mode: 'bar', bars: { olimpica: 20, ez: 8, mancuerna: 5 },
      plates: [{ w: 1.25, unit: 'kg', discs: 4, on: true }],
    }));
    expect(out.weight).toBe(20);
    expect(out.basis).toContain('Baja a 20 kg');
  });

  it('permite 25 → 27,5 tras el tope y vuelve a 25 después de dos fallos; menor RPE frena la bajada', () => {
    const plates = [
      { w: 1.25, unit: 'kg' as const, discs: 12, on: true },
      { w: 2.5, unit: 'kg' as const, discs: 12, on: true },
    ];
    const bars = { olimpica: 20, ez: 8, mancuerna: 5 };
    const subir = buildAdaptiveDecision(options([session('2026-09-01', [12, 12, 12, 12], 25)], { mode: 'bar', bars, plates }));
    expect(subir.weight).toBe(27.5);
    const fallos = [
      session('2026-09-03', [7, 7, 7, 7], 27.5, 9),
      session('2026-09-02', [7, 7, 7, 7], 27.5, 9),
      session('2026-09-01', [12, 12, 12, 12], 25),
    ];
    const bajar = buildAdaptiveDecision(options(fallos, { mode: 'bar', bars, plates }));
    expect(bajar.weight).toBe(25);
    const easier = buildAdaptiveDecision(options([
      session('2026-09-03', [7, 7, 7, 7], 27.5, 7),
      session('2026-09-02', [7, 7, 7, 7], 27.5, 9),
    ], { mode: 'bar', bars, plates }));
    expect(easier.weight).toBe(27.5);
  });

  it('recuerda dos fallos del salto 25→27,5 y consolida 25; reintenta con RPE menor o dos topes en origen', () => {
    const failedLatest = recommended(session('2026-09-04', [7, 7, 7, 7], 27.5, 9), 27.5, 10, 25);
    const failedPrior = recommended(session('2026-09-03', [7, 7, 7, 7], 27.5, 9), 27.5, 10, 25);
    const source = recommended(session('2026-09-02', [12, 12, 12, 12], 25, 9), 25, 10);
    const consolidate = buildAdaptiveDecision(options([failedLatest, failedPrior, source]));
    expect(consolidate.weight).toBe(25);
    expect(consolidate.basis).toContain('Consolida 25 kg');
    expect(consolidate.recommendation.jump).toBeUndefined();

    const oneTop = recommended(session('2026-09-05', [12, 12, 12, 12], 25), 25, 12);
    const stillConsolidating = buildAdaptiveDecision(options([oneTop, failedLatest, failedPrior, source]));
    expect(stillConsolidating.weight).toBe(25);
    expect(stillConsolidating.basis).toContain('2 sesiones al tope');

    const twoTop = recommended(session('2026-09-06', [12, 12, 12, 12], 25), 25, 12);
    const retry = buildAdaptiveDecision(options([twoTop, oneTop, failedLatest, failedPrior, source]));
    expect(retry.weight).toBe(27.5);

    const improved = recommended(session('2026-09-05', [12, 12, 12, 12], 25, 7), 25, 12);
    const retryWithLowerRpe = buildAdaptiveDecision(options([improved, failedLatest, failedPrior, source]));
    expect(retryWithLowerRpe.weight).toBe(27.5);
  });

  it('un 4x10 exitoso en 27,5 cierra el ciclo de fallos previos y no vuelve a 25', () => {
    const failedLatest = recommended(session('2026-09-04', [7, 7, 7, 7], 27.5, 9), 27.5, 10, 25);
    const failedPrior = recommended(session('2026-09-03', [7, 7, 7, 7], 27.5, 9), 27.5, 10, 25);
    const success = recommended(session('2026-09-05', [10, 10, 10, 10], 27.5, 7), 27.5, 10, 25);
    const out = buildAdaptiveDecision(options([success, failedLatest, failedPrior]));
    expect(out.weight).toBe(27.5);
    expect(out.basis).not.toContain('Consolida');
  });

  it('no inventa esfuerzo cuando falta RPE ni combina fallos de cargas distintas', () => {
    const noRpe = buildAdaptiveDecision(options([
      session('2026-09-02', [7, 7, 7, 7]), session('2026-09-01', [7, 7, 7, 7]),
    ]));
    expect(noRpe.weight).toBe(20);
    const changedWeight = buildAdaptiveDecision(options([
      session('2026-09-02', [7, 7, 7, 7], 20, 9), session('2026-09-01', [7, 7, 7, 7], 22.5, 9),
    ]));
    expect(changedWeight.weight).toBe(20);
    expect(changedWeight.basis).not.toContain('Baja a');
  });

  it('el feedback de tiempo evita contar un intento parcial; dificultad explícita sí cuenta', () => {
    const timed = session('2026-09-02', [7, 7], 22.5, 9);
    timed.entries[0].adaptation = { recommended: { sets: [] }, feedback: 'time' };
    const noFailure = buildAdaptiveDecision(options([
      timed, session('2026-09-01', [7, 7, 7, 7], 22.5, 9),
    ]));
    expect(noFailure.weight).toBe(22.5);
    expect(noFailure.basis).toContain('falta de tiempo');

    const difficult1 = session('2026-09-02', [7, 7, 7, 7], 22.5);
    difficult1.entries[0].adaptation = { recommended: { sets: [] }, feedback: 'difficulty' };
    const difficult2 = session('2026-09-01', [7, 7, 7, 7], 22.5);
    difficult2.entries[0].adaptation = { recommended: { sets: [] }, feedback: 'difficulty' };
    const lower = buildAdaptiveDecision(options([difficult1, difficult2]));
    expect(lower.weight).toBe(20);
    expect(lower.basis).toContain('reportaste dificultad');
    expect(lower.basis).not.toContain('RPE');
  });

  it('no pide más reps ni más peso cuando faltaron series por dificultad', () => {
    const latest = recommended(session('2026-09-02', [7, 7], 22.5), 22.5, 10);
    latest.entries[0].sets[1].setIndex = 2;
    latest.entries[0].adaptation!.feedback = 'difficulty';
    const prior = recommended(session('2026-09-01', [7, 7], 22.5), 22.5, 10);
    prior.entries[0].adaptation!.feedback = 'difficulty';
    const out = buildAdaptiveDecision(options([latest, prior]));
    expect(out.weight).toBe(22.5);
    expect(out.targetReps).toEqual([7, 10, 7, 10]);
    expect(out.targetSetIndex).toBeUndefined();
    expect(out.basis).toContain('reportaste dificultad');
  });

  it('no sube el peso tras un tope con dificultad explícita, aunque falte el RPE', () => {
    const latest = recommended(session('2026-09-01', [12, 12, 12, 12], 20), 20, 12);
    latest.entries[0].adaptation!.feedback = 'difficulty';
    expect(buildAdaptiveDecision(options([latest])).weight).toBe(20);
  });

  it('usa histórico sin snapshot como referencia legacy sin contarlo como fallo', () => {
    const out = buildAdaptiveDecision(options([
      session('2026-09-02', [12, 12, 12, 12], 40, undefined, { ...prescription, repMax: 15 }),
    ]));
    expect(out.weight).toBe(42.5);
    expect(out.basis).not.toMatch(/snapshot|adaptativo/);
  });
});

describe('progresión con registros reales', () => {
  it('prefiere la última sesión del día y no usa una demostración para subir', () => {
    const a = session('2026-09-01', [12, 12, 12, 12], 30);
    const b = session('2026-09-01', [9, 9, 9, 9], 22);
    b.startedAt = '2026-09-01T17:00:00Z';
    const demo = { ...session('2026-09-03', [12, 12, 12, 12], 60), demo: true };
    expect(buildAdaptiveDecision(options([a, b, demo])).weight).toBe(22);
  });

  it('no aumenta las repeticiones al registrar esfuerzo alto o dificultad', () => {
    const attempt = session('2026-09-02', [10, 9, 8, 7], 25, 9);
    expect(buildAdaptiveDecision(options([attempt])).targetReps).toEqual([10, 9, 8, 7]);
    expect(buildAdaptiveDecision(options([attempt])).targetSetIndex).toBeUndefined();
  });

  it('con un registro libre respeta el tope y el siguiente peso por mano montable', () => {
    const free = session('2026-09-02', [10, 10, 10, 10], 10);
    delete free.plan;
    const opts = options([free], {
      mode: 'db2', handleKg: 0,
      plates: [{ w: 2.5, unit: 'kg', discs: 8, on: true }, { w: 1, unit: 'kg', discs: 4, on: true }],
    });
    expect(buildAdaptiveDecision(opts).weight).toBe(10);
    free.entries[0].sets.forEach(set => { set.reps = 12; });
    expect(buildAdaptiveDecision(opts).weight).toBe(12);
  });

  it('toma la referencia más reciente aunque haya cambiado la receta', () => {
    const earlier = session('2026-09-01', [12, 12, 12, 12], 30);
    const recent = session('2026-09-02', [9, 9, 8, 7], 20, 9, { ...prescription, repMax: 10 });
    expect(buildAdaptiveDecision(options([earlier, recent])).weight).toBe(20);
  });

  it('suma hasta 5 segundos a una sola serie y respeta el lastre y el tope', () => {
    const extra = { timed: true, prescription: { sets: 3, repMin: 30, repMax: 60 } };
    const hold = session('2026-09-02', [42, 38, 38], 0);
    expect(buildAdaptiveDecision(options([hold], extra)).targetReps).toEqual([42, 38, 43]);
    const weighted = session('2026-09-02', [60, 60, 58], 5);
    const out = buildAdaptiveDecision(options([weighted], extra));
    expect(out.targetReps).toEqual([60, 60, 60]);
    expect(out.basis).not.toMatch(/reps/);
    expect(out.weight).toBe(5);
    weighted.entries[0].sets[2].reps = 60;
    expect(buildAdaptiveDecision(options([weighted], extra)).weight).toBe(5);
  });

  it('no aumenta el tiempo con esfuerzo alto o si quedaron series pendientes', () => {
    const extra = { timed: true, prescription: { sets: 3, repMin: 30, repMax: 120 } };
    const hold = session('2026-09-02', [70, 65, 60], 0, 9);
    expect(buildAdaptiveDecision(options([hold], extra)).targetReps).toEqual([70, 65, 60]);
    const missing = session('2026-09-02', [60, 50], 0);
    expect(buildAdaptiveDecision(options([missing], extra)).targetReps).toEqual([60, 50, 30]);
  });
});

it('en entrenamiento libre suma una repetición solo a la serie más débil', () => {
  const free = session('2026-09-01', [12, 11, 10, 9]);
  delete free.plan;
  const out = buildAdaptiveDecision(options([free]));
  expect(out.weight).toBe(20);
  expect(out.targetReps).toEqual([12, 11, 10, 10]);
});

describe('progresión con material y pausas', () => {
  it('salta las centésimas del inventario mixto y prefiere 12,8 kg por mano', () => {
    const last = session('2026-12-01', [12, 12, 12, 12], 12);
    const opts = options([last], { mode: 'db2', bars: BARS_DEFAULT, plates: PLATES_DEFAULT });
    expect(buildAdaptiveDecision(opts).weight).toBe(12.8);
    delete last.plan;
    expect(buildAdaptiveDecision(opts).weight).toBe(12.8);
  });

  it('prefiere el reparto próximo con menos discos y no duplica una carga de 5 kg', () => {
    const last = session('2026-12-01', [12, 12, 12, 12], 5);
    const opts = options([last], {
      mode: 'db2',
      handleKg: 0,
      plates: [{ w: 2.5, discs: 8, unit: 'kg', on: true }],
    });
    expect(buildAdaptiveDecision(opts).weight).toBe(5);
    const plates = [2.5, 0.25, 2.78].map((w) => ({ w, unit: 'kg' as const, discs: 4, on: true }));
    expect(buildAdaptiveDecision({ ...opts, plates }).weight).toBe(5.56);
  });

  it('respeta la posición de las cargas variables, incluso con series omitidas o en libras', () => {
    const last = session('2026-12-01', [10, 9, 8, 12]);
    last.entries[0].sets = [set(20, 10), set(22, 9), set(25, 8), set(27, 12)];
    const d = buildAdaptiveDecision(options([last]));
    expect(d.targetReps).toEqual([10, 9, 9, 12]);
    expect(d.recommendation.sets.map((s) => s.weight)).toEqual([20, 22, 25, 27]);
    expect(d.weight).toBe(20);
    delete last.plan;
    last.entries[0].sets = [
      { ...set(25, 8), setIndex: 2 },
      { ...set(20, 10), setIndex: 0 },
    ];
    const free = buildAdaptiveDecision(options([last], { unit: 'lb' }));
    expect(free.recommendation.sets.map((s) => s.weight)).toEqual([44.09, null, 55.12, null]);
    expect(free.targetSetIndex).toBeUndefined();
  });

  it('frena tras 14 días aunque se haya entrenado otro ejercicio entre tanto', () => {
    const old = session('2026-12-01', [12, 12, 12, 12]);
    const recent = session('2026-12-14', [8, 8, 8, 8]);
    recent.entries[0].exId = 'otro';
    const decide = (todayIso: string) =>
      buildAdaptiveDecision(options([recent, old], { todayIso }));
    expect(decide('2026-12-14').weight).toBe(22.5);
    expect(decide('2026-12-15').weight).toBe(20);
    delete old.plan;
    expect(decide('2026-12-15').weight).toBe(20);
    old.entries[0].sets[3].reps = 9;
    expect(decide('2026-12-15').targetReps).toEqual([12, 12, 12, 9]);
    const timed = buildAdaptiveDecision(options([old], { todayIso: '2026-12-15', timed: true }));
    expect(timed.targetReps).toEqual([12, 12, 12, 9]);
    expect(timed.basis).not.toMatch(/snapshot|adaptativo|reps/);
  });
});

describe('ejercicios de peso corporal sin lastre', () => {
  const decide = (history: Session[], extra = {}) =>
    buildAdaptiveDecision(options(history, { bodyweight: true, ...extra }));

  it('suma una repetición a la última serie más débil y distingue una máquina sin peso anotado', () => {
    const last = session('2026-09-01', [12, 10, 10, 8], 0, 7);
    last.entries[0].sets.forEach((s) => { s.weight = null; });
    expect(buildAdaptiveDecision(options([last])).targetSetIndex).toBeUndefined();
    for (const plan of [last.plan, undefined]) {
      const result = decide([{ ...last, plan }]);
      expect(result.targetReps).toEqual([12, 10, 10, 9]);
      expect(result.recommendation.sets.every(s => s.weight === null)).toBe(true);
    }
    last.entries[0].sets[0].weight = 0;
    expect(decide([last]).targetSetIndex).toBe(3);
  });

  it('evita aumentos al volver, con esfuerzo alto, dificultad, falta de tiempo o series omitidas', () => {
    const last = session('2026-09-01', [12, 10, 10, 8], 0);
    expect(decide([last], { todayIso: '2026-09-15' }).targetSetIndex).toBeUndefined();
    expect(decide([{ ...last, partial: true }]).targetSetIndex).toBeUndefined();
    for (const feedback of ['difficulty', 'time'] as const) {
      last.entries[0].adaptation = { recommended: { sets: [] }, feedback };
      expect(decide([last]).targetSetIndex).toBeUndefined();
    }
    delete last.entries[0].adaptation;
    last.entries[0].sets[1].rpe = 9;
    expect(decide([last]).targetSetIndex).toBeUndefined();
    last.entries[0].sets.splice(1, 1);
    expect(decide([last]).targetSetIndex).toBeUndefined();
  });

  it('respeta el peso corporal indicado tras una sesión con lastre', () => {
    const last = session('2026-09-01', [12, 10, 10, 8], 5);
    const result = decide([last], { prescription: { ...prescription, weight: 0 } });
    expect(result.weightAvailable).toBe(false);
    expect(result.targetReps).toEqual([8, 8, 8, 8]);
  });

  it('solo plantea lastre como opción tras dos sesiones al tope y con margen registrado', () => {
    const history = [1, 4].map(d => session('2026-09-0' + d, [12, 12, 12, 12], 0, 7));
    const out = decide(history);
    expect(out.basis).toContain('puedes probar un lastre ligero');
    expect(out.weightAvailable).toBe(false);
    history[0].entries[0].sets[0].rpe = null;
    expect(decide(history).basis).not.toContain('puedes probar');
  });
});
