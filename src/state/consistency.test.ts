import { expect, it, vi } from 'vitest';
import { addDays, startOfWeek, today } from '@/domain/dates';

const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, String(value)),
  removeItem: (key: string) => memory.delete(key),
  key: (index: number) => [...memory.keys()][index] ?? null,
  get length() {
    return memory.size;
  },
});

const store = await import('./store');
const { activeProfileId } = await import('./profiles');
const { consistency, setPaused } = await import('./consistency');

it('guarda metas y pausas en el perfil y las restaura al volver', () => {
  const id = activeProfileId.value;
  const date = today();
  const state = store.defaultState();
  state.settings.daysPerWeek = 1;
  state.sessions = [
    {
      id: 'sesion',
      startedAt: date,
      date,
      unit: 'kg',
      entries: [{ exId: 'remo', sets: [{ done: true, reps: 5, weight: null }] }],
    },
  ];
  store.writeState(state);
  store.refresh();
  store.setSettingsPath('daysPerWeek', 3);
  setPaused(true);
  store.refresh();
  expect(consistency()).toMatchObject({ goal: 1, current: 1, paused: true });
  expect(consistency(addDays(startOfWeek(date), 7))).toMatchObject({
    goal: 3,
    current: 1,
    paused: true,
  });
  expect(store.createAndSwitchProfile('Nuevo').ok).toBe(true);
  store.refresh();
  expect(consistency()).toMatchObject({ paused: false, current: 0 });
  expect(store.switchProfile(id)).toBe(true);
  store.refresh();
  expect(consistency()).toMatchObject({ paused: true, current: 1, goal: 1 });
  setPaused(false);
  store.refresh();
  expect(consistency().paused).toBe(false);
});
