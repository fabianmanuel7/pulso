import { describe, it, expect } from 'vitest';
import type { BarWeights, PlateStock } from '@/domain/types';
import { mountKey, plateChanges, plateLabel } from './plate-changes';

const bars: BarWeights = { olimpica: 20, ez: 8, mancuerna: 1, conector: 2 };
const plates: PlateStock[] = [
  { w: 5, unit: 'kg', on: true, discs: 8 },
  { w: 5, unit: 'lb', on: true, discs: 4 },
];
const key = mountKey('session', 'db2', 1, bars, plates);
const kg = plateLabel({ srcW: 5, srcUnit: 'kg' });
const lb = plateLabel({ srcW: 5, srcUnit: 'lb' });
const previous = { key, outer: [kg, kg], inner: [] };

describe('cambios por extremo', () => {
  it('indica el cambio una vez por extremo, diferenciando kg y lb', () => {
    expect(plateChanges({ ...previous, outer: [lb, kg] }, previous)).toEqual({
      outer: 'Quita 1 × 5 kg · Añade 1 × 5 lb',
      inner: '',
    });
    expect(plateChanges(previous, previous)).toEqual({ outer: '', inner: '' });
  });
  it('conserva la zona interior al pasar a solo exteriores', () => {
    const before = {
      key: mountKey('session', 'interior', 4, bars, plates),
      inner: [lb],
      outer: [kg],
    };
    const now = { key: mountKey('session', 'kit', 4, bars, plates), inner: [], outer: [kg, lb] };
    expect(plateChanges(now, before)).toEqual({ outer: 'Añade 1 × 5 lb', inner: 'Quita 1 × 5 lb' });
  });
  it('descarta referencias antiguas o incompatibles', () => {
    expect(plateChanges(previous)).toBeNull();
    for (const k of [
      'db2',
      mountKey('session', 'db1', 1, bars, plates),
      mountKey('session', 'iron', 1, bars, plates),
      mountKey('session', 'db2', 2, bars, plates),
      mountKey('other', 'db2', 1, bars, plates),
      mountKey('session', 'db2', 1, bars, plates.slice(1)),
    ]) {
      expect(plateChanges(previous, { ...previous, key: k })).toBeNull();
    }
  });
});
