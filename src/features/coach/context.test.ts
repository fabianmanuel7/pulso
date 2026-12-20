/**
 * El bloque de contexto completo: secciones  más las dos nuevas
 * (`APRENDIZAJE DEL COACH` y `MEMORIA DEL COACH`).
 *
 * Todo se monta con fixtures y `todayIso` fijo, así que el texto es estable y
 * se puede comparar con `toContain`.
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '@/domain/defaults';
import { editSetField, removeSet } from '@/domain/session';
import type {
  ActiveSession,
  ActiveSet,
  Exercise,
  RoutineItem,
  Session,
  Settings,
} from '@/domain/types';
import { buildContext } from './context';
import type { BuildContextParams, CoachRoutine } from './types';

const HOY = '2026-09-24';

const ejercicio = (
  id: string,
  name: string,
  group: string,
  extra: Partial<Exercise> = {},
): Exercise => ({
  id,
  name,
  group,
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
  ...extra,
});

const BIBLIOTECA: Exercise[] = [
  ejercicio('ex-press', 'Press de banca', 'pecho'),
  ejercicio('ex-dominadas', 'Dominadas', 'espalda', { equip: 'barra_olimpica' }),
  ejercicio('ex-maquina', 'Curl de bíceps en máquina', 'biceps', { equip: 'maquina' }),
  ejercicio('ex-veto', 'Extensiones de cuádriceps', 'cuadriceps', { allowed: false }),
];

const RUTINA: CoachRoutine = {
  id: 'rt1',
  name: 'Empuje A',
  source: 'manual',
  items: [{ exId: 'ex-press', sets: 4, repMin: 8, repMax: 12, rest: 90, weight: 85 }],
};

const SESION: Session = {
  id: 's1',
  date: '2026-09-22',
  startedAt: '2026-09-22T10:00:00.000Z',
  endedAt: '2026-09-22T11:00:00.000Z',
  unit: 'kg',
  routineId: 'rt1',
  entries: [
    {
      exId: 'ex-press',
      name: 'Press de banca',
      sets: [
        { weight: 75, reps: 6, done: true },
        { weight: 75, reps: 6, done: true },
        { weight: 75, reps: 6, done: true },
        { weight: 75, reps: 6, done: true },
      ],
    },
  ],
};

const activeSet = (done: boolean): ActiveSet => ({
  weight: 60,
  reps: 8,
  done,
  ts: null,
  rpe: null,
});

const ACTIVA: ActiveSession = {
  id: 'a1',
  routineId: 'rt1',
  name: 'Empuje A',
  startedAt: '2026-09-24T10:00:00.000Z',
  unit: 'kg',
  dayIso: HOY,
  source: 'manual',
  notes: '',
  entries: [
    {
      exId: 'ex-press',
      name: 'Press de banca',
      repMin: 8,
      repMax: 12,
      notes: '',
      sets: [activeSet(true), activeSet(true), activeSet(false), activeSet(false)],
    },
  ],
};

function activeWithRecommendation(): ActiveSession {
  const entry = ACTIVA.entries[0];
  const recommended = [
    { weight: 50, reps: 12 },
    { weight: 55, reps: 10 },
    { weight: 60, reps: 8 },
  ];
  return {
    ...ACTIVA,
    entries: [{
      ...entry,
      sets: recommended.map((set, index) => ({ ...activeSet(index > 0), ...set, suggested: true })),
      adaptation: { recommended: { sets: recommended } },
    }],
  };
}

const AJUSTES: Settings = {
  ...DEFAULT_SETTINGS,
  name: 'Ana',
  ai: { ...DEFAULT_SETTINGS.ai, memory: '## Perfil\n- Prefiere entrenar por la mañana' },
};

const params = (over: Partial<BuildContextParams> = {}): BuildContextParams => ({
  settings: AJUSTES,
  sessions: [SESION],
  routines: [RUTINA],
  schedule: {
    '2026-09-21': { status: 'planned', routineId: 'rt1' },
    '2026-09-23': { status: 'rest' },
    '2026-09-24': { status: 'done' },
  },
  equipment: { barra_olimpica: true, mancuernas_ajustables: true, maquina: false },
  exercises: BIBLIOTECA,
  opts: { todayIso: HOY },
  ...over,
});

const context = (over: Partial<BuildContextParams> = {}): string => buildContext(params(over));

describe('secciones del contexto', () => {
  const text = context();

  it('monta las ocho secciones originales', () => {
    for (const section of [
      '=== PERFIL ===',
      '=== EQUIPAMIENTO ===',
      '=== EJERCICIOS PERMITIDOS (usa estos nombres exactos) ===',
      '=== HISTORIAL',
      '=== ESTADO ACTUAL ===',
      '=== RUTINAS GUARDADAS',
      '=== VOLUMEN POR SEMANA (últimas 8) ===',
      '=== PLAN SEMANAL (semana en curso, día a día) ===',
    ]) {
      expect(text).toContain(section);
    }
  });

  it('el contexto de plan semanal puede apuntar a otra semana del calendario', () => {
    const text = context({ opts: { todayIso: HOY, weekFrom: '2026-10-05' } });

    expect(text).toContain('=== PLAN SEMANAL (2026-10-05 → 2026-10-11, día a día) ===');
    expect(text).toContain('5 oct 2026 (lun)');
    expect(text).toContain('11 oct 2026 (dom)');
    expect(text).not.toContain('12 oct 2026 (lun)');
  });

  it('usa las rutinas de la semana solicitada al calcular referencias de carga', () => {
    const requestedRoutine = { ...RUTINA, id: 'rt-cursor', name: 'Empuje de octubre' };
    const text = context({
      active: ACTIVA,
      routines: [RUTINA, requestedRoutine],
      schedule: {
        [HOY]: { status: 'planned', routineId: RUTINA.id },
        '2026-10-11': { status: 'planned', routineId: requestedRoutine.id },
      },
      opts: { todayIso: HOY, weekFrom: '2026-10-05' },
    });

    const decisions = text.split('=== DECISIONES LOCALES PARA LA SEMANA SOLICITADA ===')[1]
      ?.split('=== VOLUMEN POR SEMANA')[0];
    expect(decisions).toContain(requestedRoutine.name);
    expect(decisions).not.toContain(RUTINA.name);
  });

  it('conserva los dos decimales de un salto montable y de su explicación', () => {
    const item = { ...RUTINA.items[0], weight: 20 };
    const text = context({
      exercises: [ejercicio('ex-press', 'Press de banca', 'pecho', { equip: 'barra_olimpica' })],
      routines: [{ ...RUTINA, items: [item] }],
      settings: {
        ...AJUSTES,
        bars: { ...AJUSTES.bars, olimpica: 20 },
        plates: [{ w: 2.02, unit: 'kg', discs: 2, on: true }],
      },
      sessions: [{
        ...SESION,
        plan: [item],
        entries: [{
          ...SESION.entries[0],
          sets: Array.from({ length: 4 }, () => ({ weight: 20, reps: 12, done: true })),
        }],
      }],
    });

    expect(text).toContain('Press de banca: 24,04 kg×10, 24,04 kg×10, 24,04 kg×10, 24,04 kg×10 · Sube a 24,04 kg');
  });

  it('conserva centésimas en el historial y en la siguiente serie anotada', () => {
    const active = activeWithRecommendation();
    active.entries[0].sets[0].weight = 24.04;
    const text = context({
      active,
      sessions: [{
        ...SESION,
        entries: [{
          ...SESION.entries[0],
          sets: [{ weight: 24.04, reps: 8, done: true }],
          adaptation: { recommended: { sets: [{ weight: 24.04, reps: 8 }] } },
        }],
      }],
    });

    expect(text).toContain('próxima serie 1: 24,04 kg anotados');
    expect(text).toContain('Press de banca: 24,04 kg×8');
    expect(text).toContain('recomendación inicial: 24,04 kg×8');
    expect(text).toContain('últ3: 24,04×8');
  });

  it('describe el perfil con la fecha inyectada', () => {
    expect(text).toContain('Fecha de hoy: 2026-09-24 (jueves)');
    expect(text).toContain('Nombre: Ana');
    expect(text).toContain('Objetivo: Hipertrofia');
    expect(text).toContain('8-12 reps');
  });

  it('lista material, discos y máximo cargable', () => {
    expect(text).toContain('Barra cargable');
    expect(text).toContain('Mancuernas ajustables');
    expect(text).toContain('Inventario de discos');
    expect(text).toContain('unidades = discos sueltos');
    expect(text).toContain('con original entre paréntesis');
    expect(text).toContain('3 kg · 8 discos');
    expect(text).toContain('Máximo cargable total');
  });

  it('separa permitidos, prohibidos y no disponibles', () => {
    expect(text).toContain('Pecho (1): Press de banca');
    expect(text).toContain('PROHIBIDOS (no los propongas): Extensiones de cuádriceps');
    expect(text).toContain('NO DISPONIBLES por falta de material: Curl de bíceps en máquina');
  });

  it('el HISTORIAL trae la plantilla entre corchetes', () => {
    expect(text).toContain('Press de banca: 75 kg×6, 75 kg×6, 75 kg×6, 75 kg×6');
    expect(text).toContain('[objetivo plantilla: 4x8-12 · descanso 90s · reps en rango 0/4]');
  });

  it('el ESTADO ACTUAL trae estímulos, récords y totales', () => {
    expect(text).toContain('Días desde el último estímulo');
    expect(text).toContain('Pecho: 2 días | 4 series');
    expect(text).not.toMatch(/recuperación orientativa|estimación de recuperación|mapa de recuperación/i);
    expect(text).toContain('- Pecho: 2 días');
    expect(text).toContain('Récords (1RM estimado): Press de banca');
    expect(text).toContain('Totales: 1 sesiones');
  });

  it('las rutinas se listan con su último uso', () => {
    expect(text).toContain('- Empuje A [manual] · última vez 22 sep 2026');
    expect(text).toContain('Press de banca 4x8-12@90s');
  });

  it('el PLAN SEMANAL pinta hecho, descanso y libre', () => {
    expect(text).toContain('- 21 sep 2026 (lun): Empuje A');
    expect(text).toContain('[DESCANSO]');
    expect(text).toContain('libre [HECHO: 0 kg]');
  });
});

describe('secciones nuevas del coach', () => {
  const text = context();

  it('aprende del histórico y lo cuenta en APRENDIZAJE DEL COACH', () => {
    expect(text).toContain('=== APRENDIZAJE DEL COACH ===');
    expect(text).toContain('Resumen:');
    expect(text).toContain('Desviaciones destacadas');
    expect(text).toContain(
      '- 2026-09-22 · Press de banca: 75 kg × 6 · objetivo 85 kg × 8-12 (por debajo)',
    );
  });

  it('convierte el historial al sistema de unidades del perfil y lo etiqueta', () => {
    const pounds: Session = {
      ...SESION,
      unit: 'lb',
      entries: [
        {
          exId: 'ex-press',
          name: 'Press de banca',
          sets: [{ weight: 100, reps: 8, done: true }],
        },
      ],
    };
    const text = context({ sessions: [pounds] });
    expect(text).toContain('Press de banca: 45,36 kg×8');
    expect(text).not.toContain('Press de banca: 100×8');
  });

  it('mete la memoria del coach tal cual', () => {
    expect(text).toContain('=== MEMORIA DEL COACH ===');
    expect(text).toContain('- Prefiere entrenar por la mañana');
  });

  it('acepta un bloque extra al final', () => {
    expect(context({ opts: { todayIso: HOY, extra: 'DÍA DE HOY: jueves' } })).toContain(
      'DÍA DE HOY: jueves',
    );
  });
});

describe('historial consolidado y cambios de plan', () => {
  const CON_PLAN: Session = {
    ...SESION,
    id: 's2',
    date: '2026-09-23',
    routineId: null,
    plan: [{ exId: 'ex-press' }],
    entries: [
      {
        exId: 'ex-dominadas',
        name: 'Dominadas',
        sets: [{ weight: null, reps: 8, done: true }],
      },
    ],
  };

  it('incluye HISTORIAL CONSOLIDADO con una ficha por ejercicio, tras ESTADO ACTUAL', () => {
    const text = context({ sessions: [SESION, CON_PLAN] });
    expect(text).toContain('=== HISTORIAL CONSOLIDADO');
    expect(text.indexOf('=== ESTADO ACTUAL ===')).toBeLessThan(
      text.indexOf('=== HISTORIAL CONSOLIDADO'),
    );
    expect(text).toContain('Dominadas · 1 sesión · 2026-09-23→2026-09-23');
    expect(text).toContain('Press de banca · 1 sesión · 2026-09-22→2026-09-22');
    expect(text).toContain('mejor e1RM 90 kg');
    expect(text).toContain('últ3: 75×6');
  });

  it('marca en la ficha lo que cambió en plena rutina', () => {
    const text = context({ sessions: [SESION, CON_PLAN] });
    const lineas = text
      .slice(text.indexOf('=== HISTORIAL CONSOLIDADO'))
      .split('\n')
      .filter((linea) => linea.includes('[cambió:'));
    expect(lineas.some((linea) => linea.endsWith('[cambió: +Dominadas]'))).toBe(true);
    expect(lineas.some((linea) => linea.endsWith('[cambió: −Press de banca]'))).toBe(true);
  });

  it('cuenta los cambios en APRENDIZAJE DEL COACH', () => {
    const text = context({ sessions: [SESION, CON_PLAN] });
    expect(text).toContain('Cambios en plena rutina');
    expect(text).toContain('Añadiste un ejercicio no planificado: Dominadas');
    expect(text).toContain('No llegaste a: Press de banca');
  });

  it('sin cambios de plan lo dice en claro', () => {
    expect(context()).toContain(
      'Sin cambios en plena rutina (las sesiones respetaron el plan o no venían de una rutina).',
    );
  });

  it('la sección está siempre, también sin sesiones', () => {
    const text = context({ sessions: [], routines: [], schedule: {} });
    expect(text).toContain('=== HISTORIAL CONSOLIDADO');
    expect(text).toContain('Sin sesiones registradas todavía.');
  });
});

/**
 * `cumple k/n` se mide contra el rango del ITEM de la plantilla; el
 * `GOAL_REPS` del objetivo solo entra de respaldo cuando el item no trae
 * `repMin`/`repMax`. Así la línea del HISTORIAL y los avisos de
 * `APRENDIZAJE DEL COACH` no se contradicen («objetivo 6-10» + «por debajo
 * del mínimo (8)»).
 */
