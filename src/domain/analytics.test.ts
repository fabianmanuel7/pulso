/**
 * Analítica: lo que  solo se veía dentro del auto-test del navegador
 * ( → `selfTest()`) o dándole a "Progreso", ahora con datos
 * construidos a mano y sin depender de la fecha real del sistema.
 *
 * Los datos de prueba son sesiones de 1 hora (10:00 → 11:00) para que la duración
 * no dependa del reloj.
 */
import { describe, expect, it } from 'vitest';

import {
  bestStreak,
  byDow,
  daysSince,
  durationOf,
  e1rm,
  exerciseSeries,
  exerciseSummary,
  groupSets,
  groupVolume,
  lastEntry,
  lastTrained,
  prs,
  recentExercises,
  sessionDate,
  sessionsSince,
  setKg,
  setVolumeKg,
  setsOf,
  streak,
  suggestWeight,
  totals,
  volumeOf,
  weeklySeries,
} from './analytics';
import type { Exercise, Session, SessionEntry, SetLog, Unit } from './types';

/* ---------- datos de prueba ---------- */

const HOY = '2026-09-24'; // jueves
const LUNES = '2026-09-21'; // lunes de esa semana

const serie = (weight: number | null, reps: number, done = true): SetLog => ({
  weight,
  reps,
  done,
  ts: '2026-09-24T10:00:00.000Z',
  rpe: null,
});

const entrada = (
  exId: string,
  sets: SetLog[],
  extra: Partial<SessionEntry> = {},
): SessionEntry => ({ exId, sets, ...extra });

let counter = 0;

function sesion(
  date: string,
  entries: SessionEntry[],
  opts: { unit?: Unit; startedAt?: string; endedAt?: string | null } = {},
): Session {
  counter++;
  const startedAt = opts.startedAt ?? `${date}T10:00:00.000Z`;
  const endedAt = opts.endedAt === null ? undefined : (opts.endedAt ?? `${date}T11:00:00.000Z`);
  return {
    id: `s${counter}`,
    date,
    startedAt,
    ...(endedAt === undefined ? {} : { endedAt }),
    unit: opts.unit ?? 'kg',
    entries,
  };
}

const press = (sets: SetLog[]): SessionEntry =>
  entrada('ex-press', sets, { name: 'Press de banca', group: 'pecho' });

const sentadilla = (sets: SetLog[]): SessionEntry =>
  entrada('ex-sentadilla', sets, { name: 'Sentadilla', group: 'piernas' });

const BIBLIOTECA: Exercise[] = [
  {
    id: 'ex-press',
    name: 'Press de banca',
    group: 'pecho',
    equip: '',
    type: 'compuesto',
    sets: 4,
    repMin: 8,
    repMax: 12,
    rest: 180,
    allowed: true,
    custom: false,
    bw: false,
    tags: [],
    tips: '',
  },
  {
    id: 'ex-sentadilla',
    name: 'Sentadilla',
    group: 'piernas',
    equip: '',
    type: 'compuesto',
    sets: 4,
    repMin: 6,
    repMax: 10,
    rest: 240,
    allowed: true,
    custom: false,
    bw: false,
    tags: [],
    tips: '',
  },
];

/* ---------- primitivas ---------- */

