/** Reloj visual de una serie; no inicia el descanso ni guarda la serie. */
export interface HoldClock {
  leftMs: number;
  until: number | null;
}

export function newHoldClock(seconds: number): HoldClock {
  return {
    leftMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) * 1000 : 0,
    until: null,
  };
}

/** Recalcula por hora de fin, aunque el navegador haya pausado los eventos. */
export function readHold(clock: HoldClock, now: number): HoldClock {
  if (clock.until === null) return clock;
  const leftMs = Math.max(0, Math.min(clock.leftMs, clock.until - now));
  return { leftMs, until: leftMs > 0 ? clock.until : null };
}

export function toggleHold(clock: HoldClock, now: number): HoldClock {
  if (clock.until !== null) return { ...readHold(clock, now), until: null };
  return clock.leftMs > 0 ? { ...clock, until: now + clock.leftMs } : clock;
}

/** Las sesiones antiguas también guardan el texto de la recomendación en reps. */
export function timedBasis(basis: string): string {
  return basis.replace(/\breps?\b/g, 's').replace(/\brepeticiones\b/g, 'segundos');
}
