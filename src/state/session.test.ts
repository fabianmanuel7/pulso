/**
 * El envoltorio de la sesión en curso: `startFromPlan` (lo que la vista Hoy lanza
 * al pulsar «Empezar sesión» —plan de hoy—, «Repetir» o «Empezar ahora»
 * —sugerencia—) y `finishSession` (lo que hace «Terminar»).
 *
 * Lo que hay que verificar aquí, y no en `domain/session.test.ts`, es el ENVOLVENTE:
 * que la sesión llega a la signal `active` y a `pulso.state.active` (el mismo sitio
 * que antes) con `source: 'plan'`, que el `basis` del plan («repetición de …»)
 * sobrevive hasta la entrada, que tocar «Empezar» dos veces no pisa un
 * entrenamiento a medias, y que cerrar apila la sesión en el historial y marca el
 * día como hecho (las dos comprobaciones del auto-test ).
 *
 * Mismo patrón que `store.test.ts`: `localStorage` simulado ANTES del import
 * dinámico, porque `storageAvailable` y el estado inicial se deciden al cargar.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { today } from '@/domain/dates';
import type { UnresolvedName } from '@/domain/match';
import type { PlanItem, Session } from '@/domain/types';

const mem = new Map<string, string>();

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

const session = await import('./session');
const { livePair } = await import('./pairs');
const store = await import('./store');

/** Un ejercicio real de la biblioteca semilla (el orden puede cambiar). */
const firstId = (): string => store.exercises.value[0]?.id ?? '';
const secondId = (): string => store.exercises.value.find((exercise) => exercise.id !== firstId())?.id ?? '';

beforeEach(() => {
  mem.clear();
  store.writeState(store.defaultState());
  store.refresh();
});

/** Lo que manda `hoy-helpers` (`PlanLine`): reps concretas, `basis` y `notes`. */
type PlanLine = PlanItem & { reps?: number; basis?: string; notes?: string };

describe('startFromPlan', () => {
  it('arranca la sesión con source plan, nombre y día, y la escribe en `active`', () => {
    const creada = session.startFromPlan([{ exId: firstId(), sets: 2 }], {
      name: 'Empuje A',
      dayIso: '2026-09-28',
    });
    expect(creada).toMatchObject({
      name: 'Empuje A',
      dayIso: '2026-09-28',
      source: 'plan',
      routineId: null,
    });
    expect(creada.entries.map((entry) => entry.exId)).toEqual([firstId()]);
    expect(session.active.value?.id).toBe(creada.id);
    /* lo mismo que escribe antes: `pulso.state.active` */
    expect(store.readState().active?.id).toBe(creada.id);
  });

  it('el `basis` y las reps del plan llegan a la entrada (repetir una sesión)', () => {
    const line: PlanLine = {
      exId: firstId(),
      sets: 3,
      reps: 6,
      weight: 40,
      basis: 'repetición de 21 sep 2026',
    };
    const creada = session.startFromPlan([line], { name: 'Repetir', dayIso: '2026-09-28' });
    expect(creada.entries[0]).toMatchObject({ basis: 'repetición de 21 sep 2026' });
    expect(creada.entries[0]?.sets.map((set) => set.reps)).toEqual([6, 6, 6]);
    expect(creada.entries[0]?.sets.map((set) => set.weight)).toEqual([40, 40, 40]);
    /* el snapshot (`session.plan`) lo hereda igual: es lo que viaja al historial */
    expect(creada.plan?.[0]).toMatchObject({ exId: firstId(), basis: 'repetición de 21 sep 2026' });
  });

  it('si ya hay una sesión en curso no la pisa (igual que `startFreeSession`)', () => {
    const primera = session.startFromPlan([{ exId: firstId() }], { name: 'Empuje A' });
    const segunda = session.startFromPlan([{ exId: firstId() }], { name: 'Otra' });
    expect(segunda.id).toBe(primera.id);
    expect(segunda.name).toBe('Empuje A');
    expect(session.active.value?.entries).toHaveLength(primera.entries.length);
  });

  it('un plan vacío o sin ejercicios de la biblioteca deja la sesión sin entradas', () => {
    expect(session.startFromPlan([]).entries).toEqual([]);
    const inventado = session.startFromPlan([{ name: 'Ejercicio que no existe' }]);
    expect(inventado.entries).toEqual([]);
    expect(inventado.source).toBe('plan');
  });

  it('los nombres del plan que no resuelven salen por onUnresolved (sin silencio)', () => {
    const avisos: UnresolvedName[] = [];
    const creada = session.startFromPlan(
      [{ exId: firstId(), sets: 2 }, { name: 'Ejercicio que no existe' }],
      {
        name: 'Empuje A',
        dayIso: '2026-09-28',
        onUnresolved: (items) => avisos.push(...items),
      },
    );
    expect(creada.entries).toHaveLength(1);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({
      name: 'Ejercicio que no existe',
      reason: 'no está en tu biblioteca',
    });
  });

  it('el día por defecto es hoy ', () => {
    const creada = session.startFromPlan([{ exId: firstId() }]);
    expect(creada.dayIso).toBe(today());
  });
});

function reloadWithoutCue(): void {
  const state = store.readState();
  delete state.active!.entries[0].cue;
  store.writeState(state);
  store.refresh();
  expect(store.readState().active?.entries[0].cue).toBeUndefined();
  expect(session.active.value?.entries[0].cue).toBe('');
}

describe('replaceExerciseAt', () => {
  it('permite sustituir tras cargar una sesión antigua sin indicaciones', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }]);
    reloadWithoutCue();
    expect(session.replaceExerciseAt(0, secondId())).toBe(true);
    expect(store.readState().active?.entries[0].exId).toBe(secondId());
  });

  it('detecta una nota nueva de otra pestaña aunque falten indicaciones', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }]);
    reloadWithoutCue();
    const state = store.readState();
    state.active!.entries[0].notes = 'Cambio externo';
    store.writeState(state);
    expect(session.replaceExerciseAt(0, secondId())).toBe(false);
    expect(store.readState().active?.entries[0].notes).toBe('Cambio externo');
  });


  it('sustituye en el mismo lugar y crea series con la prescripción nueva', () => {
    const created = session.startFromPlan([{ exId: firstId(), sets: 2 }]);
    const oldEntry = created.entries[0];
    expect(session.replaceExerciseAt(0, secondId())).toBe(true);
    expect(session.active.value?.entries[0]?.exId).toBe(secondId());
    expect(session.active.value?.entries[0]?.sets).toHaveLength(oldEntry?.sets.length);
    expect(session.active.value?.entries[0]?.sets.some((set) => set.done)).toBe(false);
  });

  it('rechaza el mismo ejercicio o uno que ya está en la sesión sin modificar datos', () => {
    const created = session.startFromPlan([{ exId: firstId(), sets: 2 }, { exId: secondId(), sets: 3 }]);
    session.editSet(0, 0, 'reps', 11);
    const before = structuredClone(session.active.value);
    expect(session.replaceExerciseAt(0, firstId())).toBe(false);
    expect(session.replaceExerciseAt(0, secondId())).toBe(false);
    expect(session.active.value).toEqual(before);
    expect(created.entries[0]?.exId).toBe(firstId());
  });
});

