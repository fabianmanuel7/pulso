/**
 * Calculadora de discos — **núcleo puro**.
 *
 * No hay estado global escondido: el inventario, el modo y el peso del mango
 * entran como parámetros y la solución sale como dato. Eso permite probarlo
 * entero con Vitest.
 *
 * El mismo inventario NO rinde igual en todo, y por eso existen los "huecos":
 *
 *   barra         2 huecos (lados)       total = barra + 2·Σ(por lado)
 *   1 mancuerna   2 huecos (extremos)    total = mango + 2·Σ(por extremo)
 *   2 mancuernas  4 huecos (2 c/u)       total = mango + 2·Σ(por extremo en cada una)
 *   sin discos    0 huecos               máquina o mancuerna fija
 *
 * El inventario se cuenta en **discos sueltos** (`PlateStock.discs`, enteros ≥ 0;
 * un número impar sobra uno en el reparto simétrico) y cada medida reparte sus
 * discos entre los huecos: `cap = floor(discos / huecos)`. Con 16 discos de 3 kg la
 * barra admite 8 por lado, una mancuerna 8 por extremo y con dos mancuernas 4 por
 * extremo en cada una. El reparto es siempre SIMÉTRICO y se enumeran todas las
 * sumas alcanzables para quedarse con la más cercana al peso pedido: nunca
 * propone discos que no tengas ni un peso inalcanzable.
 */
import { UNILATERAL_RX } from './match';
import { int, num, round, sum } from './num';
import { fromKg, toKg } from './units';
import type { Exercise, BarType, BarWeights, PlateModeKey, PlateStock, Unit } from './types';

/* ---------- normalización del formato (entrada única) ---------- */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Normaliza una fila del inventario al formato en unidades.
 *
 * Reglas, en este orden:
 *
 * 1. `w` y `discs` numéricos ⇒ fila válida.
 * 2. Sin `w` numérico o sin `discs` numérico ⇒ la fila se descarta (una fila
 *    ilegible no llena el editor a medias ni le inventa un inventario).
 *
 * Es **idempotente** y no muta la entrada.
 */
export function normalizePlate(raw: unknown): PlateStock | null {
  const p = asRecord(raw);
  if (!p) return null;
  if (typeof p.w !== 'number' || !Number.isFinite(p.w)) return null;
  if (typeof p.discs !== 'number' || !Number.isFinite(p.discs)) return null;
  const discs = Math.max(0, Math.trunc(p.discs));
  return {
    w: Math.max(0, p.w),
    unit: p.unit === 'lb' ? 'lb' : 'kg',
    discs,
    on: p.on !== false,
  };
}

/**
 * Lista entera de placas en formato nuevo. Lo que no sea array (o lo que quede
 * vacío tras descartar filas ilegibles) devuelve `[]`.
 */
export function normalizePlates(value: unknown): PlateStock[] {
  if (!Array.isArray(value)) return [];
  const out: PlateStock[] = [];
  for (const raw of value) {
    const row = normalizePlate(raw);
    if (row) out.push(row);
  }
  return out;
}

export interface PlateItem {
  /** peso real en kg (los discos en lb se convierten) */
  kg: number;
  /** discos de esa medida disponibles (enteros, pueden ser impares) */
  discs: number;
  /** medida original, tal como la escribió el usuario */
  srcW: number;
  srcUnit: Unit;
}

export interface PlateCap {
  item: PlateItem;
  /** discos de esa medida que caben en UN hueco */
  cap: number;
}

/** Un grupo del reparto: "n discos de esta medida" en cada hueco. */
export interface PlateGroup {
  kg: number;
  n: number;
  srcW: number;
  srcUnit: Unit;
}

/** Cuántos discos de cada medida se usan de verdad (el mismo reparto va en varios huecos). */
export interface PlateUsage {
  kg: number;
  srcW: number;
  srcUnit: Unit;
  used: number;
  have: number;
}

