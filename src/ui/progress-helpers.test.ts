/**
 * `ui/progress-helpers.ts`: lo que hay que comprobar de la pestaña Progreso sin
 * abrir un navegador.
 *
 * Las reglas que se fijan aquí son las que antes solo se podían comprobar
 * entrenando:
 *
 * - el resumen de cada fila del historial (volumen en kg aunque la sesión esté
 *   en lb, series hechas, duración y grupos sin repetir);
 * - «récord nuevo» = mejor 1RM que en cualquier sesión con fecha ANTERIOR, con
 *   margen 0,01: un empate no es récord;
 * - los tonos de «último estímulo» (≤3 ok, ≤7 warn, más frío danger, sin datos
 *   muted) y que cardio/movilidad no salen;
 * - la tabla de PRs ordenada por 1RM estimado desc;
 * - los chips de progresión por número de sesiones, con tope y desempate.
 */
import { describe, expect, it } from 'vitest';

import { e1rm } from '@/domain/analytics';
import { groupKeysInUse } from '@/domain/data';
import type { Exercise, Session, SessionEntry, SetLog, Unit } from '@/domain/types';

import {
  historyExerciseIds,
  compareExerciseSessions,
  currentWeekSummary,
  exerciseProgressSummary,
  lastStimulusRows,
  latestRecords,
  newPrs,
  prRows,
  prsBefore,
  sessionSummary,
  topExercises,
  trendWindow,
} from './progress-helpers';

/* ---------- datos de prueba ---------- */

const HOY = '2026-09-24';

const serie = (weight: number | null, reps: number, done = true): SetLog => ({
  weight,
  reps,
  done,
  rpe: null,
});

const entrada = (
  exId: string,
  sets: SetLog[],
  extra: Partial<SessionEntry> = {},
): SessionEntry => ({
  exId,
  sets,
  ...extra,
});

function sesion(
  date: string,
  entries: SessionEntry[] = [],
  opts: { unit?: Unit; startedAt?: string; endedAt?: string; demo?: boolean } = {},
): Session {
  const startedAt = opts.startedAt ?? `${date}T10:00:00.000Z`;
  const session: Session = {
    id: `s-${date}`,
    date,
    startedAt,
    endedAt: opts.endedAt ?? `${date}T11:00:00.000Z`,
    unit: opts.unit ?? 'kg',
    entries,
  };
  if (opts.demo) session.demo = true;
  return session;
}

function ejercicio(id: string, group: string, name = id): Exercise {
  return {
    id,
    name,
    group,
    equip: '',
    type: 'compuesto',
    sets: 3,
    repMin: 8,
    repMax: 12,
    rest: 90,
    allowed: true,
    custom: false,
    bw: false,
    tags: [],
    tips: '',
  };
}

const BIBLIO: Exercise[] = [
  ejercicio('press', 'pecho', 'Press banca'),
  ejercicio('remo', 'espalda', 'Remo con barra'),
  ejercicio('sentadilla', 'cuadriceps', 'Sentadilla'),
  ejercicio('curl', 'biceps', 'Curl de bíceps'),
  ejercicio('cycling', 'cardio', 'Bicicleta'),
  ejercicio('estirar', 'movilidad', 'Estiramiento'),
  ejercicio('militar', 'hombros', 'Press militar'),
];

const exIds = (list: readonly Exercise[]): string[] => list.map((e) => e.id);

/* ---------- sessionSummary ---------- */

describe('sessionSummary', () => {
  it('resume fecha, nombre, volumen, series, duración y grupos', () => {
    const s = sesion('2026-09-20', [entrada('press', [serie(60, 5), serie(60, 5, false)])], {
      startedAt: '2026-09-20T10:00:00.000Z',
      endedAt: '2026-09-20T10:45:00.000Z',
    });
    const out = sessionSummary(s, BIBLIO);
    /* la hora depende de la zona del sistema: solo se comprueba la forma */
    expect(out.time).toMatch(/^\d{2}:\d{2}$/);
    expect(out).toMatchObject({
      id: 's-2026-09-20',
      date: '2026-09-20',
      name: 'Entrenamiento',
      volume: 300,
      sets: 1,
      minutes: 45,
      groups: ['Pecho'],
      demo: false,
      partial: false,
    });
  });

  it('convierte a kg el volumen de una sesión en lb y marca el badge demo', () => {
    const s = sesion('2026-09-20', [entrada('press', [serie(100, 5)])], { unit: 'lb', demo: true });
    const out = sessionSummary(s, BIBLIO);
    expect(out.volume).toBeCloseTo(100 * 5 * 0.45359237, 6);
    expect(out.demo).toBe(true);
  });

  it('sin biblioteca usa el grupo de respaldo de la entrada y no repite etiquetas', () => {
    const s = sesion('2026-09-20', [
      entrada('desconocido-a', [serie(20, 10)], { group: 'espalda' }),
      entrada('desconocido-b', [serie(20, 10)], { group: 'espalda' }),
      entrada('desconocido-c', [serie(20, 10)]),
    ]);
    expect(sessionSummary(s, []).groups).toEqual(['Espalda']);
  });
});

