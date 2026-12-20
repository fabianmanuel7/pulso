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
import type { ActiveSession, Exercise, Session, SessionEntry, SetLog, Unit } from '@/domain/types';

import {
  historyExerciseIds,
  newestSessions,exerciseMatches,
  filterHistory,
  historyDate,
  historyIndex,
  compareExerciseSessions,
  comparisonRows,
  currentWeekSummary,
  exerciseProgressSummary,
  lastStimulusRows,
  latestRecords,
  muscleWeekMap,
  newPrs,
  prRows,
  prsBefore,
  sessionSummary,
  topExercises,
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

describe('buscador de sesiones', () => {
  const first = {
    ...sesion('2026-09-24', [entrada('curl', [serie(10, 8)], { personalNote: 'privado' })]),
    name: 'Tren superior',
    notes: 'confidencial',
  };
  const old = sesion('2026-04-09', [entrada('old', [], { name: 'Remo sur', group: 'espalda' })]);
  const index = historyIndex([first, old], BIBLIO);

  it('combina nombre, ejercicio, músculo y fecha sin exigir tildes ni orden', () => {
    expect(filterHistory(index, 'BICEPS   superior curl')).toEqual([first]);
    expect(filterHistory(index, '24 septiembre')).toEqual([first]);
    expect(filterHistory(index, '09/04/2026')).toEqual([old]);
    expect(filterHistory(index, '2026-09-24')).toEqual([first]);
  });

  it('distingue el día del mes aunque los dos sean menores de 13', () => {
    const swapped = sesion('2026-09-04');
    const dates = historyIndex([old, swapped], BIBLIO);
    expect(filterHistory(dates, '4/9/2026')).toEqual([swapped]);
    expect(filterHistory(dates, '09.04.2026')).toEqual([old]);
    expect(filterHistory(dates, '2026-09-04')).toEqual([swapped]);
    expect(filterHistory(dates, '31/02/2026')).toEqual([]);
  });

  it('recupera datos guardados aun si se retiró el ejercicio y conserva el orden', () => {
    expect(filterHistory(index, 'sur espalda')).toEqual([old]);
    expect(filterHistory(index, '2026')).toEqual([first, old]);
    expect(filterHistory(index, '')).toEqual([first, old]);
  });

  it('no convierte las notas privadas en términos de búsqueda', () => {
    expect(filterHistory(index, 'privado')).toEqual([]);
    expect(filterHistory(index, 'confidencial')).toEqual([]);
  });

  it('no reemplaza fechas incompletas con hoy ni desplaza días imposibles', () => {
    expect(historyDate('')).toBe('');
    expect(historyDate('2026-02-29')).toBe('');
    expect(historyDate('2028-02-29')).toBe('2028-02-29');
    expect(historyDate('2026-04')).toBe('');
  });
});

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
      partial: false,
    });
  });

  it('convierte a kg el volumen de una sesión en lb', () => {
    const s = sesion('2026-09-20', [entrada('press', [serie(100, 5)])], { unit: 'lb' });
    const out = sessionSummary(s, BIBLIO);
    expect(out.volume).toBeCloseTo(100 * 5 * 0.45359237, 6);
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
});

describe('muscleWeekMap', () => {
  it('suma solo series reales de la semana e incluye las marcadas de la sesión activa', () => {
    const library = [ejercicio('press', 'pecho', 'Press'), ejercicio('row', 'espalda', 'Remo')];
    const old = sesion('2026-09-14', [entrada('press', [serie(20, 8)])]);
    const logged = sesion('2026-09-22', [entrada('press', [serie(20, 8), serie(20, 5, false)])]);
    const active = {
      dayIso: '2026-09-23',
      entries: [
        { exId: 'press', name: 'Press', sets: [{ done: true, reps: 7, weight: 20, ts: null, rpe: null }, { done: false, reps: 6, weight: 20, ts: null, rpe: null }] },
        { exId: 'row', name: 'Remo', sets: [{ done: true, reps: 10, weight: 10, ts: null, rpe: null }] },
      ],
    } as ActiveSession;
    expect(muscleWeekMap([old, logged], library, '2026-09-21', '2026-09-27', active)).toMatchObject([
      { key: 'pecho', sets: 2, reps: 15, exercises: [{ id: 'press', name: 'Press', sets: 2 }] },
      { key: 'espalda', sets: 1, reps: 10 },
    ]);
  });

  it('excluye las demos antiguas y las semanas ajenas', () => {
    const library = [ejercicio('press', 'pecho')];
    const demo = sesion('2026-09-22', [entrada('press', [serie(20, 8)])], { demo: true });
    const other = sesion('2026-09-14', [entrada('press', [serie(20, 8)])]);
    expect(muscleWeekMap([demo, other], library, '2026-09-21', '2026-09-27')).toEqual([]);
    expect(muscleWeekMap([], library, '2026-09-21', '2026-09-27')).toEqual([]);
  });

  it('cuenta series guardadas antiguas que no tenían la marca done', () => {
    const legacySet = { weight: 20, reps: 8 } as SetLog;
    const logged = sesion('2026-09-22', [entrada('press', [legacySet])]);
    expect(muscleWeekMap([logged], [ejercicio('press', 'pecho')], '2026-09-21', '2026-09-27'))
      .toMatchObject([{ key: 'pecho', sets: 1, reps: 8 }]);
  });
});