describe('conversión de series', () => {
  it('un set sin peso vale 0, no NaN', () => {
    expect(setKg({ weight: null, reps: 5, done: true })).toBe(0);
    expect(setKg(undefined)).toBe(0);
    expect(setKg({ weight: 20, reps: 5, done: true })).toBe(20);
  });

  it('convierte lb a kg con la unidad de la sesión', () => {
    expect(setKg({ weight: 45, reps: 10, done: true }, 'lb')).toBeCloseTo(20.4117, 3);
  });

  it('el volumen solo cuenta series marcadas', () => {
    expect(setVolumeKg({ weight: 20, reps: 5, done: true })).toBe(100);
    expect(setVolumeKg({ weight: 20, reps: 5, done: false })).toBe(0);
    expect(setVolumeKg({ weight: null, reps: 5, done: true })).toBe(0);
  });

  it('un peso NaN no contamina el volumen', () => {
    expect(setVolumeKg({ weight: Number.NaN, reps: 10, done: true })).toBe(0);
  });

  it('la fecha de la sesión sale del campo `date` o del arranque (en local)', () => {
    expect(sessionDate(sesion(HOY, []))).toBe(HOY);
    const local = new Date(2026, 8, 20, 8, 0, 0);
    expect(sessionDate({ ...sesion(HOY, []), date: '', startedAt: local.toISOString() })).toBe(
      '2026-09-20',
    );
  });

  it('una fecha de arranque inválida no inventa un día', () => {
    expect(sessionDate({ ...sesion(HOY, []), date: '', startedAt: 'no-es-fecha' })).toBe('');
    expect(sessionDate({ ...sesion(HOY, []), date: '', startedAt: '' })).toBe('');
  });
});

describe('1RM estimado (Epley)', () => {
  it('100 kg × 5 = 116,67 kg', () => {
    expect(e1rm(100, 5)).toBeCloseTo(116.6667, 3);
  });

  it('una sola repetición devuelve el peso levantado', () => {
    expect(e1rm(100, 1)).toBe(100);
  });

  it('sin peso o sin reps es 0 (nunca NaN)', () => {
    expect(e1rm(0, 5)).toBe(0);
    expect(e1rm(100, 0)).toBe(0);
    expect(e1rm(100, -3)).toBe(0);
    expect(e1rm('', '')).toBe(0);
  });

  it('peso NaN o reps Infinity no rompen el 1RM', () => {
    expect(e1rm(Number.NaN, 10)).toBe(0);
    const out = e1rm(100, Number.POSITIVE_INFINITY);
    expect(Number.isFinite(out)).toBe(true);
    expect(out).toBe(0);
  });
});

describe('por sesión', () => {
  const s = sesion(HOY, [
    press([serie(20, 5), serie(20, 5), serie(20, 5, false)]),
    sentadilla([serie(40, 5)]),
  ]);

  it('suma el volumen de todas las series marcadas, en kg', () => {
    expect(volumeOf(s)).toBe(100 + 100 + 200);
  });

  it('cuenta las series hechas', () => {
    expect(setsOf(s)).toBe(3);
  });

  it('una sesión en libras se suma en kg', () => {
    const enLibras = sesion(HOY, [press([serie(45, 10)])], { unit: 'lb' });
    expect(volumeOf(enLibras)).toBeCloseTo(204.117, 2);
  });

  it('la duración sale de arranque y final', () => {
    expect(durationOf(s)).toBe(3_600_000);
  });

  it('una sesión sin cerrar dura hasta `now` (inyectado)', () => {
    const abierta = sesion(HOY, [], { startedAt: `${HOY}T10:00:00.000Z`, endedAt: null });
    expect(durationOf(abierta, Date.parse(`${HOY}T10:30:00.000Z`))).toBe(1_800_000);
  });

  it('sin arranque no hay duración', () => {
    expect(durationOf({ ...s, startedAt: '' })).toBe(0);
  });

  it('con fechas inválidas devuelve 0, nunca NaN', () => {
    expect(durationOf({ ...s, startedAt: 'no-es-fecha' })).toBe(0);
    expect(durationOf({ ...s, endedAt: 'no-es-fecha' })).toBe(0);
    expect(durationOf({ ...s, endedAt: undefined }, Number.NaN)).toBe(0);
  });
});

