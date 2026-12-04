/**
 * Setters del store que antes maneja en: rutinas y `state.meta`.
 *
 * Se prueban con `localStorage` simulado porque lo que hay que verificar es que la
 * escritura es de verdad lectura-modificación-escritura (si no, una pestaña con la
 * antes abierta perdería lo que escribas aquí).
 *
 * Ojo: `storageAvailable` se decide AL CARGAR el módulo, así que el localStorage
 * simulado tiene que estar montado antes del import — por eso el import es dinámico.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { today } from '@/domain/dates';
import { emptyDraft, toExercise } from '@/domain/exercise-draft';
import type { Exercise, Session } from '@/domain/types';
import type { Routine, ScheduleDay } from './store';

const mem = new Map<string, string>();

/* El aviso de fallo de escritura llama a `toast`: se sustituye por un espión
   para poder contar los avisos (se aplica también al import dinámico de store,
   que es posterior). */
vi.mock('@/ui/toast', () => ({
  toast: vi.fn(() => ({ close: () => {} })),
}));

vi.stubGlobal('localStorage', {
  getItem: (key: string): string | null => (mem.has(key) ? (mem.get(key) as string) : null),
  setItem: (key: string, value: string): void => {
    mem.set(key, String(value));
  },
  removeItem: (key: string): void => {
    mem.delete(key);
  },
  clear: (): void => {
    mem.clear();
  },
  key: (index: number): string | null => [...mem.keys()][index] ?? null,
  get length(): number {
    return mem.size;
  },
});

const store = await import('./store');

const persistedRoutines = (): Routine[] => {
  const raw = store.readState().routines;
  return Array.isArray(raw) ? (raw as Routine[]) : [];
};

beforeEach(() => {
  mem.clear();
  store.writeState(store.defaultState());
  store.refresh();
});

describe('rutinas', () => {
  it('addRoutine genera el id, normaliza los items y persiste', () => {
    const creada = store.addRoutine({
      name: 'Empuje A',
      items: [{ exId: 'press-banca' }, { exId: 'sentadilla', sets: 5, weight: 60 }],
    });
    expect(creada.id).toMatch(/^rt_/);
    expect(creada).toMatchObject({ name: 'Empuje A', focus: '', source: 'manual' });
    expect(creada.items).toEqual([
      { exId: 'press-banca', sets: 3, repMin: 8, repMax: 12, rest: 90, weight: null, notes: '' },
      { exId: 'sentadilla', sets: 5, repMin: 8, repMax: 12, rest: 90, weight: 60, notes: '' },
    ]);
    expect(store.routines.value.map((r) => r.id)).toContain(creada.id);
    expect(persistedRoutines().map((r) => r.id)).toContain(creada.id);
  });

  it('conserva el par de superserie al crear la rutina', () => {
    const creada = store.addRoutine({
      name: 'Par',
      items: [
        { exId: 'press-banca', superset: 'A' },
        { exId: 'sentadilla', superset: 'A' },
        { exId: 'remo-barra' },
      ],
    });
    expect(creada.items.map((item) => item.superset)).toEqual(['A', 'A', undefined]);
    expect(persistedRoutines().find((r) => r.id === creada.id)?.items[0]?.superset).toBe('A');
  });

  it('normaliza sets a >= 1 (no se puede prescribir un número negativo de series)', () => {
    const negativa = store.addRoutine({ name: 'x', items: [{ exId: 'press-banca', sets: -3 }] });
    expect(negativa.items[0]?.sets).toBe(1);
    const cero = store.addRoutine({ name: 'y', items: [{ exId: 'press-banca', sets: 0 }] });
    expect(cero.items[0]?.sets).toBe(1);
  });

  it('addRoutine respeta el id que traiga (así el coach puede nombrar su plan)', () => {
    const propia = store.addRoutine({ id: 'rt-coach-1', name: 'Piernas', items: [] });
    expect(propia.id).toBe('rt-coach-1');
    expect(store.findRoutine('rt-coach-1')?.name).toBe('Piernas');
  });

  it('updateRoutine parchea, conserva el id y devuelve null si no existe', () => {
    const creada = store.addRoutine({ name: 'A', items: [{ exId: 'press-banca' }] });
    expect(store.updateRoutine('rt_inexistente', { name: 'Nada' })).toBeNull();
    const parcheada = store.updateRoutine(creada.id, { name: 'B', focus: 'fuerza' });
    expect(parcheada).toMatchObject({ id: creada.id, name: 'B', focus: 'fuerza' });
    expect(store.findRoutine(creada.id)?.name).toBe('B');
    expect(persistedRoutines().find((r) => r.id === creada.id)?.name).toBe('B');
  });

  it('removeRoutine borra y desatasca el calendario (conserva el día)', () => {
    const creada = store.addRoutine({ name: 'A', items: [] });
    const otra = store.addRoutine({ name: 'B', items: [] });
    store.setDay('2026-09-27', { status: 'planned', routineId: creada.id });
    store.setDay('2026-09-28', { status: 'planned', routineId: otra.id });

    store.removeRoutine(creada.id);

    expect(store.findRoutine(creada.id)).toBeNull();
    expect(store.findRoutine(otra.id)).not.toBeNull();
    expect(store.schedule.value['2026-09-27']).toMatchObject({ status: 'planned' });
    expect(store.schedule.value['2026-09-27']?.routineId).toBeUndefined();
    expect(store.schedule.value['2026-09-28']?.routineId).toBe(otra.id);
    expect(persistedRoutines().map((r) => r.id)).toEqual([otra.id]);
  });

  it('duplicateRoutine cambia id y nombre y COPIA los items (sin referencias compartidas)', () => {
    const creada = store.addRoutine({
      name: 'Empuje A',
      items: [{ exId: 'press-banca', sets: 4, weight: 40 }],
    });

    const copia = store.duplicateRoutine(creada.id);

    expect(copia).not.toBeNull();
    if (!copia) return;
    expect(copia.id).not.toBe(creada.id);
    expect(copia.id).toMatch(/^rt_/);
    expect(copia.name).toBe('Empuje A (copia)');
    expect(copia.items).toEqual(creada.items);
    expect(copia.items[0]).not.toBe(creada.items[0]);
    expect(persistedRoutines().map((r) => r.id)).toContain(copia.id);

    /* la copia vive su vida: tocarla no debe mover la original */
    copia.items[0].sets = 9;
    expect(creada.items[0].sets).toBe(4);
    expect(store.routines.value.find((r) => r.id === creada.id)?.items[0].sets).toBe(4);

    expect(store.routines.value).toHaveLength(2);
    expect(store.duplicateRoutine('rt_no-existe')).toBeNull();
  });
});