describe('cumple/no cumple contra el rango de la plantilla', () => {
  const rutinaDe = (item: Partial<RoutineItem>): CoachRoutine => ({
    id: 'rt-rango',
    name: 'Empuje 6-10',
    source: 'manual',
    items: [{ exId: 'ex-press', sets: 4, rest: 90, weight: 80, ...item }],
  });

  const sesionCon = (reps: number): Session => ({
    ...SESION,
    id: 's-rango',
    routineId: 'rt-rango',
    entries: [
      { exId: 'ex-press', name: 'Press de banca', sets: [{ weight: 80, reps, done: true }] },
    ],
  });

  const texto = (reps: number, item: Partial<RoutineItem> = { repMin: 6, repMax: 10 }): string =>
    context({ sessions: [sesionCon(reps)], routines: [rutinaDe(item)] });

  it('rutina 6-10 con una serie de 6 → cumple 1/1', () => {
    expect(texto(6)).toContain('[objetivo plantilla: 4x6-10 · descanso 90s · reps en rango 1/1]');
  });

  it('rutina 6-10 con una serie de 5 → cumple 0/1', () => {
    expect(texto(5)).toContain('[objetivo plantilla: 4x6-10 · descanso 90s · reps en rango 0/1]');
  });

  it('sin repMin en el item → fallback al rango del objetivo (8-12 de hipertrofia)', () => {
    expect(texto(8, {})).toContain('[objetivo plantilla: 4x8-12 · descanso 90s · reps en rango 1/1]');
    expect(texto(6, {})).toContain('[objetivo plantilla: 4x8-12 · descanso 90s · reps en rango 0/1]');
  });

  it('6 reps con plantilla 6-10 no aparece como «por debajo del mínimo» en el contexto', () => {
    const text = texto(6);
    expect(text).toContain('[objetivo plantilla: 4x6-10 · descanso 90s · reps en rango 1/1]');
    /* la desviación queda en `matched` y el aviso de mínimo no se dispara */
    expect(text).toContain('Sin desviaciones destacadas frente a las rutinas.');
    expect(text).not.toContain('por debajo del mínimo');
  });
});

