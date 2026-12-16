import { describe, expect, it } from 'vitest';
import { newHoldClock, readHold, timedBasis, toggleHold } from './hold-clock';

describe('reloj de una serie isométrica', () => {
  it('conserva fracciones al pausar y no cuenta el tiempo en pausa', () => {
    const start = toggleHold(newHoldClock(45), 1000);
    const paused = toggleHold(start, 12250);
    expect(paused).toEqual({ leftMs: 33750, until: null });
    expect(readHold(paused, 55000)).toBe(paused);
    expect(toggleHold(paused, 57000).until).toBe(90750);
  });

  it('al volver de segundo plano termina sin reiniciar ni pasar de cero', () => {
    const start = toggleHold(newHoldClock(30), 100);
    expect(readHold(start, 10).leftMs).toBe(30000);
    expect(readHold(start, 45000)).toEqual({ leftMs: 0, until: null });
    expect(toggleHold(start, 30100)).toEqual({ leftMs: 0, until: null });
  });

  it('ignora objetivos vacíos o que no sean válidos', () => {
    for (const input of [0, -4, NaN, Infinity]) {
      expect(toggleHold(newHoldClock(input), 1)).toEqual({ leftMs: 0, until: null });
    }
  });

  it('etiqueta los segundos de una recomendación sin reescribir el plan', () => {
    expect(timedBasis('Repite 40 reps con 2 kg.')).toBe('Repite 40 s con 2 kg.');
    expect(timedBasis('Repetición de 3 de dic')).toBe('Repetición de 3 de dic');
  });
});