describe('meta', () => {
  it('arranca con las claves de sembrado', () => {
    expect(store.meta.value).toEqual({ onboarded: false, lastPlanAt: null, lastAiAt: null });
  });

  it('setMeta mezcla claves en state.meta y sobrevive a refresh()', () => {
    store.setMeta({ onboarded: true, lastPlanAt: '2026-09-27T10:00:00.000Z' });
    expect(store.meta.value.onboarded).toBe(true);
    const persisted = store.readState().meta as Record<string, unknown>;
    expect(persisted.onboarded).toBe(true);

    store.refresh();
    expect(store.meta.value.onboarded).toBe(true);
    expect(store.meta.value.lastPlanAt).toBe('2026-09-27T10:00:00.000Z');
    expect(store.meta.value.lastAiAt).toBeNull();
  });

  it('no pisa las claves que no vienen en el patch', () => {
    store.setMeta({ lastAiAt: '2026-09-27T11:00:00.000Z' });
    store.setMeta({ onboarded: true });
    expect(store.meta.value.lastAiAt).toBe('2026-09-27T11:00:00.000Z');
    expect(store.meta.value.onboarded).toBe(true);
  });
});

/* ---------- fallo de escritura (spec onboarding.md, hueco 6) ---------- */

describe('writeState con setItem roto', () => {
  it('avisa UNA sola vez y el estado sigue vivo en memoria (la signal no se pierde)', async () => {
    const { toast } = await import('@/ui/toast');
    const aviso = vi.mocked(toast);
    aviso.mockClear();

    const roto = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    try {
      store.writeState(store.defaultState());
      store.patchSettings({ name: 'En memoria' });

      expect(aviso).toHaveBeenCalledTimes(1);
      expect(aviso).toHaveBeenCalledWith(
        expect.stringContaining('los datos viven solo en esta pestaña'),
        expect.objectContaining({ kind: 'warn', ms: 6000 }),
      );
      /* la signal es la fuente de verdad aunque el disco falle */
      expect(store.settings.value.name).toBe('En memoria');
      expect(store.storageAvailable).toBe(true);

      /* un fallo más (una serie escrita) no repite el aviso */
      store.writeState(store.defaultState());
      expect(aviso).toHaveBeenCalledTimes(1);
    } finally {
      roto.mockRestore();
    }
  });

  it('writeState y writeStored devuelven false cuando el setItem falla', () => {
    const roto = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    try {
      expect(store.writeState(store.defaultState())).toBe(false);
      expect(store.writeStored('pulso.prueba', { a: 1 })).toBe(false);
    } finally {
      roto.mockRestore();
    }
  });

  it('writeState y writeStored devuelven true tras persistir', () => {
    expect(store.writeState(store.defaultState())).toBe(true);
    expect(store.writeStored('pulso.prueba', { a: 1 })).toBe(true);
  });

  it('commitSession devuelve false y no toca los signals si no puede guardar', () => {
    const antes = store.sessions.value;
    const roto = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    try {
      expect(store.commitSession(realSession('s_fallo'))).toBe(false);
      expect(store.sessions.value).toBe(antes);
      expect(store.schedule.value['2026-09-01']).toBeUndefined();
      expect(store.active.value).toBeNull();
    } finally {
      roto.mockRestore();
    }
  });
});

/* ---------- estado corrupto ---------- */

const corruptKeys = (): string[] =>
  [...mem.keys()].filter((key) => key.startsWith('pulso.state.corrupt.'));

describe('estado corrupto', () => {
  it('conserva el JSON roto antes de devolver los valores por defecto', () => {
    mem.set(store.STATE_KEY, '{roto');

    const out = store.readState();

    expect(out.version).toBe(store.STATE_VERSION);
    const keys = corruptKeys();
    expect(keys).toHaveLength(1);
    expect(mem.get(keys[0])).toBe('{roto');
  });

  it('también conserva un JSON válido con forma inválida', () => {
    mem.set(store.STATE_KEY, '[]');

    store.readState();

    const keys = corruptKeys();
    expect(keys).toHaveLength(1);
    expect(mem.get(keys[0])).toBe('[]');
  });

  it('no pisa una copia corrupta anterior', () => {
    mem.set(store.STATE_KEY, '{uno');
    store.readState();
    mem.set(store.STATE_KEY, '{dos');
    store.readState();

    const keys = corruptKeys();
    expect(keys).toHaveLength(2);
    expect(keys.map((key) => mem.get(key))).toEqual(expect.arrayContaining(['{uno', '{dos']));
  });
});

/* ---------- ejercicios propios (Ajustes → Ejercicios) ---------- */
const persistedExercises = (): Exercise[] => {
  const raw = store.readState().exercises;
  return Array.isArray(raw) ? (raw as Exercise[]) : [];
};

const persistedSessions = (): Session[] => {
  const raw = store.readState().sessions;
  return Array.isArray(raw) ? raw : [];
};

/** Registro listo para `saveExercise`, igual que lo devuelve el editor. */
function nuevo(name: string, over: Partial<Exercise> = {}): Exercise {
  const taken = store.exercises.value.map((e) => e.id);
  const built = toExercise({ ...emptyDraft(), name, equip: 'polea' }, { taken });
  if (!built.ok) throw new Error(built.error);
  return { ...built.value, ...over };
}