describe('estado vacío', () => {
  const text = context({
    sessions: [],
    routines: [],
    schedule: {},
    settings: { ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, memory: '' } },
  });

  it('no inventa datos', () => {
    expect(text).toContain('Sin sesiones registradas todavía.');
    expect(text).toContain('Sin rutinas guardadas todavía.');
    expect(text).toContain('Sin datos todavía para aprender (empieza a registrar sesiones).');
    expect(text).toContain('Sin desviaciones destacadas frente a las rutinas.');
    expect(text).toContain('(sin memoria todavía)');
  });

  it('sigue listando las secciones para que el modelo sepa qué hay', () => {
    expect(text).toContain('=== PERFIL ===');
    expect(text).toContain('=== MEMORIA DEL COACH ===');
    expect(text).not.toContain('[objetivo plantilla');
  });
});

describe('favoritos (★) en el contexto', () => {
  const marcar = (...ids: string[]): Exercise[] =>
    BIBLIOTECA.map((ex) => (ids.includes(ex.id) ? { ...ex, fav: true } : ex));

  it('saca una línea FAVORITOS y marca el ★ dentro de su grupo', () => {
    const text = context({ exercises: marcar('ex-press') });
    expect(text).toContain('FAVORITOS (prefiere estos): Press de banca');
    expect(text).toContain('Pecho (1): ★ Press de banca');
    /* prohibidos y no disponibles siguen sin entrar (no se les quita nada) */
    expect(text).toContain('PROHIBIDOS (no los propongas): Extensiones de cuádriceps');
    expect(text).toContain('NO DISPONIBLES por falta de material: Curl de bíceps en máquina');
  });

  it('lista los ★ en el orden de la biblioteca y solo los disponibles', () => {
    const text = context({ exercises: marcar('ex-press', 'ex-dominadas') });
    expect(text).toContain('FAVORITOS (prefiere estos): Press de banca, Dominadas');
    expect(text).toContain('★ Dominadas');
  });

  it('sin ★ no aparece la sección: el prompt no crece por nada', () => {
    expect(context()).not.toContain('FAVORITOS');
  });

  it('un ★ sin material no se cuela en la lista de preferidos', () => {
    /* `ex-maquina` tiene `maquina` desactivado en el fixture de material */
    const text = context({ exercises: marcar('ex-maquina') });
    expect(text).not.toContain('FAVORITOS');
    expect(text).not.toContain('★ Curl de bíceps en máquina');
  });
});