it('ordena el historial por fecha registrada y después por hora sin modificar el original', () => {
  const a = sesion('2026-02-01', [], { endedAt: '2026-02-03T12:00:00Z' });
  const b = sesion('2026-02-02');
  const c = sesion('2026-02-02', [], { endedAt: '2026-02-02T13:00:00Z' });
  const list = [a, b, c];
  expect(newestSessions(list)).toEqual([c, b, a]);
  expect(list).toEqual([a, b, c]);
});

it('muestra solo el ejercicio buscado, incluso si hay otros curls', () => {
  const hit = entrada('martillo', [serie(11, 10)]);
  const session = sesion('2026-01-01', [
    hit,
    entrada('otro', [serie(9, 8)], { name: 'Curl de bíceps' }),
  ]);
  const library = new Map([['martillo', ejercicio('martillo', 'biceps', 'Curl Martillo')]]);
  expect(exerciseMatches(session, library, 'martillo curl')).toEqual([hit]);
  expect(exerciseMatches(session, library, '2026')).toEqual([]);
});

it('compara segundos y conserva el lastre de la serie más larga sin atribuir un récord 1RM', () => {
  const old = sesion('2026-12-06', [entrada('plancha', [serie(12, 30), serie(0, 30)])]);
  const last = sesion('2026-12-13', [entrada('plancha', [serie(12, 35), serie(0, 44)])]);
  const sessions = [old, last];
  expect(exerciseProgressSummary(sessions, 'plancha')?.best).toMatchObject({
    reps: 44,
    weight: 0,
    e1rm: 0,
  });
  expect(compareExerciseSessions(sessions, 'plancha', true)?.repsDelta).toEqual([5, 14]);
  expect(newPrs(last, {})).toEqual([]);
  expect(prsBefore(sessions, '2027-01-01')).toEqual({});
});

describe('comparación parcial', () => {
  it('alinea posiciones completadas y no deduce un total si faltan series o cambió la carga', () => {
    const before = sesion('2026-09-19', [entrada('press', [serie(100, 8), serie(80, 8), serie(60, 5)])], { unit: 'lb' });
    const now = sesion('2026-09-20', [entrada('press', [serie(45.36, 9), { ...serie(30, 7), setIndex: 2 }])]);
    const pair = compareExerciseSessions([before, now], 'press')!;
    expect(pair.repsDelta).toBeNull();
    expect(comparisonRows(pair, false).map(row => row.delta)).toEqual([1, undefined, undefined]);
  });

  it('no atribuye cambios a posiciones duplicadas o desconocidas', () => {
    const before = sesion('2026-09-19', [entrada('press', [serie(20, 8), { ...serie(20, 10), setIndex: 0 }, serie(null, 8)])]);
    const now = sesion('2026-09-20', [entrada('press', [serie(20, 10), serie(20, 8), serie(null, 9)])]);
    const pair = compareExerciseSessions([before, now], 'press')!;
    expect(comparisonRows(pair, false).every(row => row.delta === undefined)).toBe(true);
  });

  it('separa el lastre del peso corporal en comparaciones y en la evolución', () => {
    const before = sesion('2026-09-19', [entrada('fondos', [serie(0, 15), serie(10, 5)])]);
    const now = sesion('2026-09-20', [entrada('fondos', [serie(22.05, 8)])], { unit: 'lb' });
    const pair = compareExerciseSessions([before, now], 'fondos', true)!;
    expect(comparisonRows(pair, true).every(row => row.delta === undefined)).toBe(true);
    const summary = exerciseProgressSummary([now, before], 'fondos', false, true);
    expect(summary?.repsTrend.map(p => p.reps)).toEqual([5, 8]);
    expect(summary?.trend).toEqual([]);
    expect(summary?.best.e1rm).toBe(0);
  });

  it('no atribuye al lastre tiempos logrados sin él', () => {
    const before = sesion('2026-09-19', [entrada('plancha', [serie(0, 90), serie(10, 35)])]);
    const now = sesion('2026-09-20', [entrada('plancha', [serie(10, 40)])]);
    const summary = exerciseProgressSummary([now, before], 'plancha', true, true);
    expect(summary?.repsTrend.map(p => p.reps)).toEqual([35, 40]);
    expect(summary?.best.reps).toBe(40);
  });
});
