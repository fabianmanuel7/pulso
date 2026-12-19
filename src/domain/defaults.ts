/** Valores por defecto de ajustes e inventario. */
import { DEFAULT_COACH_MODEL } from './catalog';
import type { BarWeights, PlateStock, Settings } from './types';

/**
 * Inventario por defecto en DISCOS sueltos: 8 de 3 kg (4 por lado), 4 de 2,5 kg,
 * 4 de 1,25 kg y 4 de cada medida en libras.
 */
export const PLATES_DEFAULT: readonly PlateStock[] = [
  { w: 3, unit: 'kg', discs: 8, on: true },
  { w: 2.5, unit: 'kg', discs: 4, on: true },
  { w: 1.25, unit: 'kg', discs: 4, on: true },
  { w: 5, unit: 'lb', discs: 4, on: true },
  { w: 2.5, unit: 'lb', discs: 4, on: true },
];

/** Barra de plástico: pesa 0 kg, todo el peso lo ponen los discos. */
export const BARS_DEFAULT: BarWeights = { olimpica: 0, ez: 0, mancuerna: 0 };

export const DEFAULT_SETTINGS: Settings = {
  name: '',
  level: 'intermedio',
  goal: 'hipertrofia',
  daysPerWeek: 4,
  theme: 'amoled',
  accent: '#c1ff36',
  units: 'kg',
  restDefault: 90,
  autoRest: true,
  supersets: true,
  sound: true,
  volume: 0.6,
  vibrate: true,
  notify: true,
  keepAwake: true,
  increment: 2.5,
  showRpe: false,
  showExerciseCue: false,
  showExerciseRest: false,
  simpleWorkoutMode: false,
  countdownTick: true,
  plates: [...PLATES_DEFAULT],
  bars: { ...BARS_DEFAULT },
  plateModes: {},
  ai: {
    apiKey: '',
    model: DEFAULT_COACH_MODEL,
    thinkingLevel: 'low',
    includeThoughts: true,
    maxTokens: 4096,
    timeoutSec: 0,
    systemPrompt: '',
    memory: '',
  },
};