describe('repeatSession', () => {
  const savedSession: Session = {
    id: 'saved',
    name: 'Empuje anterior',
    date: '2026-09-24',
    startedAt: '2026-09-24T18:00:00.000Z',
    unit: 'kg',
    entries: [
      {
        exId: firstId(),
        sets: [
          { weight: 40, reps: 8, done: true },
          { weight: 42.5, reps: 6, done: true },
        ],
        adaptation: { recommended: { sets: [{ weight: 35, reps: 10 }, { weight: 35, reps: 10 }] } },
      },
    ],
  };

  it('inicia desde la sesión guardada y conserva cargas y reps serie a serie', () => {
    const started = session.repeatSession(savedSession, '2026-09-28');
    expect(started).toMatchObject({ name: 'Empuje anterior', dayIso: '2026-09-28' });
    expect(started?.entries[0]?.sets.map(({ weight, reps, done }) => ({ weight, reps, done }))).toEqual([
      { weight: 40, reps: 8, done: false },
      { weight: 42.5, reps: 6, done: false },
    ]);
    expect(started?.entries[0]?.adaptation?.recommended.sets).toEqual([
      { weight: 40, reps: 8 },
      { weight: 42.5, reps: 6 },
    ]);
  });

  it('devuelve null y conserva la sesión activa en vez de fingir una repetición', () => {
    const current = session.startFromPlan([{ exId: firstId() }], { name: 'En curso' });
    expect(session.repeatSession(savedSession)).toBeNull();
    expect(session.active.value?.id).toBe(current.id);
    expect(session.active.value?.name).toBe('En curso');
  });
});

describe('feedback adaptativo del resumen', () => {
  it('escribe o quita la respuesta opcional en la sesión persistida', () => {
    const saved: Session = {
      id: 'summary-feedback',
      date: '2026-09-28',
      startedAt: '2026-09-28T10:00:00.000Z',
      unit: 'kg',
      entries: [
        {
          exId: firstId(),
          adaptation: { recommended: { sets: [{ weight: 20, reps: 10 }, { weight: 20, reps: 10 }] } },
          sets: [{ weight: 20, reps: 10, done: true, setIndex: 0 }],
        },
      ],
    };
    expect(store.commitSession(saved)).toBe(true);

    session.setSavedAdaptiveFeedback(saved.id, 0, 'time');
    expect(store.sessions.value[0]?.entries[0]?.adaptation?.feedback).toBe('time');
    const persisted = JSON.parse(mem.get(store.STATE_KEY) ?? '{}') as { sessions?: Session[] };
    expect(persisted.sessions?.[0]?.entries[0]?.adaptation?.feedback).toBe('time');

    session.setSavedAdaptiveFeedback(saved.id, 0, null);
    expect(store.sessions.value[0]?.entries[0]?.adaptation?.feedback).toBeUndefined();
  });
});

describe('series: valores y tope', () => {
  it('aplicar a pendientes copia solo el peso de la primera pendiente, incluido cero', () => {
    session.startFromPlan([{ exId: firstId(), sets: 4, weight: 20 }]);
    session.editSet(0, 0, 'weight', '');
    expect(session.applyPendingWeight(0)).toBe(false);
    session.editSet(0, 0, 'weight', 0);
    session.editSet(0, 1, 'weight', 12);
    session.editSet(0, 2, 'reps', 5);
    session.setRpe(0, 3, 8);
    session.toggleSetAt(0, 1, true);
    session.stopRestTimer();
    const before = session.active.value!.entries[0].sets;
    expect(session.applyPendingWeight(0)).toBe(true);
    const after = store.readState().active!.entries[0].sets;
    expect(after.map(s => s.weight)).toEqual([0, 12, 0, 0]);
    expect(after[1]).toEqual(before[1]);
    expect(after[2].reps).toBe(5);
    expect(after[3].rpe).toBe(8);
  });

  it('las reps se acotan al escribir y no se arrastra un valor imposible', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }]);

    session.editSet(0, 0, 'reps', -3);
    expect(session.active.value?.entries[0]?.sets.map((set) => set.reps)).toEqual([0, 0]);

    session.editSet(0, 0, 'reps', 500);
    expect(session.active.value?.entries[0]?.sets.map((set) => set.reps)).toEqual([99, 99]);
  });

  it('el peso negativo se acota a 0 y el vacío se respeta', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }]);

    session.editSet(0, 0, 'weight', -20);
    expect(session.active.value?.entries[0]?.sets[0]?.weight).toBe(0);

    session.editSet(0, 0, 'weight', '');
    expect(session.active.value?.entries[0]?.sets[0]?.weight).toBe('');
  });

  it('«+ serie» se para en el tope de la rutina (12)', () => {
    session.startFromPlan([{ exId: firstId(), sets: 1 }]);
    for (let i = 0; i < 20; i += 1) session.addSet(0);
    expect(session.active.value?.entries[0]?.sets).toHaveLength(12);
  });
});

describe('addRoutineToSession', () => {
  it('añadir la misma rutina dos veces no fusiona sus pares', () => {
    const [a, b] = store.exercises.value;
    const rutina = store.addRoutine({
      name: 'Par',
      source: 'manual',
      items: [
        { exId: a?.id ?? '', sets: 2, superset: 'ss1' },
        { exId: b?.id ?? '', sets: 2, superset: 'ss1' },
      ],
    });
    session.startFromPlan([{ exId: a?.id ?? '', sets: 1 }]);

    session.addRoutineToSession(rutina.id);
    session.addRoutineToSession(rutina.id);

    const ids = session.active.value?.entries.map((entry) => entry.superset) ?? [];
    expect(ids).toHaveLength(5);
    expect(ids[0]).toBeUndefined();
    expect(ids[1]).toBe(ids[2]);
    expect(ids[3]).toBe(ids[4]);
    expect(ids[1]).not.toBe(ids[3]);
  });
});

/* ---------- cerrar la sesión: las dos comprobaciones del auto-test
   («sesión: se guarda en el historial» y «sesión: día marcado como hecho») ---------- */