describe('detalle extra que ve el coach', () => {
  it('muestra peso base, [SS A] y notas de los items de una rutina', () => {
    const rutinaSS: CoachRoutine = {
      id: 'rt-ss',
      name: 'Empuje SS',
      source: 'manual',
      focus: 'Pecho',
      notes: 'Rutina de prueba con superserie',
      items: [
        {
          exId: 'ex-press',
          sets: 3,
          repMin: 8,
          repMax: 10,
          rest: 90,
          weight: 85,
          superset: 'ss-1',
          notes: 'primer ejercicio',
        },
        {
          exId: 'ex-dominadas',
          sets: 3,
          repMin: 6,
          repMax: 8,
          rest: 90,
          weight: null,
          superset: 'ss-1',
          notes: 'sin descanso entre ambos',
        },
      ],
    };
    const text = context({ routines: [rutinaSS], sessions: [] });
    expect(text).toContain('@ 85 kg');
    expect(text).toContain('[SS A]');
    expect(text).toContain('(primer ejercicio)');
    expect(text).toContain('(sin descanso entre ambos)');
    expect(text).toContain('· foco: Pecho');
    expect(text).toContain('· notas de rutina: Rutina de prueba con superserie');
  });

  it('muestra el RPE de la sesión y de sus series en el HISTORIAL', () => {
    const sesionRpe: Session = {
      ...SESION,
      id: 's-rpe',
      rpe: 8,
      entries: [
        {
          exId: 'ex-press',
          name: 'Press de banca',
          sets: [{ weight: 75, reps: 6, done: true, rpe: 7 }],
        },
      ],
    };
    const text = context({ sessions: [sesionRpe] });
    expect(text).toContain('RPE 8');
    expect(text).toContain('Press de banca: 75 kg×6@7');
  });

  it('marca la sesión parcial y muestra la sesión en curso con sus pendientes', () => {
    const parcial: Session = {
      ...SESION,
      id: 's-parcial',
      partial: true,
      rpe: 6,
      notes: 'Me quedé a medias',
    };
    const text = context({ sessions: [parcial], active: ACTIVA });
    expect(text).toContain('[PARCIAL · bloque suelto]');
    expect(text).toContain('RPE 6');
    expect(text).not.toContain('Me quedé a medias');
    expect(text).toContain('=== SESIÓN EN CURSO');
    expect(text).toContain('Empuje A · 2026-09-24');
    expect(text).toContain('Press de banca: 2/4 hechas (2 pendientes)');
    expect(text.indexOf('=== SESIÓN EN CURSO')).toBeLessThan(text.indexOf('=== HISTORIAL'));
  });

  it('muestra la primera serie sin marcar aunque se completen las siguientes', () => {
    const text = context({ active: activeWithRecommendation() });
    expect(text).toContain('2/3 hechas (1 pendiente) · próxima serie 1: 50 kg anotados, 12 reps anotadas');
  });

  it('toma los valores de la serie que queda tras eliminar una anterior', () => {
    const active = removeSet(activeWithRecommendation(), 0, 0);
    const entry = active.entries[0];
    entry.sets[0] = { ...activeSet(false), weight: 55, reps: 10 };
    const text = context({ active });
    expect(text).toContain('1/2 hechas (1 pendiente) · próxima serie 1: 55 kg anotados, 10 reps anotadas');
  });

  it('no muestra una próxima serie si se completaron todas las que quedan', () => {
    const text = context({ active: removeSet(activeWithRecommendation(), 0, 0) });
    expect(text).toContain('2/2 hechas\n');
    expect(text).not.toContain('próxima serie');
  });

  it('informa el peso editado y distingue las reps anotadas de su objetivo', () => {
    const active = editSetField(activeWithRecommendation(), 0, 0, 'weight', 42);
    const entry = active.entries[0];
    entry.sets[0] = { ...entry.sets[0], reps: 11, target: 12 };
    const text = context({ active });
    expect(text).toContain('próxima serie 1: 42 kg anotados, 11 reps anotadas (objetivo: 12 reps)');
  });

  it('resuelve el nombre del catálogo amplio en vez de mandar el slug crudo', () => {
    const exId = 'press-de-banca-con-barra';
    const sesion: Session = {
      ...SESION,
      id: 's-cat',
      entries: [{ exId, sets: [{ weight: 60, reps: 8, done: true }] }],
    };
    const rutina: CoachRoutine = {
      id: 'rt-cat',
      name: 'Del catálogo',
      source: 'manual',
      items: [{ exId, sets: 3, repMin: 8, repMax: 10 }],
    };
    const text = context({ sessions: [sesion], routines: [rutina] });
    const historial = text.slice(
      text.indexOf('=== HISTORIAL'),
      text.indexOf('=== ESTADO ACTUAL ==='),
    );
    const rutinas = text.slice(
      text.indexOf('=== RUTINAS GUARDADAS'),
      text.indexOf('=== VOLUMEN POR SEMANA'),
    );
    expect(historial).toContain('Press de banca con barra: 60 kg×8');
    expect(historial).not.toContain(exId);
    expect(rutinas).toContain('Press de banca con barra');
    expect(rutinas).not.toContain(exId);
  });

  it('solo comparte la nota personal cuando la sesión conserva consentimiento explícito', () => {
    const session: Session = {
      ...SESION,
      id: 's-feedback',
      entries: [
        {
          exId: 'ex-press',
          personalNote: 'dolor privado',
          notes: 'nota antigua privada',
          coachNoteShared: false,
          sets: [{ weight: 75, reps: 6, done: true }],
        },
        {
          exId: 'ex-dominadas',
          personalNote: 'la carga estuvo bien',
          coachNoteShared: true,
          sets: [{ weight: null, reps: 8, done: true }],
        },
      ],
    };
    const text = context({ sessions: [session] });
    expect(text).not.toContain('dolor privado');
    expect(text).not.toContain('nota antigua privada');
    expect(text).toContain('[feedback compartido: la carga estuvo bien]');
  });

  it('distingue preferencias aportadas de patrones y reporta la carga local frente al resultado', () => {
    const memory = [
      '## Preferencias',
      '- Prefiere barra libre',
      '',
      '## Patrones aprendidos',
      '- A menudo deja una serie sin marcar',
      '',
      '## Nota antigua',
      'Texto personalizado que se conserva',
    ].join('\n');
    const session: Session = {
      ...SESION,
      id: 's-adapt',
      entries: [
        {
          exId: 'ex-press',
          adaptation: {
            recommended: { sets: [{ weight: 75, reps: 8 }, { weight: 75, reps: 8 }] },
            feedback: 'difficulty',
          },
          sets: [
            { weight: 75, reps: 8, done: true, setIndex: 1 },
          ],
        },
      ],
    };
    const text = context({ sessions: [session], settings: { ...AJUSTES, ai: { ...AJUSTES.ai, memory } } });
    expect(text).toContain('Aportes de las secciones editables');
    expect(text).toContain('## Preferencias\n- Prefiere barra libre');
    expect(text).toContain('hipótesis que no equivalen a preferencias confirmadas');
    expect(text).toContain('## Patrones aprendidos\n- A menudo deja una serie sin marcar');
    expect(text).toContain('Texto personalizado que se conserva');
    expect(text).toContain('recomendación inicial: 75 kg×8, 75 kg×8 · 1/1 series registradas coinciden · dificultad reportada');
  });
});

