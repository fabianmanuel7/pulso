/**
 * Calculadora de discos: tests de verdad, sin navegador y con el estado explícito.
 */
import { describe, expect, it } from 'vitest';

import { seedExercises } from './seed';
import { BARS_DEFAULT, PLATES_DEFAULT } from './defaults';
import { KG_PER_LB, toKg } from './units';
import {
  capsFor,
  inventory,
  maxLoadable,
  normalizePlates,
  PLATE_MODE_KEYS,
  plateSummary,
  plateSteps,
  solvePlates,
  suggestPlateMode,
} from './plates';
import type { PlateStock } from './types';

/** Inventario de prueba con capacidad holgada (8 discos por lado). */
const plates: PlateStock[] = [
  { w: 3, unit: 'kg', discs: 16, on: true },
  { w: 2.5, unit: 'kg', discs: 8, on: true },
  { w: 1.25, unit: 'kg', discs: 8, on: true },
  { w: 5, unit: 'lb', discs: 8, on: true },
  { w: 2.5, unit: 'lb', discs: 8, on: true },
];

describe('inventario por defecto', () => {
  it('son 8/4/4/4/4 discos sueltos (lo que enseña Ajustes → Discos)', () => {
    expect(PLATES_DEFAULT.map((p) => [p.w, p.unit, p.discs])).toEqual([
      [3, 'kg', 8],
      [2.5, 'kg', 4],
      [1.25, 'kg', 4],
      [5, 'lb', 4],
      [2.5, 'lb', 4],
    ]);
  });
});

describe('inventario', () => {
  it('cuenta discos sueltos y se queda con lo que está disponible', () => {
    const items = inventory([
      { w: 3, unit: 'kg', discs: 16, on: true },
      { w: 10, unit: 'kg', discs: 4, on: false },
      { w: 0, unit: 'kg', discs: 8, on: true },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]?.discs).toBe(16);
  });

  it('agrega filas duplicadas de la misma medida y unidad (una sola entrada)', () => {
    const items = inventory([
      { w: 3, unit: 'kg', discs: 4, on: true },
      { w: 3, unit: 'kg', discs: 6, on: true },
      { w: 3, unit: 'lb', discs: 2, on: true },
    ]);
    expect(items).toHaveLength(2);
    const kg = items.find((i) => i.srcUnit === 'kg');
    expect(kg?.discs).toBe(10);
    expect(kg?.kg).toBe(3);
  });

  it('ordena de más pesado a más ligero y convierte lb a kg', () => {
    const items = inventory(plates);
    expect(items.map((p) => p.kg).map((k) => Math.round(k * 1000) / 1000)).toEqual([
      3, 2.5, 2.268, 1.25, 1.134,
    ]);
    expect(Math.abs(toKg(45, 'lb') - 20.4117)).toBeLessThan(0.001);
    expect(KG_PER_LB).toBeCloseTo(0.45359237, 8);
  });

  it('cada hueco admite floor(discos/huecos) discos', () => {
    const caps = (mode: string) => capsFor(inventory(plates), mode)[0]?.cap;
    expect(caps('bar')).toBe(8);
    expect(caps('db1')).toBe(8);
    /* dos mancuernas necesitan el doble de discos para el mismo peso: es real */
    expect(caps('db2')).toBe(4);
  });

  it('con discos impares sobra uno en el reparto simétrico', () => {
    const sueltos: PlateStock[] = [{ w: 3, unit: 'kg', discs: 5, on: true }];
    const caps = (mode: string) => capsFor(inventory(sueltos), mode)[0]?.cap;
    expect(caps('bar')).toBe(2);
    expect(caps('db1')).toBe(2);
    expect(caps('db2')).toBe(1);

    const res = solvePlates(12, { plates: sueltos, handleKg: 0 });
    expect(res.exact).toBe(true);
    expect(res.usage[0]).toMatchObject({ used: 4, have: 5 });
    /* el quinto disco no se usa: el reparto nunca es asimétrico */
    expect(maxLoadable({ plates: sueltos, mode: 'db2' }).sideKg).toBe(3);
  });
});