describe('finishSession', () => {
  it('apila la sesión, marca el día como hecho y apaga sesión y descanso', () => {
    const creada = session.startFromPlan([{ exId: firstId(), sets: 2 }], {
      dayIso: '2026-09-28',
    });
    session.toggleSetAt(0, 0);
    /* marcar una serie arranca el descanso automático (lo comprueba el dominio) */
    expect(session.rest.value.running).toBe(true);

    const resultado = session.finishSession();

    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    const guardada = resultado.session;
    expect(guardada.date).toBe('2026-09-28');
    /* antes también estrena id al cerrar (`T.finish` → `U.uid('s')`) */
    expect(guardada.id).not.toBe(creada.id);
    expect(store.sessions.value.map((s) => s.id)).toEqual([guardada.id]);
    expect((store.readState().sessions as { id: string }[]).map((s) => s.id)).toEqual([guardada.id]);
    expect(store.schedule.value['2026-09-28']).toMatchObject({
      status: 'done',
      sessionId: guardada.id,
    });
    expect(session.active.value).toBeNull();
    expect(store.readState().active).toBeNull();
    expect(session.rest.value.running).toBe(false);
    expect(session.sessionSeconds.value).toBe(0);
  });

  it('sin ninguna serie marcada devuelve `empty` y el día no se toca', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }], { dayIso: '2026-09-28' });

    expect(session.finishSession()).toEqual({ ok: false, reason: 'empty' });

    expect(store.sessions.value).toHaveLength(0);
    expect(store.schedule.value['2026-09-28']).toBeUndefined();
    expect(session.active.value).not.toBeNull();
  });

  it('sin sesión activa devuelve `empty`', () => {
    expect(session.finishSession()).toEqual({ ok: false, reason: 'empty' });
  });

  it('si falla la persistencia devuelve `save` y mantiene sesión y descanso', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }], { dayIso: '2026-09-28' });
    session.toggleSetAt(0, 0);
    expect(session.rest.value.running).toBe(true);

    const setItem = localStorage.setItem.bind(localStorage);
    const roto = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === store.STATE_KEY) throw new Error('QuotaExceededError');
      setItem(key, value);
    });

    try {
      expect(session.finishSession()).toEqual({ ok: false, reason: 'save' });

      expect(session.active.value).not.toBeNull();
      expect(store.readState().active).not.toBeNull();
      expect(store.sessions.value).toHaveLength(0);
      expect(store.schedule.value['2026-09-28']).toBeUndefined();
      expect(session.rest.value.running).toBe(true);
    } finally {
      roto.mockRestore();
      session.stopRestTimer();
    }
  });

  it('resetAll (importar/borrar) limpia también descanso y temporizadores', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }]);
    session.toggleSetAt(0, 0);
    expect(session.rest.value.running).toBe(true);

    store.resetAll();

    expect(session.active.value).toBeNull();
    expect(session.rest.value.running).toBe(false);
    expect(session.sessionSeconds.value).toBe(0);
  });

  it('descartar la sesión no deja ni rastro en el historial', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }], { dayIso: '2026-09-28' });
    session.toggleSetAt(0, 0);

    session.discardSession();

    expect(session.active.value).toBeNull();
    expect(store.readState().active).toBeNull();
    expect(store.sessions.value).toHaveLength(0);
    expect(store.schedule.value['2026-09-28']).toBeUndefined();
    expect(session.rest.value.running).toBe(false);
  });
});

/* ---------- completar un ejercicio sin cerrar la rutina ---------- */

describe('finishEntryAt', () => {
  /** Marca todas las series de un ejercicio. */
  function markAll(index: number): void {
    const count = session.active.value?.entries[index]?.sets.length ?? 0;
    for (let j = 0; j < count; j += 1) session.toggleSetAt(index, j);
  }

  it('guarda el ejercicio aparte, lo quita de la sesión y marca el día', () => {
    const [a, b] = store.exercises.value;
    session.startFromPlan([{ exId: a?.id ?? '', sets: 2 }, { exId: b?.id ?? '', sets: 2 }], {
      dayIso: '2026-09-28',
    });
    markAll(0);

    const out = session.finishEntryAt(0);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.session.entries).toHaveLength(1);
    expect(out.remaining).toBe(1);
    /* la rutina sigue en curso con el otro ejercicio */
    expect(session.active.value?.entries.map((entry) => entry.exId)).toEqual([b?.id]);
    expect(session.active.value?.finished).toEqual([a?.id]);
    expect(store.sessions.value.map((s) => s.id)).toEqual([out.session.id]);
    /* el registro va al día en que se completó (hoy), no al que tenía la sesión */
    expect(out.session.date).toBe(today());
    expect(store.schedule.value[today()]).toMatchObject({
      status: 'done',
      sessionId: out.session.id,
    });
    /* el cierre del ejercicio cancela el descanso que arrancó al marcar */
    expect(session.rest.value.running).toBe(false);
  });

  it('al completar el último pendiente la sesión se cierra entera', () => {
    session.startFromPlan([{ exId: firstId(), sets: 1 }], { dayIso: '2026-09-28' });
    markAll(0);

    const out = session.finishEntryAt(0);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.remaining).toBe(0);
    expect(session.active.value).toBeNull();
    expect(store.readState().active).toBeNull();
    expect(store.sessions.value).toHaveLength(1);
  });

  it('sin series marcadas no guarda nada y deja la sesión intacta', () => {
    session.startFromPlan([{ exId: firstId(), sets: 2 }], { dayIso: '2026-09-28' });

    expect(session.finishEntryAt(0)).toEqual({ ok: false, reason: 'empty' });
    expect(session.active.value).not.toBeNull();
    expect(store.sessions.value).toHaveLength(0);
  });

  it('volver a añadir un ejercicio completado lo reabre (no lo quita al sincronizar)', () => {
    const [a, b] = store.exercises.value;
    session.startFromPlan([{ exId: a?.id ?? '', sets: 1 }, { exId: b?.id ?? '', sets: 1 }], {
      dayIso: '2026-09-28',
    });
    markAll(0);
    session.finishEntryAt(0);
    expect(session.active.value?.finished).toEqual([a?.id]);

    session.addExercises([a?.id ?? '']);
    expect(session.active.value?.entries.map((entry) => entry.exId)).toEqual([b?.id, a?.id]);
    expect(session.active.value?.finished).toBeUndefined();
  });
});