describe('ejercicios propios', () => {
  it('saveExercise crea el propio con id de slug y lo persiste', () => {
    const guardado = store.saveExercise(nuevo('Remo en polea alta'));

    expect(guardado.id).toBe('remo-en-polea-alta');
    expect(guardado).toMatchObject({ custom: true, bw: false, tags: [], tips: '' });
    expect(store.exercises.value.filter((e) => e.id === guardado.id)).toHaveLength(1);
    expect(persistedExercises().find((e) => e.id === guardado.id)).toMatchObject({
      name: 'Remo en polea alta',
      custom: true,
    });
  });

  it('si el slug ya está cogido genera otro id en vez de pisar el primero', () => {
    const primera = store.saveExercise(nuevo('Remo en polea alta'));
    const otra = store.saveExercise(nuevo('Remo en polea alta'));

    expect(primera.id).toBe('remo-en-polea-alta');
    expect(otra.id).not.toBe(primera.id);
    expect(otra.id.startsWith('ex_')).toBe(true);
    expect(store.exercises.value.filter((e) => e.id === primera.id)).toHaveLength(1);
    expect(store.exercises.value.filter((e) => e.id === otra.id)).toHaveLength(1);
  });

  it('editar conserva id y custom aunque cambie el nombre (lo referencian rutinas y sesiones)', () => {
    const creada = store.saveExercise(nuevo('Curl de bíceps'));
    const editada = store.saveExercise({
      ...creada,
      name: 'Curl de bíceps con barra',
      sets: 5,
      rest: 60,
    });

    expect(editada.id).toBe(creada.id);
    expect(editada.custom).toBe(true);
    expect(store.exercises.value.filter((e) => e.id === creada.id)).toHaveLength(1);
    expect(store.exercises.value.find((e) => e.id === creada.id)).toMatchObject({
      name: 'Curl de bíceps con barra',
      sets: 5,
      rest: 60,
    });
    expect(persistedExercises().find((e) => e.id === creada.id)?.name).toBe(
      'Curl de bíceps con barra',
    );
  });

  it('el catálogo no se edita en disco: la semilla lo restaura en refresh()', () => {
    const semilla = store.exercises.value.find((e) => !e.custom && e.allowed);
    expect(semilla).toBeDefined();
    if (!semilla) return;

    store.saveExercise({ ...semilla, name: 'Nombre inventado' });
    expect(store.exercises.value.find((e) => e.id === semilla.id)?.name).toBe('Nombre inventado');
    /* `state.exercises` solo guarda propios y prohibidos: los de la semilla
       permitidos no persisten, así que al recargar vuelve el de fábrica */
    expect(persistedExercises().some((e) => e.id === semilla.id)).toBe(false);
    store.refresh();
    expect(store.exercises.value.find((e) => e.id === semilla.id)?.name).toBe(semilla.name);
  });

  it('removeExercise: false con el catálogo o un id desconocido, true con un propio', () => {
    const semilla = store.exercises.value.find((e) => !e.custom);
    expect(semilla).toBeDefined();
    if (!semilla) return;
    expect(store.removeExercise(semilla.id)).toBe(false);
    expect(store.removeExercise('no-existe')).toBe(false);
    expect(store.exercises.value.some((e) => e.id === semilla.id)).toBe(true);

    const creada = store.saveExercise(nuevo('Prensa a un pie'));
    expect(store.removeExercise(creada.id)).toBe(true);
    expect(store.exercises.value.some((e) => e.id === creada.id)).toBe(false);
    expect(persistedExercises().some((e) => e.id === creada.id)).toBe(false);
  });
});

/* ---------- flags de usuario: ★ y oculto ---------- */

describe('flags de usuario (★ / oculto)', () => {
  /** Un ejercicio del catálogo, permitido y no custom (el caso que el filtro
   *  de persistencia tiraría si se olvidara la regla). */
  const catalogo = (): Exercise => {
    const semilla = store.exercises.value.find((e) => !e.custom && e.allowed);
    if (!semilla) throw new Error('la biblioteca está vacía');
    return semilla;
  };

  it('bulkSetExerciseFlag persiste un ejercicio DE CATÁLOGO y sobrevive a recargar', () => {
    const semilla = catalogo();
    expect(persistedExercises().some((e) => e.id === semilla.id)).toBe(false);

    store.bulkSetExerciseFlag([semilla.id], { fav: true, hidden: true });

    const enMemoria = store.exercises.value.find((e) => e.id === semilla.id);
    expect(enMemoria).toMatchObject({ fav: true, hidden: true });
    /* el filtro de antes (`custom || !allowed`) lo habría tirado: sin esta
       clave la ★ «funcionaría» en pantalla y desaparecería al recargar */
    expect(persistedExercises().find((e) => e.id === semilla.id)).toMatchObject({
      fav: true,
      hidden: true,
    });

    store.refresh();
    expect(store.exercises.value.find((e) => e.id === semilla.id)).toMatchObject({
      fav: true,
      hidden: true,
    });
  });

  it('al quitar ★ y oculto de un permitido NO custom, deja de persistirse', () => {
    const semilla = catalogo();
    store.bulkSetExerciseFlag([semilla.id], { fav: true, hidden: true });
    expect(persistedExercises().some((e) => e.id === semilla.id)).toBe(true);

    store.bulkSetExerciseFlag([semilla.id], { fav: false, hidden: false });

    expect(store.exercises.value.find((e) => e.id === semilla.id)?.fav).toBe(false);
    expect(persistedExercises().some((e) => e.id === semilla.id)).toBe(false);
    /* y al recargar sigue sin ★: el flag ya no está ni en la señal ni en disco */
    store.refresh();
    expect(store.exercises.value.find((e) => e.id === semilla.id)?.fav).toBe(false);
  });

  it('el patch solo toca lo que viene («Quitar ★» no baja el oculto)', () => {
    const semilla = catalogo();
    store.bulkSetExerciseFlag([semilla.id], { fav: true, hidden: true });

    store.bulkSetExerciseFlag([semilla.id], { fav: false });

    expect(store.exercises.value.find((e) => e.id === semilla.id)).toMatchObject({
      fav: false,
      hidden: true,
    });
  });

  it('sin claves no escribe ni persiste nada', () => {
    const semilla = catalogo();
    const antes = store.exercises.value;
    store.bulkSetExerciseFlag([semilla.id], {});
    expect(store.exercises.value).toBe(antes);
    expect(persistedExercises()).toEqual([]);
  });

  it('una ★ en catálogo NO se pierde al cambiar su permiso (mismo persistExercises)', () => {
    const semilla = catalogo();
    store.bulkSetExerciseFlag([semilla.id], { fav: true });
    store.setExerciseAllowed(semilla.id, false);
    store.setExerciseAllowed(semilla.id, true);

    expect(store.exercises.value.find((e) => e.id === semilla.id)?.fav).toBe(true);
    expect(persistedExercises().find((e) => e.id === semilla.id)?.fav).toBe(true);
  });

  it('los propios siguen guardando sus campos aunque cambien los flags', () => {
    const creada = store.saveExercise(nuevo('Fondos en silla'));
    store.bulkSetExerciseFlag([creada.id], { fav: true });

    expect(persistedExercises().find((e) => e.id === creada.id)).toMatchObject({
      custom: true,
      fav: true,
    });
    store.refresh();
    expect(store.exercises.value.find((e) => e.id === creada.id)).toMatchObject({
      custom: true,
      fav: true,
    });
  });
});