describe('normalizePlates (formato en unidades)', () => {
  it('una fila válida se queda como está', () => {
    const fila = { w: 3, unit: 'kg', discs: 16, on: true };
    expect(normalizePlates([fila])).toEqual([fila]);
  });

  it('es idempotente: normalizar dos veces no cambia el inventario', () => {
    const una = normalizePlates([{ w: 3, unit: 'kg', discs: 16, on: true }]);
    const dos = normalizePlates(una);
    expect(dos).toEqual(una);
    expect(normalizePlates(dos)).toEqual(una);
    expect(una[0]?.discs).toBe(16);
  });

  it('descarta las filas sin discos y las que no traen peso numérico', () => {
    expect(normalizePlates([{ w: 3, unit: 'kg', on: true }])).toEqual([]);
    expect(normalizePlates([{ unit: 'kg', discs: 8, on: true }])).toEqual([]);
    expect(normalizePlates([{ w: '3', unit: 'kg', discs: 8 }])).toEqual([]);
    expect(
      normalizePlates([
        { w: 3, unit: 'kg', on: true },
        { w: 2, unit: 'kg', discs: 4 },
      ]),
    ).toEqual([{ w: 2, unit: 'kg', discs: 4, on: true }]);
  });

  it('`discs: 0` sigue siendo una fila válida (inventario vacío, no ilegible)', () => {
    expect(normalizePlates([{ w: 20, unit: 'kg', discs: 0, on: true }])).toEqual([
      { w: 20, unit: 'kg', discs: 0, on: true },
    ]);
  });

  it('enteros sin signo: trunca decimales, acota negativos y normaliza unit/on', () => {
    expect(normalizePlates([{ w: -3, unit: 'kg', discs: -2.7, on: false }])).toEqual([
      { w: 0, unit: 'kg', discs: 0, on: false },
    ]);
    expect(normalizePlates([{ w: 1.25, unit: 'g', discs: 3.7 }])).toEqual([
      { w: 1.25, unit: 'kg', discs: 3, on: true },
    ]);
  });

  it('lo que no sea array devuelve vacío y la entrada no se muta', () => {
    expect(normalizePlates(undefined)).toEqual([]);
    expect(normalizePlates('no soy un array')).toEqual([]);
    expect(normalizePlates({ w: 3, discs: 8 })).toEqual([]);

    const crudo = [{ w: 3, unit: 'kg', on: true }];
    normalizePlates(crudo);
    expect(crudo).toEqual([{ w: 3, unit: 'kg', on: true }]);
  });
});

