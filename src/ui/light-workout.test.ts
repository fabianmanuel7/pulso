import { describe, expect, it } from 'vitest';
import { defaultEquipment } from '@/domain/data';
import { estimatedMinutes } from '@/domain/duration';
import { seedExercises } from '@/domain/seed';
import { startSession } from '@/domain/session';
import { lightItems, lightModes, lightOptions, type LightMode } from './light-workout';

const library = seedExercises();
const options = lightOptions(library, defaultEquipment(), []);
const hold = library.find((ex) => ex.tags.includes('isometrico'))!;

describe('Sesión breve', () => {
  it.each(Object.keys(lightModes) as LightMode[])(
    'limita %s incluso al iniciar propuestas de mucha carga',
    (mode) => {
      const input = options.map((ex) => ({
        exId: ex.id,
        sets: 12,
        repMin: 80,
        rest: 600,
        weight: 100,
        superset: 'a',
        notes: 'sube el peso',
      }));
      const plan = lightItems(mode, options, [], input);
      expect(plan).toHaveLength(lightModes[mode].count);
      expect(estimatedMinutes(plan, library, 90)).toBeLessThanOrEqual(10);
      const active = startSession({
        plan,
        exercises: library,
        suggest: () => {
          throw new Error('No debe consultar cargas previas');
        },
      });
      for (const entry of active.entries) {
        expect(entry.sets).toHaveLength(lightModes[mode].sets);
        expect(entry.restSec).toBe(lightModes[mode].rest);
        expect(entry.superset).toBeFalsy();
        expect(entry.cue).toBeFalsy();
        for (const set of entry.sets) {
          expect(set.weight).toBe('');
          expect(set.reps).toBeLessThanOrEqual(entry.exId === hold.id ? 15 : lightModes[mode].reps);
        }
      }
    },
  );
  it('excluye variantes exigentes aunque estén en el plan o las elija el modelo', () => {
    const intense = { ...hold, id: 'hard', name: 'Burpees con salto' };
    const plan = [{ exId: intense.id }];
    const options = lightOptions([intense, hold], {}, plan);
    expect(options).toEqual([hold]);
    expect(lightItems('tired', options, plan, plan)).toEqual([]);
  });
  it('prioriza y reduce el plan sin cambiarlo', () => {
    const ex = options.at(-1)!;
    const plan = [{ exId: ex.id, sets: 2, repMin: 4, weight: 90 }];
    const available = lightOptions(library, defaultEquipment(), plan);
    const short = lightItems('ten', available, plan);
    expect(short).toHaveLength(1);
    expect(short[0]).toMatchObject({ exId: ex.id, sets: 1, repMin: 4, weight: null });
    expect(plan).toEqual([{ exId: ex.id, sets: 2, repMin: 4, weight: 90 }]);
  });
  it('descarta material ausente, vetos, ocultos, duplicados e ids desconocidos', () => {
    const available = lightOptions(
      [
        hold,
        { ...hold, id: 'hidden', hidden: true },
        { ...hold, id: 'blocked', allowed: false },
        { ...hold, id: 'missing', equip: 'rack' },
      ],
      {},
      [],
    );
    expect(available).toEqual([hold]);
    expect(lightItems('easy', available, [], [{ exId: 'missing' }, { exId: 'other' }])).toEqual([]);
    const item = { exId: hold.id };
    expect(lightItems('tired', available, [], [item, item])).toMatchObject([
      { sets: 1, repMin: 10 },
    ]);
    expect(lightItems('easy', [], [])).toEqual([]);
  });
});