/* ---------- datos de ejemplo ---------- */

function realSession(id: string): Session {
  return {
    id,
    date: '2026-09-01',
    startedAt: '2026-09-01T18:00:00.000Z',
    unit: 'kg',
    entries: [],
  };
}

describe('datos de ejemplo', () => {
  it('demoData mantiene ejemplos temporales separados y no los persiste', () => {
    const primera = store.demoData(2);
    expect(primera).toBeGreaterThan(0);
    expect(store.demoMode.value).toBe(true);
    expect(store.demoSessions.value).toHaveLength(primera);
    expect(store.demoSessions.value.every((s) => s.demo === true)).toBe(true);
    expect(store.sessions.value).toHaveLength(0);

    const segunda = store.demoData(2);
    expect(segunda).toBe(primera);
    expect(store.demoSessions.value).toHaveLength(segunda);
    expect(persistedSessions()).toHaveLength(0);
  });

  it('las sesiones de ejemplo se guardan con la unidad de los ajustes', () => {
    store.setSettingsPath('units', 'lb');
    expect(store.demoData(1)).toBeGreaterThan(0);
    expect(store.demoSessions.value.every((s) => s.unit === 'lb')).toBe(true);
    expect(store.readState().settings.units).toBe('lb');
  });

  it('clearDemo cierra la vista temporal y deja intactas las reales', () => {
    store.appendSessions([realSession('s_real')]);
    const n = store.demoData(2);
    expect(n).toBeGreaterThan(0);
    expect(store.sessions.value).toHaveLength(1);

    expect(store.clearDemo()).toBe(n);
    expect(store.sessions.value.map((s) => s.id)).toEqual(['s_real']);
    expect(persistedSessions().map((s) => s.id)).toEqual(['s_real']);
    /* sin ejemplo que quitar → 0 */
    expect(store.clearDemo()).toBe(0);
    expect(store.demoMode.value).toBe(false);
  });

  it('filtra demos antiguas al leer y al escribir el estado', () => {
    const demo = { ...realSession('s_demo'), demo: true };
    const real = realSession('s_real');
    mem.set(store.STATE_KEY, JSON.stringify({ ...store.defaultState(), sessions: [demo, real] }));
    store.refresh();
    expect(store.sessions.value.map((session) => session.id)).toEqual(['s_real']);
    store.setMeta({ onboarded: true });
    expect((store.readState().sessions ?? []).map((session) => session.id)).toEqual(['s_real']);
  });

  it('appendSessions ordena por startedAt y desempata por id', () => {
    const mismo = '2026-09-01T18:00:00.000Z';
    store.appendSessions([
      { ...realSession('s_b'), startedAt: mismo },
      { ...realSession('s_a'), startedAt: mismo },
    ]);

    expect(store.sessions.value.map((s) => s.id)).toEqual(['s_a', 's_b']);
  });

  it('appendSessions no toca el calendario (a diferencia de commitSession)', () => {
    const antes = store.schedule.value;
    store.appendSessions([realSession('s_real')]);
    expect(store.sessions.value.map((s) => s.id)).toEqual(['s_real']);
    expect(store.schedule.value).toEqual(antes);
    expect(store.appendSessions([])).toHaveLength(1);
  });
});

/* ---------- sesiones: edición y borrado ---------- */

