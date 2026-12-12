import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, today } from '@/domain/dates';
import type { GenOpts } from '@/features/coach/client';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => mem.set(k, v),
  removeItem: (k: string) => mem.delete(k),
});
const store = await import('./store');
const { captureAction, currentFocus, removeFocus } = await import('./coach-actions');
const { runCoachTask } = await import('./coach');
const { activeProfileId } = await import('./profiles');
const date = today();
const to = addDays(date, 1);
const focus = { type: 'focus', group: 'hombros', weeks: 6 };
const move = { type: 'move', moves: [{ from: date, to }] };
const preview = (data: object) => captureAction()(JSON.stringify(data));
const workout = { status: 'planned', title: 'Sesión A', plan: [{ exId: 'press' }] };

beforeEach(() => {
  mem.clear();
  store.writeState(store.defaultState());
  store.refresh();
  store.patchSettings({
    ai: {
      ...store.settings.value.ai,
      apiKey: 'mock',
      shareMemory: true,
      shareTrainingHistory: true,
    },
  });
});

describe('Acciones del chat', () => {
  it('una respuesta no escribe por sí sola, exige confirmación y caduca a las seis semanas', async () => {
    const generateFn = vi.fn((_opts: GenOpts) =>
      Promise.resolve({
        text: '```accion\n' + JSON.stringify(focus) + '\n```',
        ms: 1,
        model: 'mock',
      }),
    );
    const out = await runCoachTask(
      'chat',
      { interactiveActions: true, userText: 'Prioriza hombros seis semanas' },
      { generateFn },
    );
    expect(generateFn.mock.calls[0][0].system).toContain('"type":"focus"');
    expect(currentFocus()).toBe('');
    expect(out.actionPreview?.confirm()).toBe(true);
    expect(out.actionPreview?.confirm()).toBe(false);
    store.refresh();
    expect(currentFocus(addDays(date, 41))).toContain('Hombros');
    expect(currentFocus(addDays(date, 42))).toBe('');
    await runCoachTask('chat', { userText: 'Consulta auxiliar' }, { generateFn });
    expect(generateFn.mock.calls[1][0].system).not.toContain('"type":"focus"');
    expect(generateFn.mock.calls[1][0].system).toContain('Prioridad temporal confirmada');
    store.patchSettings({ ai: { ...store.settings.value.ai, shareMemory: false } });
    await runCoachTask('chat', { interactiveActions: true, userText: 'Hola' }, { generateFn });
    expect(generateFn.mock.calls[2][0].system).not.toContain('Prioridad temporal confirmada');
    expect(preview(focus)).toBeNull();
    expect(removeFocus()).toBe(true);
    store.refresh();
    expect(currentFocus()).toBe('');
  });

  it('intercambia descanso simple y entrenamiento en una sola escritura', () => {
    store.setDay(date, workout);
    store.setDay(to, { status: 'rest' });
    const proposal = preview(move)!;
    expect(proposal.lines.join(' ')).toContain('descanso');
    expect(store.schedule.value[date]).toEqual(workout);
    expect(proposal.confirm()).toBe(true);
    store.refresh();
    expect(store.schedule.value[to]).toEqual(workout);
    expect(store.schedule.value[date]).toEqual({ status: 'rest' });
  });

  it('rechaza datos inválidos, días ocupados, pasados, ya hechos y permisos revocados', () => {
    store.setDay(date, workout);
    for (const target of ['ayer', addDays(date, -1), addDays(date, 14), date]) {
      expect(preview({ ...move, moves: [{ from: date, to: target }] })).toBeNull();
    }
    for (const day of [workout, { status: 'done' }, { status: 'rest', sessionId: 's' }]) {
      store.setDay(to, day);
      expect(preview(move)).toBeNull();
      store.clearDay(to);
    }
    const proposal = preview(move)!;
    store.patchSettings({ ai: { ...store.settings.value.ai, shareTrainingHistory: false } });
    expect(proposal.confirm()).toBe(false);
    expect(preview(move)).toBeNull();
    expect(preview({ ...focus, weeks: -1 })).toBeNull();
    expect(preview({ ...focus, group: 'desconocido' })).toBeNull();
  });

  it('protege sesiones activas y registradas aunque falte la marca del calendario', () => {
    store.setDay(date, workout);
    const state = store.readState();
    state.active = {
      id: 'a',
      dayIso: to,
      routineId: null,
      name: 'Sesión',
      entries: [],
      unit: 'kg',
      startedAt: to,
      notes: '',
      source: 'manual',
    };
    store.writeState(state);
    store.refresh();
    expect(preview(move)).toBeNull();
    state.active = null;
    state.sessions = [{ id: 's', date: to, startedAt: to, unit: 'kg', entries: [] }];
    store.writeState(state);
    store.refresh();
    expect(preview(move)).toBeNull();
  });

  it('descarta cambios durante la consulta o después de la vista previa y al cambiar de perfil', () => {
    store.setDay(date, workout);
    const parse = captureAction();
    const proposal = preview(move)!;
    store.setDay(date, { title: 'Actualizado' });
    expect(parse(JSON.stringify(move))).toBeNull();
    expect(proposal.confirm()).toBe(false);
    const second = preview(move)!;
    const profile = activeProfileId.value;
    try {
      activeProfileId.value = 'otro';
      expect(second.confirm()).toBe(false);
    } finally {
      activeProfileId.value = profile;
    }
  });

  it('sustituye solo ejercicios disponibles sin transferir cargas ni consejos', () => {
    const [from, to] = store.exercises.value;
    store.saveExercise({ ...to, allowed: true, equip: '' });
    store.addRoutine({
      name: 'A',
      items: [{ exId: from.id, weight: 60, notes: 'barra', sets: 4 }],
    });
    const action = { type: 'swap', routine: 'A', changes: [{ from: from.name, to: to.name }] };
    expect(preview({ ...action, routine: 'B' })).toBeNull();
    expect(preview(action)?.confirm()).toBe(true);
    store.refresh();
    expect(store.routines.value[0].items[0]).toMatchObject({
      exId: to.id,
      weight: null,
      notes: '',
      sets: 4,
    });
    store.setExerciseAllowed(from.id, false);
    expect(preview({ ...action, changes: [{ from: to.name, to: from.name }] })).toBeNull();
  });
});