/* ---------- prsBefore / newPrs ---------- */

describe('prsBefore', () => {
  it('se queda con el mejor 1RM de las sesiones estrictamente anteriores', () => {
    const previa = sesion('2026-09-18', [
      entrada('press', [serie(60, 5), serie(50, 8), serie(60, 5, false)]),
    ]);
    const mismaFecha = sesion('2026-09-20', [entrada('press', [serie(100, 5)])]);
    const posterior = sesion('2026-09-22', [entrada('press', [serie(90, 5)])]);
    const prior = prsBefore([previa, mismaFecha, posterior], '2026-09-20');
    /* 60×5 = 70 kg de e1RM; 50×8 = 63,33; la serie sin marcar no cuenta */
    expect(prior.press).toBeCloseTo(e1rm(60, 5), 6);
    expect(Object.keys(prior)).toEqual(['press']);
  });

  it('devuelve un mapa vacío si no hay historial anterior', () => {
    expect(prsBefore([], '2026-09-20')).toEqual({});
    expect(
      prsBefore([sesion('2026-09-21', [entrada('press', [serie(60, 5)])])], '2026-09-20'),
    ).toEqual({});
  });
});

describe('newPrs', () => {
  const soloPress = sesion('2026-09-24', [entrada('press', [serie(60, 5), serie(60, 5, false)])]);
  const sesionConPress = sesion('2026-09-24', [
    entrada('press', [serie(60, 5), serie(60, 5, false)]),
    entrada('remo', [serie(40, 8)]),
  ]);

  it('sin marca previa todo cuenta como récord', () => {
    const out = newPrs(sesionConPress, {});
    expect(out.map((r) => r.exId)).toEqual(['press', 'remo']);
    expect(out[0]).toEqual({ exId: 'press', e1rm: e1rm(60, 5), weight: 60, reps: 5 });
  });

  it('con margen 0,01: el empate y las mejoras de miligramos NO son récord', () => {
    const press = e1rm(60, 5);
    expect(newPrs(soloPress, { press })).toEqual([]);
    expect(newPrs(soloPress, { press: press - 0.005 })).toEqual([]);
    expect(newPrs(soloPress, { press: press - 0.1 })).toHaveLength(1);
  });

  it('una serie sin marcar no puede firmar un récord', () => {
    const s = sesion('2026-09-24', [entrada('press', [serie(100, 5, false)])]);
    expect(newPrs(s, {})).toEqual([]);
  });
});

/* ---------- lastStimulusRows ---------- */