describe('sesiones: updateSession / removeSession', () => {
  it('updateSession parchea, conserva el id y devuelve null si no existe', () => {
    store.appendSessions([realSession('s_1')]);

    expect(store.updateSession('s_no-existe', { name: 'Nada' })).toBeNull();

    const editada = store.updateSession('s_1', {
      name: 'Tren inferior',
      notes: 'sin prisa',
      date: '2026-09-03',
      id: 'otro-id',
    });

    /* el id del parche se ignora: lo referencian schedule.sessionId */
    expect(editada).toMatchObject({ id: 's_1', name: 'Tren inferior', notes: 'sin prisa' });
    expect(store.sessions.value).toHaveLength(1);
    expect(store.sessions.value[0]).toMatchObject({ id: 's_1', name: 'Tren inferior' });
    expect(persistedSessions()[0]).toMatchObject({ notes: 'sin prisa', date: '2026-09-03' });

    /* la señal y lo persistido se releen igual tras un refresh */
    store.refresh();
    expect(store.sessions.value[0]?.name).toBe('Tren inferior');
  });

  it('updateSession no reordena por startedAt ', () => {
    const vieja = { ...realSession('s_vieja'), startedAt: '2026-09-01T18:00:00.000Z' };
    const reciente = { ...realSession('s_reciente'), startedAt: '2026-09-08T18:00:00.000Z' };
    store.appendSessions([vieja, reciente]);
    expect(store.sessions.value.map((s) => s.id)).toEqual(['s_reciente', 's_vieja']);

    store.updateSession('s_vieja', { startedAt: '2026-09-20T18:00:00.000Z' });

    expect(store.sessions.value.map((s) => s.id)).toEqual(['s_reciente', 's_vieja']);
  });

  it('removeSession quita la sesión y NO desmarca el día ', () => {
    store.commitSession({ ...realSession('s_borra'), date: '2026-09-05' });
    expect(store.schedule.value['2026-09-05']).toMatchObject({
      status: 'done',
      sessionId: 's_borra',
    });

    store.removeSession('s_borra');

    expect(store.sessions.value).toHaveLength(0);
    expect(persistedSessions()).toHaveLength(0);
    /* antes no tocaba el calendario: el día se queda hecho (views-calendar
       pintaba `p.status === 'done'` aunque la sesión ya no existiera) */
    expect(store.schedule.value['2026-09-05']).toMatchObject({
      status: 'done',
      sessionId: 's_borra',
    });

    /* id desconocido o lista vacía: no revienta y deja el estado como está */
    store.removeSession('s_no-existe');
    expect(store.sessions.value).toHaveLength(0);
    expect(store.schedule.value['2026-09-05']).toMatchObject({ status: 'done' });
  });

  it('lo editado y lo borrado sobreviven a refresh() y al export/import', () => {
    store.appendSessions([realSession('s_queda')]);
    store.updateSession('s_queda', { name: 'Editada' });
    store.commitSession({ ...realSession('s_fuera'), date: '2026-09-10' });
    store.removeSession('s_fuera');

    const copia = store.exportState();
    store.resetAll();
    expect(store.sessions.value).toHaveLength(0);

    store.importState(copia);

    expect(store.sessions.value.map((s) => [s.id, s.name])).toEqual([['s_queda', 'Editada']]);
    expect(store.schedule.value['2026-09-10']).toMatchObject({ status: 'done' });
    store.refresh();
    expect(store.sessions.value).toHaveLength(1);
    expect(store.sessions.value[0]?.name).toBe('Editada');
  });
});

/* ---------- calendario: clearDay ---------- */

describe('calendario: clearDay', () => {
  it('setDay con undefined NO borra la clave; clearDay sí', () => {
    store.setDay('2026-09-30', { status: 'planned', title: 'Ciclo', routineId: 'rt_1' });
    store.setDay('2026-09-29', { status: 'rest', type: 'descanso' });

    store.setDay('2026-09-30', {
      status: undefined,
      title: undefined,
      routineId: undefined,
      type: undefined,
      source: undefined,
    });

    /* el merge deja la clave en el mapa (un `{}` que además se persiste), así
       que "limpiar con undefined" no llega a lo que hacía S.clearDay */
    expect('2026-09-30' in store.schedule.value).toBe(true);
    expect('2026-09-30' in (store.readState().schedule as Record<string, unknown>)).toBe(true);

    store.clearDay('2026-09-30');

    expect('2026-09-30' in store.schedule.value).toBe(false);
    expect('2026-09-30' in (store.readState().schedule as Record<string, unknown>)).toBe(false);
    /* los demás días quedan intactos */
    expect(store.schedule.value['2026-09-29']).toMatchObject({ status: 'rest' });
    store.refresh();
    expect('2026-09-30' in store.schedule.value).toBe(false);
  });

  it('clearDay de un día que no existe no toca nada', () => {
    store.setDay('2026-09-28', { status: 'planned' });
    store.clearDay('2030-01-01');
    expect(Object.keys(store.schedule.value)).toEqual(['2026-09-28']);
    expect('2026-09-28' in (store.readState().schedule as Record<string, unknown>)).toBe(true);
  });
});

/* ---------- copia de seguridad (export / import) ---------- */

