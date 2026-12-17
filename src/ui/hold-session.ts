import { effect, signal } from '@preact/signals';

import type { ActiveSet } from '@/domain/types';
import { beep, ensureAudio, vibrate } from '@/platform/audio';
import { activeProfileId } from '@/state/profiles';
import { active, rest, restSeconds } from '@/state/session';
import { settings } from '@/state/store';
import { newHoldClock, readHold, toggleHold, type HoldClock } from './hold-clock';

export interface HoldTarget {
  sessionId: string;
  entryIndex: number;
  index: number;
  seconds: number;
}

interface RunningHold extends HoldTarget {
  profile: string;
  exId: string;
  sets: readonly ActiveSet[];
  clock: HoldClock;
}

// Una sola cuenta por pestaña. Su vida está ligada a la serie, no a la ruta.
// No se guarda en el perfil ni se comparte entre dispositivos.
const current = signal<RunningHold | null>(null);

export function clockFor(target: HoldTarget): HoldClock {
  const timer = current.value;
  return timer &&
    timer.sessionId === target.sessionId &&
    timer.entryIndex === target.entryIndex &&
    timer.index === target.index &&
    timer.seconds === target.seconds
    ? timer.clock
    : newHoldClock(target.seconds);
}

export function resetHold(target: HoldTarget): void {
  if (clockFor(target) === current.peek()?.clock) current.value = null;
}

export function toggleSeriesClock(target: HoldTarget): void {
  const session = active.peek();
  const entry = session?.entries[target.entryIndex];
  const set = entry?.sets[target.index];
  if (
    !session ||
    session.id !== target.sessionId ||
    !entry ||
    !set ||
    set.done ||
    set.reps !== target.seconds ||
    target.seconds <= 0
  )
    return;
  const before = clockFor(target);
  const clock = toggleHold(before.leftMs ? before : newHoldClock(target.seconds), Date.now());
  if (clock.until && settings.peek().sound) ensureAudio();
  current.value = {
    ...target,
    profile: activeProfileId.peek(),
    exId: entry.exId,
    sets: entry.sets,
    clock,
  };
}

// Cancelar antes de que una sustitución, una serie borrada o un cambio de perfil
// pueda heredar el reloj. Editar el peso conserva el tiempo restante.
effect(() => {
  const timer = current.value;
  if (!timer) return;
  const session = active.value;
  const entry = session?.entries[timer.entryIndex];
  const set = entry?.sets[timer.index];
  if (
    timer.profile !== activeProfileId.value ||
    session?.id !== timer.sessionId ||
    entry?.exId !== timer.exId ||
    (entry.sets.length < timer.sets.length && set !== timer.sets[timer.index]) ||
    !set ||
    set.done ||
    set.reps !== timer.seconds ||
    (rest.value.running && restSeconds.value > 0)
  ) {
    current.value = null;
    return;
  }
  // Añadir o quitar series posteriores conserva la cuenta y actualiza la referencia.
  if (entry.sets !== timer.sets) {
    current.value = { ...timer, sets: entry.sets };
    return;
  }
  if (timer.clock.until === null) return;
  const tick = () => {
    if (current.peek() !== timer) return;
    const clock = readHold(timer.clock, Date.now());
    current.value = { ...timer, clock };
    if (clock.leftMs === 0) {
      const prefs = settings.peek();
      if (prefs.sound) beep('done', prefs);
      if (prefs.vibrate) vibrate([140, 80, 140]);
    }
  };
  const left = timer.clock.until - Date.now();
  const id = setTimeout(tick, left > 0 ? (left % 1000 || 1000) + 1 : 0);
  document.addEventListener('visibilitychange', tick);
  return () => {
    clearTimeout(id);
    document.removeEventListener('visibilitychange', tick);
  };
});