describe('lastStimulusRows', () => {
  const hoy = HOY;
  const lista: Session[] = [
    sesion('2026-09-21', [entrada('press', [serie(60, 5)])]), // pecho: 3 d
    sesion('2026-09-18', [entrada('remo', [serie(60, 5)])]), // espalda: 6 d
    sesion('2026-09-17', [entrada('sentadilla', [serie(60, 5)])]), // cuádriceps: 7 d
    sesion('2026-09-10', [entrada('curl', [serie(20, 10)])]), // bíceps: 14 d
    sesion('2026-09-23', [entrada('cycling', [serie(0, 30)]), entrada('estirar', [serie(0, 1)])]),
  ];

  const rows = lastStimulusRows(lista, BIBLIO, hoy);

  it('solo saca los grupos que tienes, y sin cardio ni movilidad (van en minutos)', () => {
    const esperados = [...groupKeysInUse(BIBLIO)].filter(
      (k) => k !== 'cardio' && k !== 'movilidad',
    );
    expect(rows.map((r) => r.key).sort()).toEqual(esperados.sort());
    expect(rows.some((r) => r.key === 'cardio' || r.key === 'movilidad')).toBe(false);
  });

  it('pinta los tonos esperados: ≤3 ok, ≤7 warn, más frío danger y sin datos muted', () => {
    const byKey = new Map(rows.map((r) => [r.key, r]));
    expect(byKey.get('pecho')).toMatchObject({ days: 3, tone: 'ok', iso: '2026-09-21' });
    expect(byKey.get('espalda')).toMatchObject({ days: 6, tone: 'warn' });
    expect(byKey.get('cuadriceps')).toMatchObject({ days: 7, tone: 'warn' });
    expect(byKey.get('biceps')).toMatchObject({ days: 14, tone: 'danger' });
    expect(byKey.get('hombros')).toMatchObject({ days: null, tone: 'muted', iso: null });
  });

  it('ordena por días SIN entrenar (lo más descuidado primero, nulls = 999)', () => {
    const conDatos = rows.filter((r) => r.days !== null).map((r) => r.days);
    expect(conDatos).toEqual([14, 7, 6, 3]);
    const sinDatos = rows.filter((r) => r.days === null).length;
    expect(rows.findIndex((r) => r.days !== null)).toBe(sinDatos);
  });
});

/* ---------- prRows ---------- */

describe('prRows', () => {
  it('ordena por 1RM estimado descendente y usa la mejor serie de cada ejercicio', () => {
    const lista = [
      sesion('2026-09-20', [entrada('press', [serie(60, 5)]), entrada('remo', [serie(50, 5)])]),
      sesion('2026-09-22', [entrada('press', [serie(70, 5)])]),
    ];
    const rows = prRows(lista);
    expect(rows.map((r) => r.exId)).toEqual(['press', 'remo']);
    expect(rows[0]).toMatchObject({ e1rm: e1rm(70, 5), weight: 70, reps: 5, date: '2026-09-22' });
    expect(rows[1]).toMatchObject({ e1rm: e1rm(50, 5), date: '2026-09-20' });
  });

  it('sin sesiones no hay récords', () => {
    expect(prRows([])).toEqual([]);
  });
});

describe('resúmenes de la vista principal', () => {
  it('resume la semana local de lunes a domingo sin arrastrar la anterior', () => {
    const lista = [
      sesion('2026-09-20', [entrada('press', [serie(80, 5)])]),
      sesion('2026-09-21', [entrada('press', [serie(60, 5), serie(65, 5, false)])]),
      sesion('2026-09-24', [entrada('remo', [serie(40, 8), serie(45, 8)])]),
    ];
    expect(currentWeekSummary(lista, '2026-09-24')).toEqual({ sessions: 2, sets: 3, volume: 980 });
  });

  it('ordena los PR vigentes por la fecha en que se alcanzaron y aplica el límite', () => {
    const lista = [
      sesion('2026-09-20', [entrada('press', [serie(60, 5)]), entrada('remo', [serie(50, 5)])]),
      sesion('2026-09-22', [entrada('press', [serie(70, 5)])]),
      sesion('2026-09-24', [entrada('remo', [serie(55, 5)])]),
    ];
    expect(latestRecords(lista, 1).map((record) => record.exId)).toEqual(['remo']);
    expect(latestRecords(lista, 3).map((record) => record.exId)).toEqual(['remo', 'press']);
  });

  it('no presenta las series sin carga como récords de 0 kg', () => {
    const lista = [
      sesion('2026-09-24', [entrada('plank', [serie(null, 30)]), entrada('press', [serie(0, 8)])]),
    ];
    expect(latestRecords(lista)).toEqual([]);
  });

  it('usa la sesión más reciente por hora, junta entradas duplicadas y conserva las reps sin carga', () => {
    const older = sesion('2026-09-24', [entrada('press', [serie(60, 8)])], {
      startedAt: '2026-09-24T09:00:00.000Z',
      endedAt: '2026-09-24T10:00:00.000Z',
    });
    const newest = sesion(
      '2026-09-24',
      [entrada('press', [serie(null, 10)]), entrada('press', [serie(null, 12), serie(30, 0)])],
      { startedAt: '2026-09-24T12:00:00.000Z', endedAt: '2026-09-24T13:00:00.000Z' },
    );
    const summary = exerciseProgressSummary([older, newest], 'press');
    expect(summary).toMatchObject({
      date: '2026-09-24',
      latest: { weight: null, reps: 12 },
      best: { weight: 60, reps: 8, e1rm: e1rm(60, 8) },
    });
    expect(summary?.trend).toHaveLength(2);
  });

  it('conserva evolución de repeticiones para ejercicios sin peso externo', () => {
    const lista = [
      sesion('2026-09-20', [entrada('dominadas', [serie(null, 6), serie(null, 5)])]),
      sesion('2026-09-24', [entrada('dominadas', [serie(0, 8)])]),
    ];
    expect(exerciseProgressSummary(lista, 'dominadas')?.repsTrend).toEqual([
      { date: '2026-09-20', reps: 6 },
      { date: '2026-09-24', reps: 8 },
    ]);
  });
});