describe('export / import', () => {
  it('exportState → importState deja el mismo estado y repinta todos los signals', () => {
    store.addRoutine({ name: 'Piernas', items: [{ exId: 'sentadilla' }] });
    store.appendSessions([realSession('s_copia')]);
    store.setSettingsPath('units', 'lb');
    store.setDay('2026-09-28', { status: 'planned', title: 'Ciclo' });

    const copia = store.exportState();
    store.resetAll();
    expect(store.sessions.value).toHaveLength(0);
    expect(store.routines.value).toHaveLength(0);

    const importado = store.importState(copia);

    /* mismo contenido que la copia (la única diferencia permitida es `meta`,
       que `importState` completa con `onboarded: true` como antes) */
    expect(importado.settings).toEqual(copia.settings);
    expect(importado.equipment).toEqual(copia.equipment);
    expect(importado.sessions).toEqual(copia.sessions);
    expect(importado.routines).toEqual(copia.routines);
    expect(importado.schedule).toEqual(copia.schedule);
    expect(importado.createdAt).toBe(copia.createdAt);

    expect(store.settings.value.units).toBe('lb');
    expect(store.sessions.value.map((s) => s.id)).toEqual(['s_copia']);
    expect(store.routines.value.map((r) => r.name)).toEqual(['Piernas']);
    expect(store.schedule.value['2026-09-28']).toMatchObject({ status: 'planned', title: 'Ciclo' });
  });

  it('exportState redacta la key del coach sin tocar lo guardado', () => {
    store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: 'secreta' } });

    const copia = store.exportState();

    expect(copia.settings.ai.apiKey).toBe('');
    expect(store.readState().settings.ai.apiKey).toBe('secreta');
  });

  it('exportState incluye la key si se pide explícitamente', () => {
    store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: 'secreta' } });

    expect(store.exportState({ includeApiKey: true }).settings.ai.apiKey).toBe('secreta');
    expect(store.readState().settings.ai.apiKey).toBe('secreta');
  });

  it('importState completa ajustes, filtra material y devuelve lo persistido', () => {
    const known = Object.keys(store.equipment.value)[0] ?? 'mancuernas';
    const copia = {
      settings: { name: 'Copia' },
      equipment: { [known]: false, inventado: true },
    };

    const importado = store.importState(copia);

    expect(importado.settings.name).toBe('Copia');
    expect(importado.settings.ai.model).toBe(store.settings.value.ai.model);
    expect(importado.equipment).toMatchObject({ [known]: false });
    expect(importado.equipment).not.toHaveProperty('inventado');
    expect(importado).toEqual(store.readState());
  });

  it('el import elimina stock retirado sin referencias y conserva el que usa una rutina', () => {
    const oldStock: Exercise = {
      id: 'sentadilla-goblet',
      name: 'Sentadilla goblet',
      group: 'cuadriceps',
      equip: 'kettlebell|mancuernas_fijas|mancuernas_ajustables',
      type: 'compuesto',
      sets: 3,
      repMin: 10,
      repMax: 15,
      rest: 90,
      allowed: true,
      custom: false,
      bw: false,
      tags: [],
      tips: '',
    };
    const base = store.defaultState();
    const pruned = store.importState({ ...base, exercises: [oldStock] });
    expect(pruned.exercises).toEqual([]);

    const retained = store.importState({
      ...base,
      exercises: [oldStock],
      routines: [{ id: 'old-routine', name: 'Rutina vieja', items: [{ exId: oldStock.id }] }],
    });
    expect(retained.exercises).toEqual([oldStock]);
  });

  it('importState conserva la key actual si la copia la trae vacía', () => {
    store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: 'secreta' } });

    const importado = store.importState({
      settings: { ai: { apiKey: '' }, plates: [] },
    });

    expect(importado.settings.ai.apiKey).toBe('secreta');
    expect(store.readState().settings.ai.apiKey).toBe('secreta');
  });

  it('importState fija meta.onboarded y conserva las claves que traiga', () => {
    const copia = {
      ...store.exportState(),
      meta: { lastPlanAt: '2026-09-20T09:00:00.000Z' },
    };

    const importado = store.importState(copia);

    expect((importado.meta as Record<string, unknown>).onboarded).toBe(true);
    expect(store.meta.value.onboarded).toBe(true);
    expect(store.meta.value.lastPlanAt).toBe('2026-09-20T09:00:00.000Z');
    /* se PERSISTIÓ: no es un valor solo pintado en el signal */
    store.refresh();
    expect(store.meta.value.onboarded).toBe(true);
  });

  it.each(['pulso.state', 'pulso.ai-key', 'pulso.profiles'])(
    'no publica ni modifica el perfil si falla %s al importar una copia individual',
    (blockedKey) => {
      store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: 'clave-qa-vieja' } });
      store.appendSessions([realSession('s_previa_cuota')]);
      store.setDay('2026-09-28', { status: 'planned', title: 'Mi plan' });
      store.writeStored(store.currentRestKey(), { endsAt: Date.now() + 60_000, total: 60 });
      const persistedBefore = new Map(mem);
      const sessionsBefore = store.sessions.value;
      const settingsBefore = store.settings.value;
      const afterReplace = vi.fn();
      store.onStateReplaced(afterReplace);

      const setItem = localStorage.setItem.bind(localStorage);
      const quota = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key === blockedKey && (value.includes('Copia QA cuota') || value === 'clave-qa-nueva-larga')) {
          throw new Error('QuotaExceededError');
        }
        setItem(key, value);
      });
      try {
        expect(() => store.importState({
          settings: {
            name: 'Copia QA cuota',
            ai: { apiKey: 'clave-qa-nueva-larga' },
          },
          sessions: [],
          equipment: {},
        })).toThrow('No se pudieron guardar los cambios');
        expect(mem).toEqual(persistedBefore);
        expect(store.sessions.value).toBe(sessionsBefore);
        expect(store.settings.value).toBe(settingsBefore);
        expect(afterReplace).not.toHaveBeenCalled();
      } finally {
        quota.mockRestore();
      }
    },
  );

  it('con algo que no parece copia lanza y no toca lo guardado', () => {
    store.appendSessions([realSession('s_mia')]);
    expect(() => store.importState({ version: 1 })).toThrow();
    expect(() => store.importState('texto')).toThrow();
    expect(store.sessions.value.map((s) => s.id)).toEqual(['s_mia']);
  });
});

/* ---------- semilla personal (antes: seedPersonalRoutines / applyPersonalSetup) ---------- */

/** El día de hoy, ya como plan del calendario. */
function planDeHoy(state: ReturnType<typeof store.readState>): ScheduleDay | undefined {
  const plan = state.schedule;
  return plan && typeof plan === 'object'
    ? (plan as Record<string, ScheduleDay>)[today()]
    : undefined;
}