export interface PlateModeSpec {
  key: PlateModeKey;
  label: string;
  hint: string;
  /** huecos donde entra un disco (0 = no lleva discos) */
  places: number;
  /** cómo se llama un hueco en la UI: lado / extremo */
  per: string;
  /** contra qué peso base se mide: barra o mango de mancuerna */
  handle: 'olimpica' | 'mancuerna' | null;
  /** icono del catálogo (`ui/icons.ts`) con el que se pinta el modo */
  icon: string;
}

export const PLATE_MODES: Record<PlateModeKey, PlateModeSpec> = {
  bar: {
    key: 'bar',
    label: 'Barra',
    hint: 'un disco por lado',
    places: 2,
    per: 'lado',
    handle: 'olimpica',
    icon: 'load-bar',
  },
  db1: {
    key: 'db1',
    label: '1 mancuerna',
    hint: 'unilateral · un disco por extremo',
    places: 2,
    per: 'extremo',
    handle: 'mancuerna',
    icon: 'load-db1',
  },
  db2: {
    key: 'db2',
    label: '2 mancuernas',
    hint: 'los mismos discos en cada mancuerna',
    places: 4,
    per: 'extremo',
    handle: 'mancuerna',
    icon: 'load-db2',
  },
  none: {
    key: 'none',
    label: 'Sin discos',
    hint: 'máquina o mancuerna fija',
    places: 0,
    per: '',
    handle: null,
    icon: 'load-none',
  },
};

export const PLATE_MODE_KEYS: readonly PlateModeKey[] = ['bar', 'db1', 'db2', 'none'];

export function isPlateMode(v: unknown): v is PlateModeKey {
  return typeof v === 'string' && Object.hasOwn(PLATE_MODES, v);
}

/** Nunca devuelve `undefined`: si el modo guardado no existe, cae a barra. */
export function modeSpec(mode?: string | null): PlateModeSpec {
  return isPlateMode(mode) ? PLATE_MODES[mode] : PLATE_MODES.bar;
}

export interface PlateSolution {
  mode: PlateModeKey;
  places: number;
  per: string;
  handleKg: number;
  targetKg: number;
  /** reparto por hueco, de más pesado a más ligero */
  perHole: PlateGroup[];
  discsPerHole: number;
  /** discos reales que hay que poner: por hueco × huecos */
  discsTotal: number;
  /** kg de discos en cada hueco */
  sideKg: number;
  achieveKg: number;
  diffKg: number;
  exact: boolean;
  maxKg: number;
  nearbyKg: number[];
  belowKg: number | null;
  aboveKg: number | null;
  usage: PlateUsage[];
  noPlates: boolean;
}

/**
 * Inventario utilizable, ya en kg y ordenado de más pesado a más ligero.
 *
 * Las filas repetidas con la misma medida y unidad se **agregan** en una sola
 * entrada (sumando sus discos): si no, el solver podía contar la misma medida dos
 * veces y `perHole`/`usage` la pintaban duplicada con la mitad del inventario en
 * cada fila.
 */
export function inventory(plates?: readonly PlateStock[] | null): PlateItem[] {
  const merged = new Map<string, PlateItem>();
  for (const p of plates ?? []) {
    if (!p || p.on === false) continue;
    const discs = int(p.discs, 1);
    if (discs <= 0) continue;
    const srcW = num(p.w);
    const srcUnit = p.unit ?? 'kg';
    const kg = toKg(srcW, srcUnit);
    if (!(kg > 0)) continue;
    const key = `${srcUnit}:${srcW}`;
    const prev = merged.get(key);
    if (prev) prev.discs += discs;
    else merged.set(key, { kg, discs, srcW, srcUnit });
  }
  return [...merged.values()].sort((a, b) => b.kg - a.kg);
}

/** Discos de cada medida que caben en UN hueco: `floor(discos / huecos)`. */
export function capsFor(items: readonly PlateItem[], mode?: string | null): PlateCap[] {
  const places = Math.max(1, modeSpec(mode).places);
  return items.map((item) => ({ item, cap: Math.max(0, Math.floor(item.discs / places)) }));
}