/* ---------- topExercises / historyExerciseIds ---------- */

describe('compareExerciseSessions', () => {
  it('compara reps por serie y suma el delta cuando la carga es equivalente entre unidades', () => {
    const older = sesion('2026-09-20', [entrada('press', [serie(45.359, 8), serie(45.359, 7)])]);
    const latest = sesion('2026-09-24', [entrada('press', [serie(100, 9), serie(100, 8)])], { unit: 'lb' });
    expect(compareExerciseSessions([latest, older], 'press')?.repsDelta).toEqual([1, 1]);
  });

  it('separa sesiones si cambian carga o número de series y omite series sin marcar', () => {
    const older = sesion('2026-09-20', [entrada('press', [serie(50, 8), serie(50, 7)])]);
    const latest = sesion('2026-09-24', [entrada('press', [serie(55, 8), serie(55, 7), serie(55, 6, false)])]);
    expect(compareExerciseSessions([older, latest], 'press')).toMatchObject({
      latest: { sets: [{ weight: 55, reps: 8 }, { weight: 55, reps: 7 }] },
      previous: { sets: [{ weight: 50, reps: 8 }, { weight: 50, reps: 7 }] },
      repsDelta: null,
    });
  });

  it('usa la fecha de entrenamiento primero y devuelve vacío cuando no hay series registradas', () => {
    const older = sesion('2026-09-20', [entrada('dominadas', [serie(null, 6)])], { startedAt: '2026-09-20T13:00:00.000Z' });
    const latest = sesion('2026-09-22', [entrada('dominadas', [serie(0, 8)])], { startedAt: '2026-09-22T07:00:00.000Z' });
    expect(compareExerciseSessions([older, latest], 'dominadas')?.latest.date).toBe('2026-09-22');
    expect(compareExerciseSessions([sesion('2026-09-24', [entrada('press', [])])], 'press')).toBeNull();
  });

  it('no compara series de posiciones distintas aunque coincidan cantidad y peso', () => {
    const older = sesion('2026-09-20', [entrada('press', [
      { ...serie(25, 8), setIndex: 0 },
      { ...serie(25, 7), setIndex: 2 },
    ])]);
    const latest = sesion('2026-09-24', [entrada('press', [
      { ...serie(25, 9), setIndex: 1 },
      { ...serie(25, 8), setIndex: 2 },
    ])]);
    expect(compareExerciseSessions([older, latest], 'press')).toMatchObject({
      repsDelta: null,
      previous: { sets: [{ setIndex: 0 }, { setIndex: 2 }] },
      latest: { sets: [{ setIndex: 1 }, { setIndex: 2 }] },
    });
  });

  it('conserva el orden real y cada ocurrencia al comparar el mismo ejercicio por bloques', () => {
    const older = sesion('2026-09-20', [
      entrada('press', [{ ...serie(30, 7), setIndex: 1 }, { ...serie(25, 8), setIndex: 0 }]),
      entrada('press', [{ ...serie(20, 10), setIndex: 0 }]),
    ]);
    const latest = sesion('2026-09-24', [
      entrada('press', [{ ...serie(25, 9), setIndex: 0 }, { ...serie(30, 7), setIndex: 1 }]),
      entrada('press', [{ ...serie(20, 9), setIndex: 0 }]),
    ]);
    expect(compareExerciseSessions([older, latest], 'press')?.repsDelta).toEqual([1, 0, -1]);
  });

  it('solo asume carga corporal sin lastre si es un ejercicio conocido de peso corporal', () => {
    const older = sesion('2026-09-20', [entrada('dominadas', [serie(null, 6)])]);
    const latest = sesion('2026-09-24', [entrada('dominadas', [serie(0, 8)])]);
    expect(compareExerciseSessions([older, latest], 'dominadas')?.repsDelta).toBeNull();
    expect(compareExerciseSessions([older, latest], 'dominadas', true)?.repsDelta).toEqual([2]);
  });
});