describe('cerrar tras otro cierre guardado del mismo entreno', () => {
  it('rehúsa ambos botones obsoletos sin escribir ni limpiar la sesión local, el descanso o la sesión nueva', () => {
    session.startFromPlan([{ exId: firstId(), weight: 15, repMin: 8, repMax: 8, sets: 1 }]);
    session.toggleSetAt(0, 0);
    const stale = session.active.value;
    const first = session.finishSession();
    expect(first.ok).toBe(true);
    if (!first.ok || !stale) throw new Error('no se preparó el cierre anterior');

    const newer = session.startFreeSession();
    session.startRestTimer(30, 'Descanso local de la otra pestaña');
    const restBefore = session.rest.value;
    const persisted = mem.get(store.STATE_KEY);
    const restPersisted = mem.get(store.currentRestKey());
    session.active.value = stale;
    session.lastFinished.value = null;
    try {
      expect(session.finishSession()).toEqual({ ok: false, reason: 'already-saved' });
      expect(session.finishEntryAt(0)).toEqual({ ok: false, reason: 'already-saved' });
      expect(mem.get(store.STATE_KEY)).toBe(persisted);
      expect(mem.get(store.currentRestKey())).toBe(restPersisted);
      expect(session.active.value).toBe(stale);
      expect(session.rest.value).toBe(restBefore);
      expect(session.lastFinished.value).toBeNull();
      expect(store.readState().active?.id).toBe(newer.id);
      expect(store.schedule.value[first.session.date]?.sessionId).toBe(first.session.id);
      expect(store.sessions.value.filter((saved) => saved.liveId === stale.id)).toEqual([first.session]);
    } finally {
      session.stopRestTimer();
    }
  });

  it('un bloque parcial del mismo liveId no veta terminar los ejercicios restantes', () => {
    const [a, b] = store.exercises.value;
    const live = session.startFromPlan([{ exId: a.id, sets: 1 }, { exId: b.id, sets: 1 }]);
    session.toggleSetAt(0, 0);
    const partial = session.finishEntryAt(0);
    expect(partial).toMatchObject({ ok: true, remaining: 1, session: { liveId: live.id, partial: true } });
    session.toggleSetAt(0, 0);
    const closed = session.finishSession();
    expect(closed).toMatchObject({ ok: true, session: { liveId: live.id } });
    expect(store.sessions.value.filter((saved) => saved.liveId === live.id)).toHaveLength(2);
    expect(store.sessions.value.filter((saved) => saved.liveId === live.id && saved.partial !== true)).toHaveLength(1);
  });

  it('una sesión nunca persistida por cuota se puede guardar cuando vuelve a haber espacio', () => {
    const blocked = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw Error('cuota'); });
    try {
      session.startFromPlan([{ exId: firstId(), sets: 1 }]);
      session.toggleSetAt(0, 0);
      expect(session.active.value?.entries[0].sets[0].done).toBe(true);
      expect(store.readState().active).toBeFalsy();
      expect(session.finishSession()).toEqual({ ok: false, reason: 'save' });
    } finally {
      blocked.mockRestore();
    }
    expect(session.finishSession()).toMatchObject({ ok: true });
    expect(store.sessions.value).toHaveLength(1);
  });

  it('un liveId igual en otro perfil no bloquea el cierre local ni mezcla los historiales', () => {
    const live = session.startFromPlan([{ exId: firstId(), sets: 1 }]);
    session.toggleSetAt(0, 0);
    const other = store.createProfile('Otro perfil sintético');
    if (!other) throw new Error('no se creó el otro perfil');
    const sample: Session = {
      id: 'qa-otro-perfil', liveId: live.id, date: today(), unit: 'kg',
      startedAt: '2026-09-24T10:00:00.000Z',
      entries: [{ exId: firstId(), sets: [{ weight: 80, reps: 8, done: true }] }],
    };
    store.writeProfileState(other.id, { ...store.defaultState(), sessions: [sample] });
    const before = store.readProfileState(other.id);
    expect(session.finishEntryAt(0)).toMatchObject({ ok: true, remaining: 0, session: { liveId: live.id } });
    expect(store.readProfileState(other.id)).toEqual(before);
    expect(store.sessions.value).toHaveLength(1);
    expect(store.sessions.value[0]?.id).not.toBe(sample.id);
  });
});

describe('ediciones de un entreno antiguo en otra pestaña', () => {
  const staleRepsEdit = () => session.editSet(0, 1, 'reps', 76);

  it('no repone una sesión ya cerrada al editar series', () => {
    const old = session.startFromPlan([{ exId: firstId(), sets: 2 }]);
    session.toggleSetAt(0, 0, true);
    const saved = {
      id: 'cerrada-en-otra-pestaña',
      liveId: old.id,
      date: old.dayIso,
      unit: old.unit,
      startedAt: old.startedAt,
      entries: [],
    } as Session;
    // Escribe sin refrescar los signals de la pestaña que conserva la sesión.
    expect(store.writeState({ ...store.readState(), active: null, sessions: [saved] })).toBe(true);
    staleRepsEdit();
    expect(store.readState().active).toBeNull();
    expect(store.readState().sessions).toMatchObject([saved]);
    expect(session.finishSession()).toEqual({ ok: false, reason: 'already-saved' });
  });

  it('no reemplaza ni descarta el entreno nuevo, ni toca el descanso guardado', () => {
    const old = session.startFromPlan([{ exId: firstId(), sets: 2 }]);
    session.toggleSetAt(0, 0, true);
    session.startRestTimer(30, 'Descanso antiguo');
    const replacement = { ...old, id: 'otro-live-id', name: 'Entreno nuevo' };
    const restKey = store.currentRestKey();
    const newRest = { endsAt: Date.now() + 90_000, total: 90, label: 'Descanso del entreno nuevo' };
    expect(store.writeState({ ...store.readState(), active: replacement })).toBe(true);
    expect(store.writeStored(restKey, newRest)).toBe(true);
    const originalState = mem.get(store.STATE_KEY);
    const originalRest = mem.get(restKey);
    staleRepsEdit();
    session.toggleSetAt(0, 1, true);
    expect(session.finishSession()).toEqual({ ok: false, reason: 'stale' });
    session.discardSession();
    expect(mem.get(store.STATE_KEY)).toBe(originalState);
    expect(mem.get(restKey)).toBe(originalRest);
    expect(session.rest.value.running).toBe(false); // apaga sólo el contador obsoleto local
  });

  it('conserva la edición en memoria tras la primera escritura fallida y recupera el guardado', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const setItem = localStorage.setItem.bind(localStorage);
    const fail = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === store.STATE_KEY) throw new Error('Cuota de prueba');
      setItem(key, value);
    });
    const started = session.startFromPlan([{ exId: firstId(), sets: 2 }]);
    try {
      staleRepsEdit();
      expect(session.active.value?.entries[0]?.sets[1]?.reps).toBe(76);
      expect(store.readState().active ?? null).toBeNull();
    } finally {
      fail.mockRestore();
      warn.mockRestore();
    }
    session.editSet(0, 1, 'weight', 15);
    expect(store.readState().active?.id).toBe(started.id);
    expect(store.readState().active?.entries[0]?.sets[1]).toMatchObject({ reps: 76, weight: 15 });
  });
});