/**
 * Señales extra que el coach debe ver para distinguir lo planificado de lo
 * hecho: series incompletas, ejercicios del plan no ejecutados, planes sueltos
 * (`day.plan`) y días pasados con plan que nadie entrenó.
 */
describe('plan frente a realidad en el contexto', () => {
  it('dice (series 1/4) cuando no se completaron las series de la plantilla', () => {
    const incompleta: Session = {
      ...SESION,
      id: 's-inc',
      entries: [
        { exId: 'ex-press', name: 'Press de banca', sets: [{ weight: 75, reps: 10, done: true }] },
      ],
    };
    const text = context({ sessions: [incompleta] });
    expect(text).toContain('[objetivo plantilla: 4x8-12 · descanso 90s · reps en rango 1/1] (series 1/4)');
  });

  it('lista los ejercicios del plan que no se llegaron a hacer', () => {
    const conSalto: Session = {
      ...SESION,
      id: 's-salto',
      routineId: null,
      plan: [{ exId: 'ex-press' }, { exId: 'ex-dominadas' }],
      entries: [
        { exId: 'ex-press', name: 'Press de banca', sets: [{ weight: 75, reps: 10, done: true }] },
      ],
    };
    const text = context({ sessions: [conSalto] });
    expect(text).toContain('[dejó sin hacer: Dominadas]');
  });

  it('muestra los ejercicios de un plan suelto (sin rutina) en el PLAN SEMANAL', () => {
    const text = context({
      sessions: [],
      schedule: {
        '2026-09-24': {
          status: 'planned',
          title: 'Tren superior',
          plan: [{ exId: 'ex-press' }, { name: 'Dominadas' }],
        },
      },
    });
    expect(text).toContain('· plan: Press de banca, Dominadas');
  });

  it('marca un día pasado con plan y sin sesión como SALTADO / SIN HACER', () => {
    expect(context()).toContain('- 21 sep 2026 (lun): Empuje A [SALTADO / SIN HACER]');
  });

  it('marca también el plan suelto de un día pasado sin sesión', () => {
    const text = context({
      sessions: [],
      schedule: { '2026-09-21': { status: 'planned', plan: [{ exId: 'ex-press' }] } },
    });
    expect(text).toContain(
      '- 21 sep 2026 (lun): libre · plan: Press de banca [SALTADO / SIN HACER]',
    );
  });

  it('avisa cuando se entrenó con otra rutina distinta a la asignada al día', () => {
    const otra: Session = { ...SESION, id: 's-otra', date: '2026-09-21', routineId: 'otra-rt' };
    const text = context({
      sessions: [otra],
      routines: [RUTINA, { id: 'otra-rt', name: 'Otra rutina', source: 'manual', items: [] }],
    });
    expect(text).toContain('- 21 sep 2026 (lun): Empuje A [HECHO:');
    expect(text).toContain('[entrenó distinto al plan]');
  });
});