describe('topExercises', () => {
  const lista = [
    sesion('2026-09-20', [entrada('press', []), entrada('remo', [])]),
    sesion('2026-09-22', [entrada('press', []), entrada('remo', [])]),
    sesion('2026-09-24', [entrada('press', []), entrada('sentadilla', [])]),
  ];

  it('ordena por número de sesiones y respeta el tope', () => {
    expect(topExercises(lista)).toEqual([
      { id: 'press', n: 3 },
      { id: 'remo', n: 2 },
      { id: 'sentadilla', n: 1 },
    ]);
    expect(topExercises(lista, 2)).toHaveLength(2);
    expect(topExercises(lista, 0)).toEqual([]);
  });

  it('desempata por id para que los chips no bailen entre repintados', () => {
    const empatadas = [
      sesion('2026-09-20', [entrada('zzz', []), entrada('aaa', [])]),
      sesion('2026-09-22', [entrada('zzz', []), entrada('aaa', [])]),
    ];
    expect(topExercises(empatadas)).toEqual([
      { id: 'aaa', n: 2 },
      { id: 'zzz', n: 2 },
    ]);
  });

  it('los ★ desempatan antes que el id, pero la frecuencia sigue mandando', () => {
    const empatadas = [
      sesion('2026-09-20', [entrada('zzz', []), entrada('aaa', [])]),
      sesion('2026-09-22', [entrada('zzz', []), entrada('aaa', [])]),
    ];
    /* mismo número de sesiones: gana el ★, no el id alfabético */
    expect(topExercises(empatadas, 8, [{ ...ejercicio('zzz', 'pecho'), fav: true }])).toEqual([
      { id: 'zzz', n: 2 },
      { id: 'aaa', n: 2 },
    ]);
    /* sin ★ el orden vuelve a ser el de siempre (regresión) */
    expect(topExercises(empatadas, 8, [ejercicio('zzz', 'pecho')])).toEqual([
      { id: 'aaa', n: 2 },
      { id: 'zzz', n: 2 },
    ]);
    /* la frecuencia manda sobre el ★ */
    const asimetrica = [
      sesion('2026-09-20', [entrada('aaa', [])]),
      sesion('2026-09-22', [entrada('aaa', []), entrada('zzz', [])]),
    ];
    expect(topExercises(asimetrica, 8, [{ ...ejercicio('zzz', 'pecho'), fav: true }])).toEqual([
      { id: 'aaa', n: 2 },
      { id: 'zzz', n: 1 },
    ]);
  });

  it('historyExerciseIds deja solo los que aparecen en el historial (picker «Otro»)', () => {
    expect(exIds(BIBLIO).filter((id) => historyExerciseIds(lista).includes(id))).toEqual([
      'press',
      'remo',
      'sentadilla',
    ]);
    expect(historyExerciseIds([])).toEqual([]);
  });
});