describe('descanso automático con otras pestañas', () => {
  const begin = Date.parse('2026-12-04T09:00:00.000Z');

  it.each([
    { replacement: { endsAt: begin + 90_000, total: 90, label: 'Descanso nuevo' } },
    { replacement: null },
  ])('no escribe ni cancela desde la pestaña vieja: $replacement', async ({ replacement }) => {
    const sw = await import('@/platform/sw');
    const send = vi.spyOn(sw, 'postToSW').mockReturnValue(true);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(begin);
      session.startRestTimer(12, 'Descanso antiguo');
      const key = store.currentRestKey();
      expect(store.writeStored(key, replacement)).toBe(true);
      const persisted = mem.get(key);
      send.mockClear();

      // Antes de una transición todavía actualiza la vista, sin leer storage.
      const reads = vi.spyOn(localStorage, 'getItem');
      vi.setSystemTime(begin + 4000);
      session.loop();
      expect(session.restSeconds.value).toBe(8);
      expect(reads).not.toHaveBeenCalled();

      vi.setSystemTime(begin + 12_100);
      session.loop();
      expect(reads).toHaveBeenCalledExactlyOnceWith(key);
      expect(session.rest.value.running).toBe(false);
      expect(mem.get(key)).toBe(persisted);
      expect(send).not.toHaveBeenCalled();

      vi.setSystemTime(begin + 44_000);
      session.loop();
      expect(mem.get(key)).toBe(persisted);
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('ni el autocierre del aviso anterior borra un descanso iniciado después', async () => {
    const sw = await import('@/platform/sw');
    const send = vi.spyOn(sw, 'postToSW').mockReturnValue(true);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(begin);
      session.startRestTimer(12, 'Primer descanso');
      vi.setSystemTime(begin + 12_100);
      session.loop();
      expect(session.rest.value.doneFired).toBe(true);
      const key = store.currentRestKey();
      const replacement = { endsAt: begin + 100_000, total: 90, label: 'Nuevo mientras se veía el aviso' };
      store.writeStored(key, replacement);
      send.mockClear();
      vi.setSystemTime(begin + 44_000);
      session.loop();
      expect(session.rest.value.running).toBe(false);
      expect(store.readStored(key)).toEqual(replacement);
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('un descanso propio mantiene tics, un aviso de fin y su cierre', async () => {
    const sw = await import('@/platform/sw');
    const audio = await import('@/platform/audio');
    const notify = await import('@/platform/notify');
    const send = vi.spyOn(sw, 'postToSW').mockReturnValue(true);
    const beep = vi.spyOn(audio, 'beep').mockImplementation(() => {});
    const end = vi.spyOn(notify, 'notifyEnd').mockReturnValue(true);
    const settings = store.settings.peek();
    store.settings.value = { ...settings, notify: true, countdownTick: true };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(begin);
      session.startRestTimer(12, 'Descanso actual');
      const key = store.currentRestKey();
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'schedule-rest' }));
      send.mockClear();
      vi.setSystemTime(begin + 9000);
      session.loop();
      expect(beep.mock.calls.filter(([effect]) => effect === 'tick')).toHaveLength(1);
      expect(session.restSeconds.value).toBe(3);
      vi.setSystemTime(begin + 12_100);
      session.loop();
      expect(session.rest.value.doneFired).toBe(true);
      expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'cancel-rest' });
      vi.setSystemTime(begin + 13_000);
      session.loop();
      expect(end).toHaveBeenCalledTimes(1);
      expect(beep.mock.calls.filter(([effect]) => effect === 'end')).toHaveLength(1);
      vi.setSystemTime(begin + 44_000);
      session.loop();
      expect(session.rest.value.running).toBe(false);
      expect(mem.has(key)).toBe(false);
      expect(end).toHaveBeenCalledTimes(1);
    } finally {
      store.settings.value = settings;
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it.each(['cuota', 'sin lectura'])('mantiene el descanso local con %s', async (kind) => {
    const sw = await import('@/platform/sw');
    const audio = await import('@/platform/audio');
    const send = vi.spyOn(sw, 'postToSW').mockReturnValue(true);
    const beep = vi.spyOn(audio, 'beep').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      vi.setSystemTime(begin);
      // Deja un punto de partida conocido para simular también un primer guardado fallido.
      session.stopRestTimer();
      const key = store.currentRestKey();
      const setItem = localStorage.setItem.bind(localStorage);
      if (kind === 'cuota') {
        vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
          if (k === key) throw new Error('Cuota de prueba');
          setItem(k, v);
        });
      } else {
        const getItem = localStorage.getItem.bind(localStorage);
        vi.spyOn(localStorage, 'getItem').mockImplementation((k) => {
          if (k === key) throw new Error('Lectura no disponible');
          return getItem(k);
        });
      }
      session.startRestTimer(12, 'Descanso sólo local');
      const persisted = mem.get(key);
      send.mockClear();
      vi.setSystemTime(begin + 6000);
      session.loop();
      expect(session.restSeconds.value).toBe(6);
      vi.setSystemTime(begin + 12_100);
      session.loop();
      expect(session.rest.value.doneFired).toBe(true);
      expect(beep.mock.calls.filter(([effect]) => effect === 'end')).toHaveLength(1);
      if (kind === 'sin lectura') expect(send).not.toHaveBeenCalled();
      vi.setSystemTime(begin + 44_000);
      session.loop();
      expect(session.rest.value.running).toBe(false);
      expect(mem.get(key)).toBe(persisted);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});

describe('controles manuales del descanso visible', () => {
  const begin = Date.parse('2026-12-04T09:30:00.000Z');

  it.each([
    ['sumar', (hide: () => void) => session.addRestSeconds(15, hide)],
    ['restar', (hide: () => void) => session.subRestSeconds(15, hide)],
    ['saltar', (hide: () => void) => session.skipVisibleRest(hide)],
  ] as const)('ignora %s desde una vista vieja sin escribir o avisar globalmente', async (_label, act) => {
    const sw = await import('@/platform/sw');
    const send = vi.spyOn(sw, 'postToSW').mockReturnValue(true);
    const hide = vi.fn();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(begin);
      session.startRestTimer(45, 'Descanso de esta vista');
      const key = store.currentRestKey();
      const current = { endsAt: begin + 90_000, total: 90, label: 'Descanso de otra pestaña' };
      store.writeStored(key, current);
      send.mockClear();
      act(hide);
      expect(hide).toHaveBeenCalledTimes(1);
      expect(session.rest.value.running).toBe(false);
      expect(store.readStored(key)).toEqual(current);
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('en el descanso vigente conserva ±15 y permite extender o seguir desde Completado', async () => {
    const sw = await import('@/platform/sw');
    const send = vi.spyOn(sw, 'postToSW').mockReturnValue(true);
    const hide = vi.fn();
    const settings = store.settings.peek();
    store.settings.value = { ...settings, notify: true };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(begin);
      session.startRestTimer(45, 'Descanso de prueba');
      const key = store.currentRestKey();
      session.addRestSeconds(15, hide);
      expect(session.rest.value.endsAt).toBe(begin + 60_000);
      session.subRestSeconds(15, hide);
      expect(session.rest.value.endsAt).toBe(begin + 45_000);
      expect(hide).not.toHaveBeenCalled();
      vi.setSystemTime(begin + 46_000);
      session.loop();
      expect(session.rest.value.doneFired).toBe(true);
      send.mockClear();
      session.subRestSeconds(15, hide);
      expect(session.rest.value.doneFired).toBe(true);
      expect(send).not.toHaveBeenCalled();
      session.addRestSeconds(15, hide);
      expect(session.restSeconds.value).toBe(15);
      expect(store.readStored(key)).toMatchObject({ endsAt: begin + 61_000, total: 15 });
      expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'schedule-rest' }));
      expect(hide).not.toHaveBeenCalled();
      vi.setSystemTime(begin + 62_000);
      session.loop();
      session.skipVisibleRest(hide);
      expect(store.readStored(key)).toBeNull();
      expect(hide).toHaveBeenCalledTimes(1);
    } finally {
      store.settings.value = settings;
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('ajusta o salta en memoria si la lectura no es posible, sin escribir ni mandar mensajes', async () => {
    const sw = await import('@/platform/sw');
    const send = vi.spyOn(sw, 'postToSW').mockReturnValue(true);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      vi.setSystemTime(begin);
      session.startRestTimer(45, 'Temporizador local');
      const key = store.currentRestKey();
      const persisted = mem.get(key);
      const getItem = localStorage.getItem.bind(localStorage);
      vi.spyOn(localStorage, 'getItem').mockImplementation((k) => {
        if (k === key) throw new Error('Lectura no disponible');
        return getItem(k);
      });
      send.mockClear();
      session.addRestSeconds(15);
      expect(session.restSeconds.value).toBe(60);
      session.subRestSeconds(15);
      expect(session.restSeconds.value).toBe(45);
      session.skipVisibleRest();
      expect(session.rest.value.running).toBe(false);
      expect(mem.get(key)).toBe(persisted);
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('iniciar un descanso nuevo es una acción intencional y no depende del visible', () => {
    session.startRestTimer(20, 'Anterior');
    const key = store.currentRestKey();
    store.writeStored(key, { endsAt: Date.now() + 90_000, total: 90, label: 'Otro' });
    session.startRestTimer(60, 'Reinicio intencional');
    expect(session.rest.value.label).toBe('Reinicio intencional');
    expect(store.readStored(key)).toMatchObject({ total: 60, label: 'Reinicio intencional' });
  });
});

describe('añadir series con una unidad de sesión distinta del perfil', () => {
  it.each([
    { unit: 'kg', profileUnit: 'lb', origin: 25, rawFixed: 50, fixed: 22.68 },
    { unit: 'lb', profileUnit: 'kg', origin: 55.12, rawFixed: 22.68, fixed: 50 },
  ] as const)('mantiene $unit y adapta series y pesos prescritos desde $profileUnit', ({
    unit, profileUnit, origin, rawFixed, fixed,
  }) => {
    const [warmup, fromHistory, fromRoutine] = store.exercises.value.slice(0, 3).map((ex) => ex.id);
    store.patchSettings({ units: unit });
    const routine = store.addRoutine({
      name: 'Carga fija de la rutina',
      source: 'manual',
      items: [{ exId: fromRoutine, sets: 3, repMin: 8, repMax: 12, weight: rawFixed }],
    });
    const initialHistory: Session = {
      id: 'qa-historial-unidades',
      date: '2026-11-30',
      startedAt: '2026-11-30T10:00:00Z',
      unit,
      entries: [{ exId: fromHistory, sets: Array.from({ length: 3 }, () => ({ weight: origin, reps: 7, done: true })) }],
    };
    store.writeState({ ...store.readState(), sessions: [initialHistory] });
    store.refresh();
    session.startFromPlan([{ exId: warmup, weight: 10, repMin: 8, repMax: 8, sets: 1 }]);
    session.toggleSetAt(0, 0);
    store.patchSettings({ units: profileUnit });
    session.addExercises([fromHistory]);
    session.addRoutineToSession(routine.id);

    const active = store.readState().active;
    expect(active?.unit).toBe(unit);
    expect(active?.entries[0].sets[0]).toMatchObject({ weight: 10, done: true });
    expect(active?.entries[1].basis).toContain(' ' + unit);
    expect(active?.entries[1].sets[0].weight).toBeCloseTo(origin, 2);
    expect(active?.entries[1].adaptation?.recommended.sets[0].weight).toBeCloseTo(origin, 2);
    expect(active?.entries[2].sets[0].weight).toBeCloseTo(fixed, 2);
    expect(active?.entries[2].adaptation?.recommended.sets[0].weight).toBeCloseTo(fixed, 2);
    expect(store.findRoutine(routine.id)?.items).toEqual(routine.items);
    expect(store.findRoutine(routine.id)?.items[0].weight).toBe(rawFixed);
    expect(store.readState().sessions).toContainEqual(initialHistory);
  });

  it('convierte el incremento explícito desde libras antes de sugerir el salto en kg', () => {
    const ex = firstId();
    const last: Session = {
      id: 'qa-incremento-lb-pasa-a-kg',
      date: today(),
      startedAt: `${today()}T10:00:00Z`,
      unit: 'kg',
      entries: [{ exId: ex, sets: Array.from({ length: 4 }, () => ({ weight: 25, reps: 15, done: true })) }],
    };
    store.writeState({ ...store.readState(), sessions: [last] });
    store.refresh();
    session.startFreeSession();
    // Aislar el incremento libre. Con discos, manda el siguiente montaje.
    store.patchSettings({ units: 'lb', increment: 5, plateModes: { [ex]: 'none' } });
    session.addExercises([ex]);
    expect(store.readState().active?.entries[0].sets[0].weight).toBeCloseTo(27.27, 2);
  });
});

describe('applyLiveAdvice', () => {
  const advice = { weight: 40, reps: 9, extraRest: 15, reason: 'RPE alto' };

  async function prepare() {
    const { liveOpportunity } = await import('@/features/coach/live');
    const { activeProfileId } = await import('./profiles');
    const line: PlanLine = { exId: firstId(), sets: 3, weight: 40, reps: 10, rest: 90 };
    session.startFromPlan([line], { name: 'Fuerza' });
    session.toggleSetAt(0, 0, true);
    session.setRpe(0, 0, 10);
    const before = session.active.value!;
    const opportunity = liveOpportunity(before, 0, storeSnapshot())!;
    expect(opportunity?.setIndex).toBe(1);
    return { before, opportunity, profile: activeProfileId.value };
  }

  function storeSnapshot() {
    return { settings: store.settings.value, equipment: store.equipment.value, exercises: store.exercises.value };
  }

  it('aplica solo a la siguiente serie, conserva la prescripción y amplía el descanso de esa serie', async () => {
    const { before, opportunity, profile } = await prepare();
    const end = session.rest.value.endsAt;
    expect(session.applyLiveAdvice(opportunity, advice, profile)).toBe(true);
    const after = store.readState().active!;
    const entry = before.entries[0];
    expect(after.entries[0]).toEqual({
      ...entry,
      sets: [entry.sets[0], { ...entry.sets[1], reps: 9, suggested: false }, entry.sets[2]],
    });
    expect(after.plan).toEqual(before.plan);
    expect(session.rest.value.endsAt).toBe(end + 15000);
    expect(session.applyLiveAdvice(opportunity, advice, profile)).toBe(false);
  });

  it('rechaza un cambio de perfil, una carga inválida y una edición local de la serie', async () => {
    const { opportunity, profile } = await prepare();
    expect(session.applyLiveAdvice(opportunity, advice, 'otro')).toBe(false);
    expect(session.applyLiveAdvice(opportunity, { ...advice, weight: 120 }, profile)).toBe(false);
    session.editSet(0, 1, 'reps', 11);
    expect(session.applyLiveAdvice(opportunity, advice, profile)).toBe(false);
    expect(session.active.value?.entries[0].sets[1].reps).toBe(11);
  });

  it('acepta el consejo tras cargar una sesión antigua sin indicaciones', async () => {
    const { opportunity, profile } = await prepare();
    reloadWithoutCue();
    expect(session.applyLiveAdvice(opportunity, advice, profile)).toBe(true);
    expect(store.readState().active?.entries[0].sets[1].reps).toBe(9);
  });

  it('no pisa ediciones de la misma sesión en otra pestaña', async () => {
    const { opportunity, profile } = await prepare();
    const state = store.readState();
    state.active!.notes = 'Desde otra pestaña';
    store.writeState(state);
    expect(session.applyLiveAdvice(opportunity, advice, profile)).toBe(false);
    expect(store.readState().active?.notes).toBe('Desde otra pestaña');
  });

  it('solo amplía un descanso vigente y nunca reinicia uno vencido', async () => {
    const { opportunity, profile, before } = await prepare();
    const restOnly = { ...advice, reps: 10 };
    expect(session.canExtendLiveRest(opportunity)).toBe(true);
    expect(session.applyLiveAdvice(opportunity, restOnly, profile)).toBe(true);
    expect(session.active.value).toBe(before);
    const timer = session.rest.value;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(timer.endsAt + 1);
    try {
      expect(session.canExtendLiveRest(opportunity)).toBe(false);
      expect(session.applyLiveAdvice(opportunity, restOnly, profile)).toBe(false);
      expect(session.rest.value).toBe(timer);
    } finally {
      clock.mockRestore();
    }
  });

  it('no amplía un temporizador manual aunque coincida la etiqueta', async () => {
    const { opportunity, profile } = await prepare();
    session.startRestTimer(60, session.rest.value.label);
    const timer = session.rest.value;
    expect(session.applyLiveAdvice(opportunity, { ...advice, reps: 10 }, profile)).toBe(false);
    expect(session.applyLiveAdvice(opportunity, advice, profile)).toBe(true);
    expect(session.rest.value).toBe(timer);
  });
});

describe('sustitución durante el entrenamiento', () => {
  const options = async () => {
    const engine = await import('./replacement');
    const { activeProfileId } = await import('./profiles');
    const source = store.exercises.value.find((ex) => ex.name === 'Remo con Barra')!;
    const row = { ...source, id: 'remo-alterno', name: 'Remo alterno', equip: '' };
    const other = { ...row, id: 'dominada', name: 'Dominada' };
    store.exercises.value = [
      source, other, row,
      { ...row, id: 'ocupado', equip: source.equip },
      { ...row, id: 'vetado', allowed: false },
      { ...row, id: 'ausente', equip: 'no-disponible' },
    ];
    session.startFromPlan([{ exId: source.id, weight: 80, sets: 3 }]);
    session.setNotes(0, 'Mi nota privada');
    return { engine, profile: activeProfileId.value, current: session.active.value!, row, other };
  };

  it('filtra material y veto, y prioriza según movimiento y motivo', async () => {
    const { engine, current, row, other } = await options();
    expect(engine.replacementOptions(current, 0, 'busy')).toEqual([row, other]);
    expect(engine.replacementOptions(current, 0, 'pain')[0]).toEqual(other);
    expect(engine.applyReplacement(current, 0, 'ocupado', 'otro', 'busy')).toBe(false);
  });

  it('conserva series hechas, notas y plan. Las pendientes no heredan carga ni notas', async () => {
    const { engine, profile, current, row } = await options();
    session.toggleSetAt(0, 0, true);
    expect(engine.applyReplacement(current, 0, row.id, profile, 'variant')).toBe(false);
    const before = session.active.value!;
    expect(engine.applyReplacement(before, 0, row.id, profile, 'variant')).toBe(true);
    const after = store.readState().active!;
    expect(after.plan).toEqual(before.plan);
    expect(after.entries[0]).toEqual({ ...before.entries[0], sets: [before.entries[0].sets[0]] });
    expect(after.entries[1]).toMatchObject({ exId: row.id, notes: '', cue: '' });
    expect(after.entries[1].sets.map((set) => set.weight)).toEqual(['', '']);
    expect(session.justAdded.value).toBe(1);
    session.clearJustAdded();
  });

  it('bloquea el cambio en ambos miembros de una superserie ya iniciada', async () => {
    const { engine, current, other, row } = await options();
    session.addExercises([other.id]);
    const pair = session.active.value!.entries.map((entry) => ({ ...entry, superset: 'A' }));
    store.writeActive({ ...current, entries: pair }, current.id);
    session.toggleSetAt(0, 0, true);
    expect(engine.manualReplacementOptions(session.active.value!, 1)).toEqual([]);
    expect(session.replaceExerciseAt(0, row.id)).toBe(false);
  });

  it('limita la consulta a candidatos locales y no incluye notas privadas', async () => {
    const { engine, current, row } = await options();
    const coach = await import('./coach');
    const signal = new AbortController().signal;
    const response = (exId: string) => ({
      origin: 'model' as const, text: JSON.stringify({ exId, reason: 'Conserva el patrón' }),
      memoryAdded: [], consulted: [], creations: [], ms: 1,
    });
    const key = vi.spyOn(coach, 'hasApiKey').mockReturnValue(true);
    const run = vi.spyOn(coach, 'runCoachTask')
      .mockResolvedValueOnce(response('vetado')).mockResolvedValueOnce(response(row.id));
    try {
      expect(await engine.suggestReplacement(current, 0, 'busy', signal)).toBeNull();
      expect(await engine.suggestReplacement(current, 0, 'busy', signal)).toMatchObject({ exId: row.id });
      expect(run.mock.calls[0][1]).toMatchObject({ consultRounds: 0, history: [] });
      expect(run.mock.calls[0][1]?.userText).not.toContain('Mi nota privada');
      expect(session.active.value).toBe(current);
    } finally {
      key.mockRestore();
      run.mockRestore();
    }
  });
});

describe('montajes de superseries al iniciar', () => {
  const entries = [
    { exId: 'remo-con-barra', weight: 18, sets: 2, rest: 20 },
    { exId: 'curl-martillo', weight: 12, sets: 2, rest: 90 },
  ];
  it('respeta los pares manuales aunque utilicen el mismo kit', () => {
    const live = session.startFromPlan(entries.map((item) => ({ ...item, superset: 'ss-manual' })));
    expect(live.entries.map((e) => e.superset)).toEqual(['ss-manual', 'ss-manual']);
    expect(live.entries[0].restSec).toBe(20);
  });
  it('repetir conserva las series y los descansos de un par histórico', () => {
    const live = session.repeatSession({
      id: 'old',
      date: '2026-12-01',
      startedAt: '2026-12-01T10:00:00Z',
      endedAt: '2026-12-01T10:30:00Z',
      unit: 'kg',
      entries: entries.map((item) => ({
        exId: item.exId,
        restSec: item.rest,
        superset: 'coach-old',
        sets: [
          { weight: item.weight, reps: 8, done: true },
          { weight: item.weight - 2, reps: 9, done: true },
        ],
      })),
    })!;
    expect(live.entries.map((e) => e.superset)).toEqual(['coach-old', 'coach-old']);
    expect(live.entries[0].sets.map((s) => s.weight)).toEqual([18, 16]);
    expect(live.entries[0].restSec).toBe(20);
  });
});

it('permite registrar 120 segundos en Plancha sin cambiar el límite de las repeticiones', () => {
  session.startFromPlan([{ exId: 'plancha', sets: 2 }, { exId: 'curl-martillo', sets: 1 }]);
  session.editSet(0, 0, 'reps', 120);
  session.editSet(1, 0, 'reps', 120);
  expect(session.active.value?.entries[0].sets.map((set) => set.reps)).toEqual([120, 120]);
  expect(session.active.value?.entries[1].sets[0].reps).toBe(99);
});

describe('superseries del Coach durante la sesión', () => {
  function pair() {
    session.stopRestTimer();
    return session.startFromPlan([
      { exId: 'curl-martillo', sets: 3, weight: 12, superset: 'coach-live', rest: 20 },
      { exId: 'press-de-piso-con-mancuernas', sets: 3, weight: 12, superset: 'coach-live', rest: 90 },
    ]);
  }

  it('aplicar el peso pendiente recupera un montaje compatible de la pareja', () => {
    pair();
    session.editSet(0, 1, 'weight', 12.8);
    expect(session.applyPendingWeight(0)).toBe(true);
    const saved = store.readState().active!;
    expect(saved.entries[0].sets.map(set => set.weight)).toEqual([12, 12, 12]);
    expect(saved.entries.every(entry => entry.superset === 'coach-live')).toBe(true);
  });

  it('reutiliza el par y al elegir otra carga conserva lo registrado y restaura el descanso', () => {
    const live = pair();
    expect(live.entries[0].superset).toBe('coach-live');
    session.toggleSetAt(0, 0, true);
    expect(session.rest.value.running).toBe(false);
    session.applyPlateWeight(0, 12.8);
    const saved = store.readState().active!;
    expect(saved.entries[0].sets.map(set => set.weight)).toEqual([12, 12.8, 12.8]);
    expect(saved.entries[1].sets.map(set => set.weight)).toEqual([12, 12, 12]);
    expect(saved.entries.every(e => !e.superset)).toBe(true);
    expect(saved.plan?.every(item => !item.superset)).toBe(true);
    expect(saved.entries[0].restSec).toBeGreaterThan(30);
    expect(live.entries[0].superset).toBe('coach-live');
  });

  it('permite corregir una edición a mano y comprueba la compatibilidad al marcar', () => {
    pair();
    session.editSet(0, 0, 'weight', 12.8);
    session.editSet(0, 0, 'weight', 12);
    session.toggleSetAt(0, 0, true);
    expect(session.active.value?.entries[0].superset).toBe('coach-live');
    session.editSet(1, 0, 'weight', 9.77);
    session.toggleSetAt(1, 0, true);
    expect(session.active.value?.entries.every(e => !e.superset)).toBe(true);
    expect(session.active.value?.entries[1].sets[0].done).toBe(true);
    session.stopRestTimer();
  });

  it('comprueba el inventario actual aunque cambie con la sesión abierta', () => {
    pair();
    store.patchSettings({ plates: [] });
    session.toggleSetAt(0, 0, true);
    expect(session.active.value?.entries.every(e => !e.superset)).toBe(true);
    expect(session.rest.value.total).toBeGreaterThan(30);
    session.stopRestTimer();
  });

  it('conserva el mango de hierro para B hasta cerrar la última ronda', () => {
    const pull = store.exercises.value.find(ex => ex.name === 'Pull Over')!;
    store.patchSettings({ bars: { ...store.settings.value.bars, spareIron: true } });
    const live = session.startFromPlan([
      { exId: 'remo-con-barra', sets: 1, weight: 18, superset: 'coach-last', rest: 20 },
      { exId: pull.id, sets: 1, weight: 6, superset: 'coach-last', rest: 90 },
    ]);
    expect(livePair(live, 1)?.resolve()?.mounts[1].kind).toBe('iron');
    session.toggleSetAt(0, 0, true);
    const last = livePair(session.active.value!, 1);
    expect(last?.resolve()?.mounts[1].kind).toBe('iron');
    expect(last?.resolve(6, 'db1', { ...store.settings.value.bars, spareIron: false })).toBeNull();
    session.toggleSetAt(1, 0, true);
    expect(livePair(session.active.value!, 1)).toBeNull();
    expect(session.active.value?.entries[0].superset).toBe('coach-last');
  });

  it('separa solo el bloque elegido, sin cambiar cargas', () => {
    const live = pair();
    session.separatePair(1);
    expect(session.active.value?.entries[0].superset).toBeUndefined();
    expect(session.active.value?.entries.map(e => e.sets)).toEqual(live.entries.map(e => e.sets));
  });
});