describe('ventanas y rachas', () => {
  it('trae las sesiones de los últimos N días, incluido hoy', () => {
    const todas = [
      sesion(HOY, []),
      sesion('2026-09-20', []),
      sesion('2026-09-18', []),
      sesion('2026-08-01', []),
    ];
    const semana = sessionsSince(todas, 7, HOY);
    expect(semana.map(sessionDate)).toEqual([HOY, '2026-09-20', '2026-09-18']);
  });

  it('la racha cuenta días seguidos hasta hoy', () => {
    const encadenadas = [sesion(HOY, []), sesion('2026-09-23', []), sesion('2026-09-22', [])];
    expect(streak(encadenadas, HOY)).toBe(3);
  });

  it('si hoy aún no has entrenado, la racha sigue viva desde ayer', () => {
    const ayerYAntes = [sesion('2026-09-23', []), sesion('2026-09-22', [])];
    expect(streak(ayerYAntes, HOY)).toBe(2);
  });

  it('un día sin entrenar la corta', () => {
    const hueco = [sesion(HOY, []), sesion('2026-09-22', [])];
    expect(streak(hueco, HOY)).toBe(1);
  });

  it('sin sesiones la racha es 0', () => {
    expect(streak([], HOY)).toBe(0);
  });

  it('la mejor racha es la más larga del historial, no la actual', () => {
    const historial = [
      sesion('2026-09-10', []),
      sesion('2026-09-11', []),
      sesion('2026-09-12', []),
      sesion('2026-09-20', []),
      sesion(HOY, []),
    ];
    expect(bestStreak(historial)).toBe(3);
    expect(streak(historial, HOY)).toBe(1);
    expect(bestStreak([])).toBe(0);
  });

  it('cuenta las sesiones por día de la semana (0 = lunes)', () => {
    const out = byDow([sesion(LUNES, []), sesion(HOY, []), sesion(HOY, [])]);
    expect(out[0]).toBe(1); // lunes
    expect(out[3]).toBe(2); // jueves
    expect(out).toHaveLength(7);
  });
});

describe('series semanales', () => {
  const semanas = weeklySeries(
    [
      sesion(HOY, [press([serie(20, 5)])]),
      sesion('2026-09-15', [press([serie(30, 5)])]),
      sesion('2026-09-16', [press([serie(30, 5)])]),
    ],
    8,
    HOY,
  );

  it('devuelve 8 semanas de la más antigua a la actual', () => {
    expect(semanas).toHaveLength(8);
    expect(semanas[0]?.iso).toBe('2026-08-03');
    expect(semanas[7]?.iso).toBe(LUNES);
    expect(semanas[7]?.to).toBe('2026-09-27');
  });

  it('agrupa volumen, sesiones, series y minutos', () => {
    expect(semanas[7]).toMatchObject({ sessions: 1, sets: 1, volume: 100, minutes: 60 });
    expect(semanas[6]).toMatchObject({ sessions: 2, sets: 2, volume: 300, minutes: 120 });
    expect(semanas[0]).toMatchObject({ sessions: 0, sets: 0, volume: 0, minutes: 0 });
  });

  it('cada semana trae su etiqueta y su rango de fechas', () => {
    expect(semanas[7]?.label).toContain('21');
    expect(semanas[7]?.from).toBe(LUNES);
  });
});

describe('récords', () => {
  it('se queda con el mejor 1RM estimado por ejercicio', () => {
    const out = prs([
      sesion('2026-09-10', [press([serie(50, 5), serie(20, 5, false)])]),
      sesion(HOY, [press([serie(60, 3)])]),
    ]);
    expect(out['ex-press']).toMatchObject({ weight: 60, reps: 3, date: HOY });
    expect(out['ex-press']?.e1rm).toBeCloseTo(66, 5);
  });

  it('ignora las series sin marcar y las que no tienen reps', () => {
    const out = prs([sesion(HOY, [press([serie(120, 1, false), serie(100, 0)])])]);
    expect(out).toEqual({});
  });

  it('sin sesiones no hay récords', () => {
    expect(prs([])).toEqual({});
  });
});