describe('semilla personal (pulso.seeded-routines / pulso.applied-setup)', () => {
  it('instalación limpia: siembra la rutina, agenda hoy y deja las claves de sembrado', () => {
    mem.clear();

    store.loadInitialState();

    expect(store.readStored<string[]>(store.SEED_KEY)).toEqual(['rt-personal-kroc']);
    expect(store.readStored<string[]>(store.SETUP_KEY)).toEqual(['inventario-v2']);

    const guardadas = persistedRoutines();
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0]).toMatchObject({
      id: 'rt-personal-kroc',
      name: 'Espalda + Pecho + Brazos (superseries)',
      source: 'manual',
    });
    expect(typeof guardadas[0]?.createdAt).toBe('string');
    /* los 11 ejercicios apuntan a la semilla REAL (si `seed.ts` cambia, la
       rutina tendría que cambiar con él) */
    expect(guardadas[0]?.items).toHaveLength(11);
    const ids = store.exercises.value.map((e) => e.id);
    expect(guardadas[0]?.items.every((item) => ids.includes(item.exId))).toBe(true);

    expect(planDeHoy(store.readState())).toEqual({
      routineId: 'rt-personal-kroc',
      type: 'entreno',
      title: 'Espalda + Pecho + Brazos (superseries)',
      status: 'planned',
      source: 'manual',
    });
  });

  it('si falla la escritura del estado NO marca la semilla (la próxima carga reintenta)', () => {
    mem.clear();
    const setItem = localStorage.setItem.bind(localStorage);
    const roto = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === store.STATE_KEY) throw new Error('QuotaExceededError');
      setItem(key, value);
    });

    try {
      store.loadInitialState();
    } finally {
      roto.mockRestore();
    }

    expect(store.readStored(store.SEED_KEY)).toBeNull();
  });

  it('la segunda carga no duplica ni la rutina ni el día', () => {
    mem.clear();
    store.loadInitialState();
    store.loadInitialState();

    expect(persistedRoutines()).toHaveLength(1);
    const plan = store.readState().schedule as Record<string, ScheduleDay>;
    expect(Object.keys(plan)).toHaveLength(1);
    expect(store.readStored<string[]>(store.SEED_KEY)).toEqual(['rt-personal-kroc']);
  });

  it('con la clave puesta la rutina NO vuelve (así lo deja un «Borrar todo»)', () => {
    mem.clear();
    store.loadInitialState();
    store.resetAll();

    expect(store.readStored<string[]>(store.SEED_KEY)).toEqual(['rt-personal-kroc']);
    expect(store.readStored<string[]>(store.SETUP_KEY)).toEqual(['inventario-v2']);
    expect(persistedRoutines()).toHaveLength(0);

    store.loadInitialState();
    expect(persistedRoutines()).toHaveLength(0);
    expect(planDeHoy(store.readState())).toBeUndefined();
  });

  it('con datos existentes no pisa ni las rutinas ni el día ya planificado', () => {
    mem.clear();
    const state = store.defaultState();
    state.routines = [{ id: 'rt-mia', name: 'Empuje A', items: [] }];
    state.schedule = { [today()]: { status: 'rest', type: 'descanso', title: 'Viaje' } };
    store.writeState(state);

    store.loadInitialState();

    const tras = store.readState();
    const guardadas = persistedRoutines();
    expect(guardadas.map((r) => r.id)).toEqual(['rt-mia', 'rt-personal-kroc']);
    expect(guardadas[0]).toMatchObject({ name: 'Empuje A' });
    /* antes solo rellenaba el día si estaba libre */
    expect(planDeHoy(tras)).toEqual({ status: 'rest', type: 'descanso', title: 'Viaje' });
  });

  it('si la rutina ya está guardada solo se marca: no duplica ni agenda', () => {
    mem.clear();
    const state = store.defaultState();
    state.routines = [{ id: 'rt-personal-kroc', name: 'Mía, copiada a mano', items: [] }];
    store.writeState(state);

    store.loadInitialState();

    const tras = store.readState();
    expect(persistedRoutines()).toHaveLength(1);
    expect(persistedRoutines()[0]).toMatchObject({ name: 'Mía, copiada a mano' });
    /* antes hacía `return` antes de agendar el día */
    expect(planDeHoy(tras)).toBeUndefined();
    expect(store.readStored<string[]>(store.SEED_KEY)).toEqual(['rt-personal-kroc']);
  });

  it('el setup solo deja la clave: no reescribe inventario ni material', () => {
    mem.clear();
    const state = store.defaultState();
    state.settings = {
      ...state.settings,
      plates: [{ w: 20, unit: 'kg', discs: 2, on: true }],
      bars: { olimpica: 15, ez: 0, mancuerna: 0 },
    };
    state.equipment = { mancuernas_ajustables: false };
    store.writeState(state);

    store.loadInitialState();

    const tras = store.readState();
    expect(tras.settings.plates).toEqual([{ w: 20, unit: 'kg', discs: 2, on: true }]);
    expect(tras.settings.bars).toEqual({ olimpica: 15, ez: 0, mancuerna: 0 });
    expect(tras.equipment).toEqual({ mancuernas_ajustables: false });
    expect(store.readStored<string[]>(store.SETUP_KEY)).toEqual(['inventario-v2']);
  });
});

/* ---------- inventario en unidades ---------- */

function seedPlates(rows: unknown[]): string {
  const crudo = JSON.parse(JSON.stringify(store.defaultState())) as Record<string, unknown>;
  (crudo.settings as Record<string, unknown>).plates = rows;
  const raw = JSON.stringify(crudo);
  mem.set(store.STATE_KEY, raw);
  return raw;
}