it('limita los patrones a datos del perfil compartidos y omite notas privadas', () => {
  const sessions = [18, 19, 20, 21].map((day, i) => ({
    ...SESION,
    id: String(day),
    date: `2026-09-${day}`,
    entries: [{
      exId: 'ex-press',
      personalNote: 'SOLO_LOCAL',
      sets: [{ done: true, weight: 50, reps: 6 + i }],
    }],
  }));
  const visible = context({ sessions });
  expect(visible).toContain('Progresión · Press de banca (confianza inicial)');
  expect(visible).not.toContain('SOLO_LOCAL');
  const hidden = context({
    sessions,
    settings: { ...AJUSTES, ai: { ...AJUSTES.ai, shareTrainingHistory: false } },
  });
  expect(hidden).not.toContain('Patrones personales');
  expect(hidden).toContain('Sin sesiones registradas todavía.');
});

it('distingue los segundos del lastre en el historial, la memoria y el rango enviado al Coach', () => {
  const hold = ejercicio('plancha', 'Plancha', 'core', { tags: ['isometrico'], bw: true, repMin: 30, repMax: 120 });
  const plan = [{ exId: hold.id, repMin: 30, repMax: 120, sets: 2, weight: 5 }];
  const text = context({
    exercises: [hold], routines: [{ ...RUTINA, items: plan }],
    sessions: [{ ...SESION, entries: [{ exId: hold.id, name: 'Plancha', sets: [45, 40].map(reps => ({ weight: 5, reps, done: true })) }], plan }],
  });
  expect(text).toContain('Plancha 30–120 s');
  expect(text).toContain('5 kg×45 s');
  expect(text).toContain('último total 85 s');
  expect(text).not.toContain('mejor e1RM');
  expect(text).not.toContain('425 kg');
});

it('explica a Gemini qué ejercicios compiten por los dos mangos y cuáles admiten hierro', () => {
  const text = context({
    exercises: [
      ejercicio('row', 'Remo con barra', 'espalda', { equip: 'barra_olimpica' }),
      ejercicio('db', 'Curl martillo', 'biceps', { equip: 'mancuernas_ajustables' }),
      ejercicio('single', 'Pull Over', 'pecho', { equip: 'mancuernas_ajustables' }),
    ],
    settings: { ...AJUSTES, bars: { ...AJUSTES.bars, spareIron: true } },
  });
  expect(text).toContain('barra del kit, dos mangos: Remo con barra');
  expect(text).toContain('par del kit, dos mangos: Curl martillo');
  expect(text).toContain('un mango del kit o el de hierro: Pull Over');
});