describe('histórico de un ejercicio', () => {
  const historial = [
    sesion(HOY, [press([serie(60, 3)]), sentadilla([serie(100, 5)])]),
    sesion('2026-09-10', [press([serie(50, 5)])]),
    sesion('2026-09-05', [sentadilla([serie(90, 5)])]),
  ];

  it('va de la sesión más antigua a la más reciente y solo con ese ejercicio', () => {
    const puntos = exerciseSeries(historial, 'ex-press');
    expect(puntos.map((p) => p.iso)).toEqual(['2026-09-10', HOY]);
    expect(puntos[1]).toMatchObject({ top: 60, reps: 3, sets: 1, volume: 180 });
    expect(puntos[1]?.e1rm).toBeCloseTo(66, 5);
  });

  it('los últimos datos del ejercicio son los de su última sesión', () => {
    const last = lastEntry(historial, 'ex-press');
    expect(sessionDate(last!.session)).toBe(HOY);
    expect(last!.entry.exId).toBe('ex-press');
    expect(lastEntry(historial, 'no-existe')).toBeNull();
  });
});

describe('resumen por ejercicio (métricas de la fila de Ajustes)', () => {
  it('resume última fecha, series hechas y mejor 1RM en una sola pasada', () => {
    const out = exerciseSummary([
      sesion('2026-09-20', [press([serie(60, 5), serie(60, 5, false)])]),
      sesion(HOY, [press([serie(70, 5)]), sentadilla([serie(100, 3)])]),
    ]);
    expect(out.get('ex-press')).toEqual({ lastIso: HOY, n: 2, e1rm: e1rm(70, 5) });
    expect(out.get('ex-sentadilla')).toEqual({ lastIso: HOY, n: 1, e1rm: e1rm(100, 3) });
  });

  it('la última fecha es la del ÚLTIMO día con series hechas, no el último que aparece', () => {
    const out = exerciseSummary([
      sesion(HOY, [press([serie(60, 5, false)])]),
      sesion('2026-09-20', [press([serie(60, 5)])]),
    ]);
    expect(out.get('ex-press')?.lastIso).toBe('2026-09-20');
    expect(out.get('ex-press')?.n).toBe(1);
  });

  it('un ejercicio sin series hechas entra a cero (la fila queda sin métricas)', () => {
    const out = exerciseSummary([sesion('2026-09-22', [press([serie(60, 5, false)])])]);
    expect(out.get('ex-press')).toEqual({ lastIso: null, n: 0, e1rm: 0 });
  });

  it('uno que nunca apareció no entra en el mapa y sin sesiones sale vacío', () => {
    expect(exerciseSummary([]).size).toBe(0);
    const out = exerciseSummary([sesion(HOY, [press([serie(60, 5)])])]);
    expect(out.has('ex-sentadilla')).toBe(false);
  });

  it('los pesos se leen en la unidad de SU sesión (lb → kg)', () => {
    const out = exerciseSummary([sesion(HOY, [press([serie(220.462, 5)])], { unit: 'lb' })]);
    expect(out.get('ex-press')?.e1rm).toBeCloseTo(e1rm(100, 5), 2);
  });
});