describe('referencia histórica comparable', () => {
  const one = (date: string, kg: number | null, reps: number) =>
    sesion(date, [entrada('press', [serie(kg, reps)])]);

  it('no sustituye la sesión anterior; ofrece la comparable más reciente, no el mejor resultado', () => {
    const latest = one('2026-09-24', 45.36, 6);
    const prior = one('2026-09-23', 50, 8);
    const closest = { ...one('2026-09-22', 100, 8), unit: 'lb' as const };
    const oldest = one('2026-09-19', 45.36, 4);
    expect(compareExerciseSessions([oldest, latest, closest, prior], 'press')).toMatchObject({
      latest: { id: latest.id }, previous: { id: prior.id }, repsDelta: null,
      comparable: { previous: { id: closest.id }, repsDelta: [-2] },
    });
  });

  it('no duplica el control cuando la sesión anterior ya sirve (incluido delta cero)', () => {
    const a = one('2026-09-24', 30, 8);
    const b = one('2026-09-23', 30, 8);
    const c = one('2026-09-22', 30, 7);
    expect(compareExerciseSessions([a, b, c], 'press')).toMatchObject({ repsDelta: [0], comparable: null });
  });

  it('omite posiciones incompatibles y cargas desconocidas, incluso si son antiguas', () => {
    const latest = one('2026-09-24', 0, 6);
    const unknown = one('2026-09-23', null, 5);
    const partial = sesion('2026-09-22', [entrada('press', [{ ...serie(0, 6), setIndex: 1 }])]);
    const unchecked = sesion('2026-09-21', [entrada('press', [serie(0, 3, false)])]);
    expect(compareExerciseSessions([partial, unknown, latest, unchecked], 'press')).toMatchObject({
      repsDelta: null, comparable: null,
    });
    expect(compareExerciseSessions([], 'press')).toBeNull();
    expect(compareExerciseSessions([unchecked], 'press')).toBeNull();
    expect(compareExerciseSessions([latest], 'press')).toMatchObject({ previous: null, comparable: null });
  });

  it('no crea una referencia corporal para una serie con lastre', () => {
    const latest = one('2026-09-24', null, 8);
    const weighted = one('2026-09-23', 10, 6);
    const plain = one('2026-09-22', 0, 5);
    expect(compareExerciseSessions([latest, weighted, plain], 'press', true)).toMatchObject({
      repsDelta: null, comparable: { previous: { id: plain.id }, repsDelta: [3] },
    });
  });

  it('tabla y gráfica comparten fecha de entrenamiento aun si el reloj viejo dice otra cosa', () => {
    const latest = { ...one('2026-09-24', 30, 8), startedAt: '', endedAt: '' };
    const earlier = one('2026-09-23', 30, 7);
    const tie = one('2026-09-22', 30, 8);
    const summary = exerciseProgressSummary([latest, earlier, tie], 'press');
    expect(summary).toMatchObject({ date: latest.date, latest: { reps: 8 }, best: { date: tie.date } });
    expect(summary?.trend.map((point) => point.date)).toEqual([tie.date, earlier.date, latest.date]);
    expect(compareExerciseSessions([latest, earlier, tie], 'press')?.latest.date).toBe(summary?.date);
  });
});

describe('periodos del gráfico por ejercicio', () => {
  it('llega a la primera sesión sin repetir ni perder filas en el límite de ocho', () => {
    const rows = Array.from({ length: 17 }, (_, i) => i + 1);
    const newest = trendWindow(rows, 0);
    const middle = trendWindow(rows, 1);
    const oldest = trendWindow(rows, 2);
    expect(newest).toMatchObject({ start: 9, end: 17, maxOffset: 2 });
    expect(middle.rows).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(oldest.rows).toEqual([1]);
    expect([...oldest.rows, ...middle.rows, ...newest.rows]).toEqual(rows);
  });
  it('ajusta el periodo tras un cambio de ejercicio/historial y respeta historiales cortos', () => {
    expect(trendWindow([], 5)).toEqual({ rows: [], start: 0, end: 0, page: 0, maxOffset: 0 });
    expect(trendWindow([1], 4)).toEqual(trendWindow([1], 0));
    expect(trendWindow([1, 2], -2).rows).toEqual([1, 2]);
    expect(trendWindow(Array(8), 0).maxOffset).toBe(0);
  });
});

describe('horas del historial por ejercicio', () => {
  it('distingue dos sesiones del mismo día y no inventa la hora faltante', () => {
    const entries = [entrada('press', [serie(25, 8)])];
    const morning = { ...sesion('2026-09-24', entries), id: 'a', startedAt: '2026-09-24T09:00:00', endedAt: '' };
    const night = { ...sesion('2026-09-24', entries), id: 'b', endedAt: '2026-09-24T20:40:00' };
    const unknown = { ...sesion('2026-09-20', entries), id: 'c', startedAt: '2026-09-20', endedAt: '' };
    expect(compareExerciseSessions([morning, night, unknown], 'press')).toMatchObject({
      latest: { id: 'b', time: Date.parse(night.endedAt) }, previous: { id: 'a', time: Date.parse(morning.startedAt) },
    });
    expect(compareExerciseSessions([unknown], 'press')?.latest.time).toBeNull();
  });
});
