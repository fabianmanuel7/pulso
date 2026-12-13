import { describe, expect, it } from 'vitest';
import { defaultEquipment } from '@/domain/data';
import { EQUIPMENT } from '@/domain/catalog';
import { materialGroups, plateDraft } from './material-helpers';

describe('selector de material', () => {
  it('encuentra etiquetas sin tildes y pistas con palabras en otro orden', () => {
    const eq = defaultEquipment();
    expect(materialGroups('ajustables mancuernas', eq)[0].matches.map((i) => i.key)).toEqual([
      'mancuernas_ajustables',
    ]);
    expect(materialGroups('biceps barra', eq)[0].matches.some((i) => i.key === 'barra_ez')).toBe(
      true,
    );
    expect(materialGroups('maquinas', eq)[0].cat).toBe('Máquinas');
    expect(materialGroups('ZZZ-no-existe', eq)).toEqual([]);
  });
  it('conserva los recuentos de cada categoría durante la búsqueda', () => {
    const eq = defaultEquipment();
    const groups = materialGroups('', eq);
    expect(groups.flatMap((g) => g.matches)).toHaveLength(EQUIPMENT.length);
    const full = groups.find((g) => g.cat === 'Mancuernas')!;
    expect(materialGroups('ajustables', eq)[0]).toMatchObject({
      cat: full.cat,
      active: full.active,
      count: full.count,
    });
  });
});
describe('borrador del inventario', () => {
  it('mantiene la unidad y permite cantidades impares y cero', () => {
    expect(plateDraft('2.5', '3', 'lb', false)).toEqual({
      w: 2.5,
      unit: 'lb',
      discs: 3,
      on: false,
    });
    expect(plateDraft('1.25', '0', 'kg', true)?.discs).toBe(0);
  });
  it.each([
    ['', '2'],
    ['0', '1'],
    ['-1', '4'],
    ['1', ''],
    ['1', '-1'],
    ['2', '3.1'],
    ['Infinity', '2'],
  ])('rechaza peso %s con cantidad %s', (w, q) => {
    expect(plateDraft(w, q, 'kg', true)).toBeNull();
  });
});