describe('sugerencia de peso', () => {
  const conHistorial = [sesion('2026-09-20', [press([serie(100, 5)])])];
  const ejercicio = BIBLIOTECA[0];

  it('sin historial devuelve 0 (la app lo pinta vacío) y las reps del ejercicio', () => {
    const s = suggestWeight([], 'ex-press', { exercise: ejercicio, unit: 'kg' });
    expect(s).toMatchObject({ weight: 0, kg: 0, basis: 'sin historial', reps: 8 });
  });

  it('sin series marcadas no inventa un peso', () => {
    const sinSeries = [sesion(HOY, [press([serie(100, 5, false)])])];
    expect(suggestWeight(sinSeries, 'ex-press').basis).toBe('sin series registradas');
  });

  it('con las mismas repeticiones propone un incremento más', () => {
    /* 100×5 con 5 reps objetivo da justo 100: la progresión es subir 2,5 kg */
    const s = suggestWeight(conHistorial, 'ex-press', { targetReps: 5, unit: 'kg' });
    expect(s.weight).toBe(102.5);
    expect(s.prev).toBe(100);
    expect(s.prevReps).toBe(5);
    expect(s.basis).toContain('Sube a 102,5 kg');
  });

  it('no salta más de un incremento aunque Epley dé mucho más', () => {
    const s = suggestWeight(conHistorial, 'ex-press', { targetReps: 3, unit: 'kg' });
    expect(s.weight).toBe(102.5);
  });

  it('si pides más repeticiones, el peso baja de verdad', () => {
    const s = suggestWeight(conHistorial, 'ex-press', { targetReps: 8, unit: 'kg' });
    expect(s.weight).toBe(100);
    expect(s.basis).toContain('0 de 1 series previstas');
  });

  it('usa las reps del rango del ejercicio cuando no se pide ninguna', () => {
    expect(suggestWeight(conHistorial, 'ex-press', { exercise: ejercicio }).reps).toBe(12);
  });

  it('en libras el incremento por defecto es 5', () => {
    const s = suggestWeight(conHistorial, 'ex-press', {
      targetReps: 5,
      unit: 'lb',
      exercise: ejercicio,
    });
    expect(s.prev).toBeCloseTo(220.46, 2);
    expect(s.weight).toBeCloseTo(225.46, 2);
    expect(s.kg).toBeCloseTo(102.27, 1);
  });

  it('el incremento se puede forzar', () => {
    const s = suggestWeight(conHistorial, 'ex-press', { targetReps: 5, increment: 5 });
    expect(s.weight).toBe(105);
  });

  it('sin peso previo (peso corporal) NO suma el incremento: sugiere 0', () => {
    const corporal = [sesion('2026-09-20', [press([serie(0, 12)])])];
    const s = suggestWeight(corporal, 'ex-press', { targetReps: 12, unit: 'kg' });
    expect(s.weight).toBe(0);
    expect(s.kg).toBe(0);
    expect(s.prev).toBe(0);
    expect(s.prevReps).toBe(12);
    expect(s.basis).toContain('no se puede inferir un peso');
    expect(s.basis).not.toContain('Repite 0 kg');
  });

  it('considera todas las series: una 10,7,6,5 no autoriza subir para 10x4', () => {
    const history = [
      sesion('2026-09-20', [press([serie(25, 10), serie(25, 7), serie(25, 6), serie(25, 5)])]),
    ];
    const s = suggestWeight(history, 'ex-press', { targetReps: 10, targetSets: 4, unit: 'kg' });
    expect(s.weight).toBe(25);
    expect(s.basis).toContain('Repite 25 kg');
    expect(s.basis).toContain('1 de 4 series previstas');
  });

  it('sube un incremento si todas las series alcanzan el objetivo con RPE razonable', () => {
    const history = [
      sesion('2026-09-20', [
        press([
          { ...serie(25, 10), rpe: 7 },
          { ...serie(25, 11), rpe: 8 },
          { ...serie(25, 10), rpe: 8 },
          { ...serie(25, 10), rpe: 8 },
        ]),
      ]),
    ];
    const s = suggestWeight(history, 'ex-press', { targetReps: 10, targetSets: 4, unit: 'kg' });
    expect(s.weight).toBe(27.5);
    expect(s.basis).toContain('4 de 4 series previstas');
    expect(s.basis).toContain('RPE medio 7,8');
  });

  it('frena si una serie tuvo RPE 9 aunque las otras fueran fáciles', () => {
    const history = [
      sesion('2026-09-20', [
        press([
          { ...serie(25, 10), rpe: 5 },
          { ...serie(25, 10), rpe: 5 },
          { ...serie(25, 10), rpe: 9 },
          { ...serie(25, 10), rpe: 5 },
        ]),
      ]),
    ];
    const s = suggestWeight(history, 'ex-press', { targetReps: 10, targetSets: 4, unit: 'kg' });
    expect(s.weight).toBe(25);
    expect(s.basis).toContain('RPE 9 en una serie');
  });

  it('con pesos variables conserva un peso realmente levantado y explica la variación', () => {
    const history = [sesion('2026-09-20', [press([serie(20, 10), serie(30, 10)])])];
    const s = suggestWeight(history, 'ex-press', { targetReps: 10, targetSets: 2, unit: 'kg' });
    expect(s.weight).toBe(30);
    expect(s.basis).toContain('peso variable');
    expect(s.basis).toContain('última carga registrada: 30 kg');
  });
});