describe('solvePlates', () => {
  it('100 kg con barra de 20: lo más cercano sin inventar discos', () => {
    const res = solvePlates(100, { plates, handleKg: 20 });
    expect(Math.abs(res.diffKg)).toBeLessThanOrEqual(0.7);
    expect(res.perHole.every((p) => p.n > 0 && p.n <= 8)).toBe(true);
    expect(plateSummary(res)).toContain('kg');
  });

  it('afina hasta ~50 g cuando el inventario lo permite', () => {
    /* 103 kg se resuelve con 8×3 + 2×2,5 + 4×5 lb + 3×2,5 lb por lado */
    const res = solvePlates(103, { plates, handleKg: 20 });
    expect(Math.abs(res.diffKg)).toBeLessThanOrEqual(0.1);
    expect(res.exact).toBe(false);
  });

  it('avisa de la diferencia cuando el peso no es alcanzable', () => {
    /* por debajo del disco más ligero que hay */
    const res = solvePlates(1, { plates, handleKg: 0 });
    expect(res.exact).toBe(false);
    expect(res.diffKg).toBeGreaterThan(0.1);
    expect(res.aboveKg).not.toBeNull();
  });

  it('marca exacto cuando el peso es alcanzable', () => {
    expect(solvePlates(6, { plates, handleKg: 0 }).exact).toBe(true);
  });

  it('resuelve inventario mixto kg + lb', () => {
    const mixed: PlateStock[] = [
      { w: 45, unit: 'lb', discs: 4, on: true },
      { w: 10, unit: 'kg', discs: 2, on: true },
    ];
    const objetivo = 20 + 2 * (toKg(45, 'lb') + 10);
    const res = solvePlates(objetivo, { plates: mixed, handleKg: 20 });
    expect(res.exact).toBe(true);
    expect(res.perHole).toHaveLength(2);
  });

  it('18 kg en 2 mancuernas = 3 discos de 3 kg por extremo', () => {
    const res = solvePlates(18, { plates, mode: 'db2' });
    expect(res.exact).toBe(true);
    expect(res.perHole).toHaveLength(1);
    expect(res.perHole[0]?.n).toBe(3);
    /* el mismo reparto va en los 4 extremos: 12 discos de los 16 que hay */
    expect(res.discsPerHole).toBe(3);
    expect(res.discsTotal).toBe(12);
    expect(res.usage[0]).toMatchObject({ used: 12, have: 16 });
  });

  it('en 2 mancuernas el peso devuelto es el de CADA mancuerna', () => {
    expect(solvePlates(18, { plates, mode: 'db2' }).achieveKg).toBe(18);
  });

  it('barra de 60 kg: reparte en 3 medidas y lo dice en total', () => {
    const res = solvePlates(60, { plates, mode: 'bar' });
    expect(res.exact).toBe(true);
    expect(res.sideKg).toBe(30);
    expect(res.discsPerHole).toBe(13);
    expect(res.discsTotal).toBe(26);
    expect(res.perHole.map((p) => p.n)).toEqual([5, 4, 4]);
  });

  it('el reparto nunca pide más discos de los que tienes', () => {
    for (const mode of PLATE_MODE_KEYS) {
      for (const target of [7, 12.5, 18, 23, 31, 44, 57.5, 105]) {
        const res = solvePlates(target, { plates, mode });
        for (const u of res.usage) expect(u.used).toBeLessThanOrEqual(u.have);
      }
    }
  });

  it('nunca inventa un peso por encima del máximo montable', () => {
    for (const mode of ['bar', 'db1', 'db2']) {
      const max = maxLoadable({ plates, mode }).totalKg;
      const res = solvePlates(999, { plates, mode });
      expect(res.achieveKg).toBeLessThanOrEqual(max + 0.001);
    }
  });

  it('con dos mancuernas se alcanza menos peso que con una (a propósito)', () => {
    const one = solvePlates(20, { plates, mode: 'db1' });
    const two = solvePlates(20, { plates, mode: 'db2' });
    expect(one.maxKg).toBeGreaterThan(two.maxKg);
    expect(Math.abs(one.diffKg)).toBeLessThanOrEqual(0.7);
  });

  it('el máximo es barra + 2 lados del inventario', () => {
    const esperado = 2 * (8 * 3 + 4 * 2.5 + 4 * 1.25 + 4 * toKg(5, 'lb') + 4 * toKg(2.5, 'lb'));
    expect(Math.abs(maxLoadable({ plates }).totalKg - esperado)).toBeLessThan(0.01);
    /* en db2 el máximo también es por mancuerna */
    expect(maxLoadable({ plates, mode: 'db2' }).totalKg).toBeCloseTo(52.608, 3);
  });

  it('sin discos usa el peso pedido tal cual', () => {
    const res = solvePlates(37.5, { plates, mode: 'none' });
    expect(res.noPlates).toBe(true);
    expect(res.achieveKg).toBe(37.5);
    expect(res.perHole).toHaveLength(0);
  });

  it('sin discos el máximo montable es 0 (no calcula discos)', () => {
    expect(maxLoadable({ plates, mode: 'none' })).toEqual({
      mode: 'none',
      per: '',
      sideKg: 0,
      handleKg: 0,
      totalKg: 0,
    });
  });

  it('las filas duplicadas no aparecen dos veces en perHole/usage', () => {
    const duplicadas: PlateStock[] = [
      { w: 3, unit: 'kg', discs: 4, on: true },
      { w: 3, unit: 'kg', discs: 6, on: true },
    ];
    const res = solvePlates(30, { plates: duplicadas, handleKg: 0 });
    expect(res.perHole).toHaveLength(1);
    expect(res.usage).toHaveLength(1);
    expect(res.usage[0]).toMatchObject({ used: 10, have: 10 });
  });

  it('el peso del mango sale de los ajustes de barras y se puede forzar', () => {
    const bars = { olimpica: 20, ez: 7.5, mancuerna: 1.5 };
    expect(solvePlates(100, { plates, bars, mode: 'bar' }).handleKg).toBe(20);
    expect(solvePlates(100, { plates, bars, mode: 'bar', barKey: 'ez' }).handleKg).toBe(7.5);
    expect(solvePlates(20, { plates, bars, mode: 'db2' }).handleKg).toBe(1.5);
    expect(solvePlates(100, { plates, bars, mode: 'bar', handleKg: 0 }).handleKg).toBe(0);
  });

  it('ofrece alternativas por encima y por debajo', () => {
    const res = solvePlates(103, { plates, handleKg: 20 });
    expect(res.belowKg).not.toBeNull();
    expect(res.aboveKg).not.toBeNull();
    expect(res.belowKg as number).toBeLessThan(res.achieveKg);
    expect(res.aboveKg as number).toBeGreaterThan(res.achieveKg);
  });

  it('un inventario vacío no rompe: solo queda la barra', () => {
    const res = solvePlates(60, { plates: [], mode: 'bar' });
    expect(res.perHole).toHaveLength(0);
    expect(res.achieveKg).toBe(0);
    expect(plateSummary(res)).toBe('solo la barra');
  });
});