export interface SolveOpts {
  plates?: readonly PlateStock[] | null;
  bars?: BarWeights | null;
  mode?: string | null;
  /** unidad en la que viene el peso pedido */
  unit?: Unit;
  /** peso del mango/barra a mano (manda sobre `bars`) */
  handleKg?: number;
  /** barra elegida en el desplegable */
  barKey?: BarType;
}

export function barType(bars?: BarWeights | null, ez = false): BarType {
  return ez ? 'ez' : (bars?.barType ?? (bars?.olimpica ? 'olimpica' : 'auto'));
}

/** Las preferencias de una entrada no cambian el resto de ejercicios. */
export function exerciseBars(
  bars: BarWeights,
  exercise?: Pick<Exercise, 'id' | 'name' | 'equip'>,
): BarWeights {
  if (!exercise) return bars;
  const override = bars.byExercise?.[exercise.id];
  const ez = /barra_ez|\bez\b/i.test(exercise.equip + ' ' + exercise.name);
  return {
    ...bars,
    barType: override?.barType ?? barType(bars, ez),
    iron: override?.iron ?? bars.iron,
  };
}

/** No depende del último montaje: dos ejercicios de una superserie deben dar
 * la misma distribución al abrirlos en cualquier orden. */
export function barMount(key: BarType, discs: number, bars: BarWeights, name = '') {
  const limit = endCapacity(bars);
  const layout = key === 'auto' ? (discs > limit ? 'interior' : 'kit') : key;
  // En press, remo y agarres mantenemos libre todo el interior posible.
  const outer =
    layout !== 'interior'
      ? discs
      : key === 'auto' && /press|remo|agarre/i.test(name)
        ? limit
        : Math.ceil(discs / 2);
  return { layout, outer };
}

export function endCapacity(bars?: BarWeights | null): number {
  return Math.min(20, Math.max(1, int(bars?.capacity, 4)));
}

export function discLimit(spec: PlateModeSpec, opts: SolveOpts): number {
  if (!opts.bars && !opts.barKey) return Infinity;
  const key = opts.barKey ?? barType(opts.bars);
  if (spec.key === 'bar' && (key === 'olimpica' || key === 'ez')) return Infinity;
  return (
    endCapacity(opts.bars) * (spec.key === 'bar' && (key === 'interior' || key === 'auto') ? 2 : 1)
  );
}

export function handleKgFor(spec: PlateModeSpec, opts: SolveOpts = {}): number {
  if (!spec.handle) return 0;
  if (opts.handleKg !== undefined) return num(opts.handleKg, 0);
  const bars = opts.bars ?? undefined;
  if (spec.key === 'bar') {
    const key = opts.barKey ?? barType(bars);
    if (key === 'kit' || key === 'interior' || key === 'auto')
      return 2 * num(bars?.mancuerna) + num(bars?.conector);
    return num(bars?.[key]);
  }
  if (spec.key === 'db1' && bars?.iron) return num(bars.hierro);
  return num(bars?.mancuerna, 0);
}

/**
 * Todas las sumas alcanzables en un hueco y con qué discos se consiguen.
 * Las claves van en microgramos (enteros) para no arrastrar errores de coma flotante
 * al mezclar discos de kg y lb. Si una suma se logra con menos discos, se queda
 * con ese reparto.
 */
function enumerateSums(caps: readonly PlateCap[], limit: number): Map<number, number[]> {
  let maps = new Map<number, number[]>([[0, caps.map(() => 0)]]);
  caps.forEach((cap, idx) => {
    const next = new Map<number, number[]>();
    for (const [grams, counts] of maps) {
      const base = grams / 1e9;
      const used = counts.reduce((a, b) => a + b, 0);
      for (let c = 0; c <= cap.cap && used + c <= limit; c++) {
        const total = base + c * cap.item.kg;

        const key = Math.round(total * 1e9);
        const prev = next.get(key);
        const prevDiscs = prev ? prev.reduce((a, b) => a + b, 0) : 0;
        if (prev && prevDiscs <= used + c) continue;
        const arr = counts.slice();
        arr[idx] = c;
        next.set(key, arr);
      }
    }
    maps = next;
  });
  return maps;
}