describe('agrupación por grupo muscular', () => {
  const historial = [
    sesion(HOY, [
      press([serie(20, 5), serie(20, 5, false)]),
      entrada('ex-antiguo', [serie(10, 10)], { group: 'biceps' }),
      entrada('ex-fantasma', [serie(5, 10)]),
    ]),
  ];

  it('usa el grupo de la biblioteca y cae al de la entrada y a "otros"', () => {
    expect(groupVolume(historial, BIBLIOTECA)).toEqual({ pecho: 100, biceps: 100, otros: 50 });
    expect(groupSets(historial, BIBLIOTECA)).toEqual({ pecho: 1, biceps: 1, otros: 1 });
  });

  it('el último día de cada grupo y los días que han pasado', () => {
    const out = lastTrained(
      [...historial, sesion('2026-09-20', [press([serie(30, 5)])])],
      BIBLIOTECA,
    );
    expect(out['pecho']).toBe(HOY);
    expect(daysSince(out['pecho'], HOY)).toBe(0);
    expect(daysSince(out['biceps'], HOY)).toBe(0);
    expect(daysSince(null)).toBeNull();
  });
});

describe('totales', () => {
  const historial = [
    sesion(HOY, [press([serie(20, 5), serie(20, 5)])]),
    sesion('2026-09-23', [sentadilla([serie(40, 5)])]),
  ];

  it('resume sesiones, volumen, series, tiempo y rachas', () => {
    const t = totals(historial, HOY);
    expect(t.sessions).toBe(2);
    expect(t.volume).toBe(400);
    expect(t.sets).toBe(3);
    expect(t.time).toBe(7_200_000);
    expect(t.avgDuration).toBe(3_600_000);
    expect(t.streak).toBe(2);
    expect(t.bestStreak).toBe(2);
    expect(t.firstDate).toBe('2026-09-23');
  });

  it('sin sesiones no divide por cero', () => {
    expect(totals([])).toMatchObject({ sessions: 0, volume: 0, avgDuration: 0, firstDate: null });
  });
});

describe('ejercicios recientes', () => {
  const historial = [
    sesion(HOY, [press([serie(20, 5)]), sentadilla([serie(40, 5)])]),
    sesion('2026-09-20', [press([serie(20, 5)]), entrada('ex-fantasma', [serie(1, 1)])]),
  ];

  it('devuelve del más reciente al más antiguo, sin repetir y sin inventar ejercicios', () => {
    const out = recentExercises(historial, BIBLIOTECA, 10);
    expect(out.map((o) => o.ex.id)).toEqual(['ex-press', 'ex-sentadilla']);
    expect(out[0]?.date).toBe(HOY);
    expect(out[1]?.date).toBe(HOY);
  });

  it('respeta el límite', () => {
    expect(recentExercises(historial, BIBLIOTECA, 1)).toHaveLength(1);
  });

  it('en empate de fecha desempata por id (orden estable)', () => {
    const zeta = { ...sesion(HOY, [sentadilla([serie(40, 5)])]), id: 'z' };
    const alfa = { ...sesion(HOY, [press([serie(20, 5)])]), id: 'a' };
    expect(recentExercises([zeta, alfa], BIBLIOTECA, 10).map((o) => o.ex.id)).toEqual([
      'ex-press',
      'ex-sentadilla',
    ]);
  });
});