describe('inventario en unidades', () => {
  it('lee y normaliza sin reescribir localStorage al arrancar', () => {
    const antes = seedPlates([
      { w: 3, unit: 'kg', discs: 16.9, on: true },
      { w: 1.25, unit: 'kg', discs: 8, on: true },
    ]);

    const leido = store.readState();
    store.refresh();

    expect(leido.settings.plates).toEqual([
      { w: 3, unit: 'kg', discs: 16, on: true },
      { w: 1.25, unit: 'kg', discs: 8, on: true },
    ]);
    expect(mem.get(store.STATE_KEY)).toBe(antes);
  });

  it('las filas siguen siendo editables (el editor no se vacía)', () => {
    seedPlates([{ w: 3, unit: 'kg', discs: 16, on: true }]);
    store.refresh();

    expect(store.settings.value.plates).toHaveLength(1);
    store.updatePlate(0, { discs: 10 });

    expect(store.settings.value.plates[0]).toMatchObject({ w: 3, discs: 10 });
    expect(store.readState().settings.plates[0]).toMatchObject({ w: 3, discs: 10 });
  });

  it('leer dos veces no duplica y escribir guarda discos enteros', () => {
    seedPlates([{ w: 3, unit: 'kg', discs: 16, on: true }]);

    const una = store.readState().settings.plates;
    const otra = store.readState().settings.plates;
    expect(otra).toEqual(una);
    expect(otra[0]?.discs).toBe(16);

    store.refresh();
    store.updatePlate(0, { discs: 5.9 });

    const enDisco = JSON.parse(mem.get(store.STATE_KEY) as string) as {
      settings: { plates: { discs: number }[] };
    };
    expect(enDisco.settings.plates[0]?.discs).toBe(5);
    expect(store.readState().settings.plates[0]?.discs).toBe(5);
  });

  it('exportar e importar conserva discos', () => {
    store.updatePlate(0, { discs: 7 });

    const copia = store.exportState();
    const importado = store.importState(JSON.parse(JSON.stringify(copia)) as unknown);

    expect(importado.settings.plates).toEqual(copia.settings.plates);
    expect(importado.settings.plates[0]).toMatchObject({ discs: 7 });
  });

  it('importar descarta filas de inventario ilegibles', () => {
    const copia = JSON.parse(JSON.stringify(store.exportState())) as Record<string, unknown>;
    (copia.settings as Record<string, unknown>).plates = [
      { w: 3, unit: 'kg', discs: 8 },
      { w: 2.5, unit: 'kg' },
    ];

    const importado = store.importState(copia);

    expect(importado.settings.plates).toEqual([{ w: 3, unit: 'kg', discs: 8, on: true }]);
  });
});

/* ---------- migración de los ajustes de IA retirados (v4) y del modelo (v5) ---------- */

describe('migración v4/v5 de ai', () => {
  const rawState = (version: number, ai: Record<string, unknown>): void => {
    const state = store.defaultState();
    state.version = version;
    Object.assign(state.settings.ai, ai);
    mem.set(store.STATE_KEY, JSON.stringify(state));
  };

  it('quita temperature y thinkingBudget, que ya no existen', () => {
    rawState(3, { temperature: 0.7, thinkingBudget: 512 });

    const out = store.readState();

    expect('temperature' in out.settings.ai).toBe(false);
    expect('thinkingBudget' in out.settings.ai).toBe(false);
    expect(out.version).toBe(store.STATE_VERSION);
  });

  it('un modelo que ya no está soportado vuelve al de fábrica', () => {
    rawState(3, { model: 'gemini-2.5-pro' });
    expect(store.readState().settings.ai.model).toBe('gemini-4-hydrogen');
  });

  it('un modelo soportado se respeta', () => {
    rawState(3, { model: 'gemini-3.5-flash-lite' });
    expect(store.readState().settings.ai.model).toBe('gemini-3.5-flash-lite');
  });

  it('v5 migra gemini-3.8-flash a gemini-4-hydrogen', () => {
    rawState(4, { model: 'gemini-3.8-flash' });
    expect(store.readState().settings.ai.model).toBe('gemini-4-hydrogen');
  });

  it('un estado ya en v5 conserva el modelo elegido a mano', () => {
    rawState(5, { model: 'gemini-3.8-flash' });
    expect(store.readState().settings.ai.model).toBe('gemini-3.8-flash');
  });

  it('v6 borra countWarmups, quickFinish y ai.autoApply heredados de v5', () => {
    const crudo = JSON.parse(JSON.stringify(store.defaultState())) as Record<string, unknown>;
    crudo.version = 5;
    const settings = crudo.settings as Record<string, unknown>;
    settings.countWarmups = true;
    settings.quickFinish = true;
    (settings.ai as Record<string, unknown>).autoApply = true;
    mem.set(store.STATE_KEY, JSON.stringify(crudo));

    const out = store.readState();

    expect('countWarmups' in out.settings).toBe(false);
    expect('quickFinish' in out.settings).toBe(false);
    expect('autoApply' in out.settings.ai).toBe(false);
    expect(out.version).toBe(store.STATE_VERSION);
  });

  it('los toggles compactos usan el valor por defecto en estados antiguos y se guardan', () => {
    const crudo = JSON.parse(JSON.stringify(store.defaultState())) as Record<string, unknown>;
    crudo.version = 6;
    const settings = crudo.settings as Record<string, unknown>;
    delete settings['showExerciseCue'];
    delete settings['showExerciseRest'];
    delete settings['simpleWorkoutMode'];
    mem.set(store.STATE_KEY, JSON.stringify(crudo));

    const out = store.readState();
    expect(out.settings.showExerciseCue).toBe(false);
    expect(out.settings.showExerciseRest).toBe(false);
    expect(out.settings.simpleWorkoutMode).toBe(false);
    expect(out.version).toBe(store.STATE_VERSION);

    store.setSettingsPath('showExerciseCue', true);
    store.setSettingsPath('showExerciseRest', true);
    store.setSettingsPath('simpleWorkoutMode', true);
    expect(store.readState().settings).toMatchObject({
      showExerciseCue: true,
      showExerciseRest: true,
      simpleWorkoutMode: true,
    });
    expect(store.exportState().settings).toMatchObject({
      showExerciseCue: true,
      showExerciseRest: true,
      simpleWorkoutMode: true,
    });
  });

  it('withDefaults no deja que un __proto__ del estado contaminte Object.prototype', () => {
    const malicioso = JSON.parse(
      '{"__proto__":{"contaminado":true},"name":"Ana"}',
    ) as Record<string, unknown>;

    const out = store.withDefaults(malicioso, { name: 'Por defecto', units: 'kg' });

    expect(out.name).toBe('Ana');
    expect(({} as Record<string, unknown>)['contaminado']).toBeUndefined();
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });
});