export function solvePlates(target: unknown, opts: SolveOpts = {}): PlateSolution {
  const spec = modeSpec(opts.mode);
  const unit = opts.unit ?? 'kg';
  const targetKg = toKg(target, unit);
  const handleKg = handleKgFor(spec, opts);
  const caps = capsFor(inventory(opts.plates), spec.key);

  const out: PlateSolution = {
    mode: spec.key,
    places: spec.places,
    per: spec.per,
    handleKg,
    targetKg,
    perHole: [],
    discsPerHole: 0,
    discsTotal: 0,
    sideKg: 0,
    achieveKg: handleKg,
    diffKg: 0,
    exact: false,
    maxKg: handleKg,
    nearbyKg: [],
    belowKg: null,
    aboveKg: null,
    usage: [],
    noPlates: spec.places === 0,
  };
  if (out.noPlates) {
    /* no hay discos que poner: el peso pedido se usa tal cual */
    out.achieveKg = targetKg;
    out.diffKg = 0;
    out.exact = true;
    return out;
  }

  const maps = enumerateSums(caps, discLimit(spec, opts));
  const sums = [...maps.keys()].map((grams) => grams / 1e9).sort((a, b) => a - b);

  /* El reparto es simétrico, así que cada hueco lleva la mitad de la carga. */
  const want = (targetKg - handleKg) / 2;
  let pick = 0;
  let bestD = Number.POSITIVE_INFINITY;
  sums.forEach((s, i) => {
    const d = Math.abs(s - want);
    /* ascendente + estricto ⇒ en empate se queda la suma más ligera
       (mejor quedarse corto que pasarse) */
    if (d < bestD - 1e-9) {
      bestD = d;
      pick = i;
    }
  });

  const start = Math.max(0, Math.min(pick - 2, sums.length - 5));
  out.nearbyKg = sums.slice(start, start + 5).map((s) => handleKg + 2 * s);
  out.maxKg = round(handleKg + 2 * sums[sums.length - 1], 3);
  const counts = maps.get(Math.round(sums[pick] * 1e9)) ?? [];
  caps.forEach((cap, i) => {
    const c = counts[i] ?? 0;
    if (c > 0) {
      out.perHole.push({ kg: cap.item.kg, n: c, srcW: cap.item.srcW, srcUnit: cap.item.srcUnit });
    }
  });

  /* Con dos mancuernas el mismo reparto se repite en los 4 extremos: "3 discos de
     3 kg" por extremo son 12 discos reales y hay que decirlo. */
  out.discsPerHole = sum(out.perHole, (p) => p.n);
  out.discsTotal = out.discsPerHole * spec.places;
  out.usage = caps
    .map((cap, i) => ({
      kg: cap.item.kg,
      srcW: cap.item.srcW,
      srcUnit: cap.item.srcUnit,
      used: (counts[i] ?? 0) * spec.places,
      have: cap.item.discs,
    }))
    .filter((u) => u.used > 0);

  out.sideKg = round(sums[pick], 3);
  out.achieveKg = round(handleKg + 2 * sums[pick], 6);
  out.diffKg = round(targetKg - out.achieveKg, 3);
  out.exact = Math.abs(targetKg - out.achieveKg) < 1e-6;
  out.belowKg = pick > 0 ? round(handleKg + 2 * sums[pick - 1], 6) : null;
  out.aboveKg = pick < sums.length - 1 ? round(handleKg + 2 * sums[pick + 1], 6) : null;
  return out;
}

/** Máximo montable con el inventario actual (el `totalKg` es por mancuerna en `db2`). */
export function maxLoadable(opts: SolveOpts = {}): {
  mode: PlateModeKey;
  per: string;
  sideKg: number;
  handleKg: number;
  totalKg: number;
} {
  const spec = modeSpec(opts.mode);
  /* Sin huecos (máquina o mancuerna fija) no hay discos que montar ni máximo que
     calcular: devolver 0 es lo que la UI espera, no el total de un inventario que
     no se usa. */
  if (spec.places === 0) {
    return { mode: spec.key, per: spec.per, sideKg: 0, handleKg: 0, totalKg: 0 };
  }
  const handleKg = handleKgFor(spec, opts);
  let remaining = discLimit(spec, opts);
  const sideKg = sum(capsFor(inventory(opts.plates), spec.key), (c) => {
    const n = Math.min(remaining, c.cap);
    remaining -= n;
    return n * c.item.kg;
  });
  return {
    mode: spec.key,
    per: spec.per,
    sideKg: round(sideKg, 3),
    handleKg,
    totalKg: round(handleKg + 2 * sideKg, 3),
  };
}