describe('métricas retrospectivas con fechas importadas', () => {
  const yesterday = sesion('2026-09-23', [
    press([{ ...serie(null, 0), rpe: 6 }]),
    entrada('trote', [serie(null, 30)], { group: 'cardio' }),
  ]);
  const current = sesion(HOY, [
    press([serie(80, 12, false)]),
    entrada('solo-planificado', [], { group: 'hombros' }),
    entrada('movilidad', [serie(null, 0)], { group: 'movilidad' }),
  ]);
  const future = sesion('2026-09-25', [press([serie(90, 12)])]);
  const oldBoundary = sesion('2026-09-18', [press([serie(30, 5)])]);
  const oldOutside = sesion('2026-09-17', [press([serie(30, 5)])]);
  const all = [future, current, yesterday, oldBoundary, oldOutside];

  it('dentro de la ventana incluye hoy y ambos límites y no incluye mañana', () => {
    expect(sessionsSince(all, 7, HOY)).toEqual([current, yesterday, oldBoundary]);
    expect(sessionsSince(all, 1, HOY)).toEqual([current]);
  });

  it('no reduce la semana del calendario, solo recorta los datos futuros de sus métricas', () => {
    expect(weeklySeries(all, 1, HOY)[0]).toMatchObject({
      from: LUNES, to: '2026-09-27', sessions: 2, sets: 3, minutes: 120, volume: 0,
    });
    expect(all[0]).toBe(future);
  });

  it('exige una serie marcada para la última actividad, sin inventar reps ni cargas mínimas', () => {
    expect(lastTrained(all, BIBLIOTECA, HOY)).toEqual({
      pecho: yesterday.date, cardio: yesterday.date, movilidad: HOY,
    });
    expect(recentExercises(all, BIBLIOTECA, 10, HOY)).toEqual([
      { ex: BIBLIOTECA[0], date: yesterday.date },
    ]);
  });
});

describe('días inválidos en copias importadas', () => {
  it('no cambia el rango semanal, pero ignora entradas cuyo día no existe', () => {
    const valid = sesion('2026-11-30', [press([serie(20, 8)])]);
    const dayZero = sesion('2026-12-00', [press([serie(900, 8)])]);
    const notADate = sesion('fecha-invalida', [press([serie(600, 8)])]);
    const future = sesion('2026-12-05', [press([serie(900, 8)])]);
    const list = [dayZero, notADate, future, valid];
    const raw = JSON.stringify(list);
    expect(sessionsSince(list, 7, '2026-12-04')).toEqual([valid]);
    expect(weeklySeries(list, 1, '2026-12-04')[0]).toMatchObject({
      from: '2026-11-30', to: '2026-12-06', sessions: 1, sets: 1, volume: 160,
    });
    expect(lastTrained(list, BIBLIOTECA, '2026-12-04')).toEqual({ pecho: '2026-11-30' });
    expect(recentExercises(list, BIBLIOTECA, 10, '2026-12-04')).toEqual([
      { ex: BIBLIOTECA[0], date: '2026-11-30' },
    ]);
    expect(sessionDate(dayZero)).toBe('2026-12-00');
    expect(JSON.stringify(list)).toBe(raw);
  });

  it('si falta el día explícito, conserva la inferencia local desde la hora del historial', () => {
    const legacy = sesion('', [press([serie(20, 8)])], {
      startedAt: '2026-11-30T23:30:00', endedAt: '2026-12-01T00:30:00',
    });
    expect(sessionDate(legacy)).toBe('2026-11-30');
    expect(sessionsSince([legacy], 7, '2026-12-04')).toEqual([legacy]);
    expect(weeklySeries([legacy], 1, '2026-12-04')[0]).toMatchObject({ sessions: 1, minutes: 60 });
    expect(legacy.date).toBe('');
  });

  it('conserva el 29 de febrero bisiesto pero no usa un 30 ficticio para dar actividad reciente', () => {
    const leap = sesion('2024-02-29', [press([serie(30, 8)])]);
    const overflow = sesion('2024-02-30', [press([serie(30, 8)])]);
    const sessions = [overflow, leap];
    expect(sessionsSince(sessions, 7, '2024-03-01')).toEqual([leap]);
    expect(weeklySeries(sessions, 1, '2024-03-01')[0]).toMatchObject({ sessions: 1, volume: 240 });
    expect(lastTrained(sessions, BIBLIOTECA, '2024-03-01')).toEqual({ pecho: '2024-02-29' });
  });
});