describe('suggestPlateMode', () => {
  it('usa un mango en Pull Over y respeta la configuración manual', () => {
    const pull = seedExercises().find((ex) => ex.id === 'pull-over')!;
    expect(suggestPlateMode(pull)).toBe('db1');
    expect(suggestPlateMode(pull, { saved: 'db2' })).toBe('db2');
  });

  it('acierta según el nombre del ejercicio', () => {
    expect(suggestPlateMode({ name: 'Remo con mancuerna a una mano' })).toBe('db1');
    expect(suggestPlateMode({ name: 'Press de banca con barra', equip: 'barra_olimpica' })).toBe(
      'bar',
    );
    expect(suggestPlateMode({ name: 'Press de banca con mancuernas' })).toBe('db2');
    expect(suggestPlateMode({ name: 'Dominadas', bw: true })).toBe('none');
  });

  it('el modo elegido a mano tiene prioridad', () => {
    expect(suggestPlateMode({ name: 'Press de banca con barra' }, { saved: 'db2' })).toBe('db2');
  });

  it('sin pistas usa lo que haya en el equipo', () => {
    expect(suggestPlateMode({ name: 'Máquina rara' }, { hasAdjustableDumbbells: true })).toBe(
      'db2',
    );
    expect(suggestPlateMode({ name: 'Máquina rara' }, { hasBarbell: true })).toBe('bar');
    expect(suggestPlateMode({ name: 'Máquina rara' })).toBe('none');
  });
});

describe('kit ajustable compartido', () => {
  const opts = { plates: PLATES_DEFAULT, bars: BARS_DEFAULT };
  it('mezcla unidades por mano, sin superar el stock, con las cuatro caras iguales', () => {
    const curl = seedExercises().find((ex) => ex.name === 'Curl Martillo')!;
    const mode = suggestPlateMode(curl, { hasAdjustableDumbbells: true });
    expect(mode).toBe('db2');
    const result = solvePlates(10, { ...opts, mode });
    expect(result.achieveKg).toBeCloseTo(9.768, 3);
    expect(result.exact).toBe(false);
    expect(result.discsTotal).toBe(12);
    expect(result.usage.map((p) => p.used)).toEqual([4, 4, 4]);
    expect(result.perHole.map((p) => p.srcUnit)).toContain('lb');
  });
  it('respeta los límites por zona, el conector y ambos mangos', () => {
    const bars = { ...BARS_DEFAULT, conector: 1, mancuerna: 0.5 };
    const full = solvePlates(41, { ...opts, bars, mode: 'bar' });
    expect(full.exact).toBe(true);
    expect(full.discsPerHole).toBe(8);
    expect(maxLoadable({ ...opts, bars, mode: 'bar', barKey: 'kit' }).totalKg).toBe(26);
    expect(
      solvePlates(41, { ...opts, bars: { ...bars, capacity: 2 }, mode: 'bar' }).achieveKg,
    ).toBe(26);
  });
  it('el mango de hierro solo afecta a la mancuerna individual', () => {
    const bars = { ...BARS_DEFAULT, iron: true, hierro: 1 };
    expect(solvePlates(11, { ...opts, bars, mode: 'db1' }).perHole[0]).toMatchObject({
      srcW: 2.5,
      srcUnit: 'kg',
      n: 2,
    });
    expect(solvePlates(11, { ...opts, bars, mode: 'db2' }).handleKg).toBe(0);
  });
});

describe('escalones manuales', () => {
  const opts = { plates: PLATES_DEFAULT, bars: BARS_DEFAULT, mode: 'db2' as const };

  it('avanza por cargas reales por mano y admite un valor manual intermedio', () => {
    expect(plateSteps(9.77, opts)).toEqual([9.54, 10.54]);
    expect(plateSteps(10, opts)).toEqual([9.77, 10.54]);
  });

  it('descarta combinaciones incompatibles y desactiva los extremos', () => {
    expect(plateSteps(9.77, opts, (w) => w === 12)).toEqual([undefined, 12]);
    expect(plateSteps(0, { ...opts, plates: [] })).toEqual([undefined, undefined]);
    expect(plateSteps(500, opts)[1]).toBeUndefined();
    expect(plateSteps(21.54, opts)[1]).toBeUndefined();
    expect(plateSteps(10, { ...opts, mode: 'none' })).toEqual([undefined, undefined]);
  });

  it('incorpora el mango de hierro en libras', () => {
    const bars = { ...BARS_DEFAULT, iron: true, hierro: 1 };
    expect(plateSteps(0, { ...opts, bars, mode: 'db1', unit: 'lb' })).toEqual([undefined, 2.2]);
  });
});