/* ---------- modo sugerido por ejercicio ---------- */

/* `UNILATERAL_RX` vive en `match.ts` (fuente única: también decide si un nombre
   propuesto por el coach es bilateral o a una mano). */
export interface ExerciseHint {
  name?: string;
  equip?: string;
  /** a peso corporal: no lleva discos */
  bw?: boolean;
}

export interface SuggestOpts {
  /** modo que el usuario forzó a mano y se recuerda por ejercicio */
  saved?: PlateModeKey | null;
  hasAdjustableDumbbells?: boolean;
  hasBarbell?: boolean;
}

export function suggestPlateMode(ex: ExerciseHint, opts: SuggestOpts = {}): PlateModeKey {
  if (opts.saved) return opts.saved;
  if (ex.bw) return 'none';
  const name = String(ex.name ?? '').toLowerCase();
  const equip = String(ex.equip ?? '').toLowerCase();
  if (!/mancuernas_ajustables/.test(equip) && /maquina|polea|mancuernas_fijas/.test(equip))
    return 'none';
  const dumbbell = /mancuern/.test(name) || /mancuernas_ajustables/.test(equip);
  const barbell = /barra/.test(name) || /barra_olimpica|barra_ez/.test(equip);
  // La guía del pullover usa una sola mancuerna sostenida con ambas manos.
  if (dumbbell && !barbell)
    return UNILATERAL_RX.test(name) || /^pull[ -]?over(?: con mancuerna)?$/.test(name.trim())
      ? 'db1'
      : 'db2';
  if (barbell) return 'bar';
  if (opts.hasAdjustableDumbbells) return 'db2';
  return opts.hasBarbell ? 'bar' : 'none';
}

/* ---------- etiquetas ---------- */

export function plateLabel(kg: number, srcW: number, srcUnit: Unit, n?: number): string {
  let txt = `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(kg)} kg`;
  if (srcUnit === 'lb' && srcW) {
    txt += ` (${new Intl.NumberFormat('es-ES').format(srcW)} lb)`;
  }
  if (int(n, 1) > 1) txt += ` ×${int(n, 1)}`;
  return txt;
}

/** Color del disco por kg (las clases `.pXX` viven en la hoja de estilos). */
export function plateTone(kg: unknown): string {
  const map: Record<string, string> = {
    '25': 'p25',
    '20': 'p20',
    '15': 'p15',
    '10': 'p10',
    '5': 'p5',
    '2.5': 'p2',
    '2': 'p2',
    '1.25': 'p1',
    '1': 'p1',
  };
  return map[String(round(num(kg), 2))] ?? '';
}

export function plateSummary(res: PlateSolution): string {
  if (!res.perHole.length) return 'solo la barra';
  return res.perHole.map((p) => plateLabel(p.kg, p.srcW, p.srcUnit, p.n)).join(' + ');
}

/** Escalones manuales, sin el umbral de progresión automática. */
export function plateSteps(current: number, opts: SolveOpts, compatible: (weight: number) => boolean = () => true) {
  const spec = modeSpec(opts.mode);
  if (!spec.places) return [undefined, undefined] as const;
  const base = handleKgFor(spec, opts);
  const sums = enumerateSums(capsFor(inventory(opts.plates), spec.key), discLimit(spec, opts));
  const values = [...sums.keys()]
    .map((n) => round(fromKg(base + (2 * n) / 1e9, opts.unit ?? 'kg'), 2))
    .filter((n) => n > 0 && n <= 999)
    .sort((a, b) => a - b);
  const up = values.find((n) => n > current && compatible(n));
  const down = values.reverse().find((n) => n < current && compatible(n));
  return [down, up] as const;
}
