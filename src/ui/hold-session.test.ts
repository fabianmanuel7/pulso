import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beep, vibrate } from '@/platform/audio';
import { active, settings } from '@/state/store';
import { activeProfileId } from '@/state/profiles';
import { addSet, editSetField, removeSet, setSet, startSession } from '@/domain/session';
import { seedExercises } from '@/domain/seed';
import { clockFor, resetHold, toggleSeriesClock } from './hold-session';

vi.mock('@/platform/audio', () => ({ beep: vi.fn(), ensureAudio: vi.fn(), vibrate: vi.fn() }));

const series = { sessionId: 'test', entryIndex: 0, index: 0, seconds: 45 };
const profile = activeProfileId.peek();
const original = settings.peek();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', new EventTarget());
  const workout = startSession({
    exIds: ['plancha'],
    exercises: seedExercises(),
    unit: 'kg',
    suggest: () => ({ weight: 0, reps: 45, basis: '', kg: 0, weightAvailable: false }),
  });
  active.value = { ...workout, id: series.sessionId };
  settings.value = { ...original, sound: true, vibrate: true };
});

afterEach(() => {
  active.value = null;
  settings.value = original;
  activeProfileId.value = profile;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('reloj de la sesión independiente de la vista', () => {
  it('mantiene la hora de fin al editar el peso y avisa una vez sin marcar la serie', () => {
    toggleSeriesClock(series);
    vi.advanceTimersByTime(6200);
    active.value = editSetField(active.value!, 0, 0, 'weight', 5);
    expect(Math.ceil(clockFor(series).leftMs / 1000)).toBe(39);
    vi.advanceTimersByTime(40000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(beep).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(clockFor(series).leftMs).toBe(0);
    expect(active.value.entries[0].sets[0]).toMatchObject({ done: false, weight: 5 });
  });

  it('lee los ajustes actuales al completar y permite repetir y reiniciar', () => {
    toggleSeriesClock(series);
    settings.value = { ...original, sound: false, vibrate: false };
    vi.advanceTimersByTime(46000);
    expect(beep).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
    toggleSeriesClock(series);
    vi.advanceTimersByTime(2200);
    toggleSeriesClock(series);
    vi.advanceTimersByTime(60000);
    expect(clockFor(series)).toEqual({ leftMs: 42800, until: null });
    resetHold(series);
    expect(clockFor(series)).toEqual({ leftMs: 45000, until: null });
  });

  it('conserva el reloj al quitar otra serie pero no lo transfiere a una idéntica', () => {
    toggleSeriesClock(series);
    active.value = addSet(active.value!, 0);
    active.value = removeSet(active.value, 0, 1);
    vi.advanceTimersByTime(3200);
    expect(Math.ceil(clockFor(series).leftMs / 1000)).toBe(42);
    active.value = addSet(active.value, 0);
    active.value = removeSet(active.value, 0, 0);
    expect(clockFor(series).until).toBeNull();
  });

  it.each(['perfil', 'fin', 'serie hecha', 'borrado', 'duración'])(
    'cancela el aviso al cambiar %s',
    (cause) => {
      toggleSeriesClock(series);
      if (cause === 'perfil') activeProfileId.value = 'otro';
      if (cause === 'fin') active.value = null;
      if (cause === 'serie hecha') active.value = setSet(active.value!, 0, 0, { done: true });
      if (cause === 'borrado') active.value = removeSet(active.value!, 0, 0);
      if (cause === 'duración') active.value = setSet(active.value!, 0, 0, { reps: 30 });
      vi.advanceTimersByTime(50000);
      expect(clockFor(series).until).toBeNull();
      expect(beep).not.toHaveBeenCalled();
      expect(vibrate).not.toHaveBeenCalled();
    },
  );
});
