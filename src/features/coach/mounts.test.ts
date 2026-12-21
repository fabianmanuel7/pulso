import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@/domain/defaults';
import { seedExercises } from '@/domain/seed';
import { barMount, barType, exerciseBars, plateSteps } from '@/domain/plates';
import { localSuggest, localWeek } from './local';
import {
  orderForMounts,
  pairMount,
  canPreassemble,
  checkedPairs,
  proposePair,
  type MountContext,
  type MountItem,
} from './mounts';
import { validateCoachPayloadWeights } from './weights';

const exercises = seedExercises();
const ex = (name: string) => exercises.find((e) => e.name === name)!;
function context(): MountContext {
  return {
    settings: structuredClone(DEFAULT_SETTINGS),
    equipment: { barra_olimpica: true, mancuernas_ajustables: true, banco_dominadas: true },
    exercises,
  };
}
const row = { exId: ex('Remo con Barra').id, weight: 18 };
const press = { exId: ex('Press Militar').id, weight: 18 };
const curl = { exId: ex('Curl Martillo').id, weight: 12 };
const one = { exId: ex('Curl de Muñeca con Mancuerna Unilateral').id, weight: 6 };
const plank = { exId: ex('Plancha').id, weight: 0 };
const push = { exId: ex('Flexiones Diamante').id, weight: 0 };
const group = (a: MountItem, b: MountItem) => [
  { ...a, superset: 'A', rest: 20 },
  { ...b, superset: 'A', rest: 90 },
];

describe('barra automática', () => {
  it('prioriza exteriores y minimiza interiores para press y remo', () => {
    const bars = context().settings.bars;
    expect(barType(bars)).toBe('auto');
    expect(barMount('auto', 4, bars, 'Remo')).toEqual({ layout: 'kit', outer: 4 });
    expect(barMount('auto', 5, bars, 'Remo')).toEqual({ layout: 'interior', outer: 4 });
    expect(barMount('auto', 5, bars, 'Press Militar').outer).toBe(4);
    expect(barMount('auto', 5, bars, 'Curl con barra').outer).toBe(3);
    expect(barMount('interior', 4, bars, 'Remo').outer).toBe(2);
    expect(barMount('auto', 3, { ...bars, capacity: 2 }, 'Remo').outer).toBe(2);
  });
  it('aísla el ajuste por ejercicio y conserva barras de gimnasio', () => {
    const bars = {
      ...DEFAULT_SETTINGS.bars,
      olimpica: 20,
      byExercise: { [row.exId]: { barType: 'kit' as const } },
    };
    expect(exerciseBars(bars, ex('Remo con Barra')).barType).toBe('kit');
    expect(exerciseBars(bars, ex('Press Militar')).barType).toBe('olimpica');
    expect(exerciseBars(bars, { id: 'ez', name: 'Curl', equip: 'barra_ez' }).barType).toBe('ez');
  });
});

describe('superseries con todo preparado', () => {
  it('permite peso corporal, series de distinta longitud e idéntico montaje reutilizable', () => {
    const ctx = context();
    expect(canPreassemble({ ...row, sets: 4 }, { ...plank, sets: 3 }, ctx)).toBe(true);
    expect(canPreassemble(row, press, ctx)).toBe(true);
    expect(canPreassemble(plank, push, ctx)).toBe(true);
    expect(canPreassemble(curl, { ...one, weight: 12 }, ctx)).toBe(true);
    expect(canPreassemble(curl, one, ctx)).toBe(false);
    expect(canPreassemble(row, curl, ctx)).toBe(false);
    expect(canPreassemble(row, one, ctx)).toBe(false);
    expect(canPreassemble(row, { ...press, weight: 12 }, ctx)).toBe(false);
  });
  it('compara zonas de cada lado, incluso con la misma carga y mezcla de automático y manual', () => {
    const ctx = context();
    ctx.settings.bars.byExercise = { [press.exId]: { barType: 'interior' } };
    expect(canPreassemble(row, press, ctx)).toBe(false);
    expect(canPreassemble({ ...row, weight: 29 }, { ...press, weight: 29 }, ctx)).toBe(false);
    expect(canPreassemble({ ...row, weight: 39 }, { ...press, weight: 39 }, ctx)).toBe(true);
  });
  it('reserva discos de la barra y del mango independiente sin duplicarlos', () => {
    const ctx = context();
    ctx.settings.bars.byExercise = { [one.exId]: { iron: true } };
    expect(canPreassemble(row, one, ctx)).toBe(true);
    expect(canPreassemble({ ...row, weight: 24 }, one, ctx)).toBe(false);
    expect(canPreassemble({ ...row, weight: 24 }, { ...one, weight: 5 }, ctx)).toBe(true);
    ctx.settings.units = 'lb';
    const plan = pairMount({ ...row, weight: 20 }, { ...one, weight: 10 }, ctx);
    expect(plan?.alternative).toBe(true);
    expect(plan?.mounts.map((m) => m.solution?.usage)).toMatchObject([
      [{ srcW: 5, srcUnit: 'lb', used: 4 }],
      [{ srcW: 2.5, srcUnit: 'lb', used: 4 }],
    ]);
    expect(canPreassemble({ ...row, weight: 20 }, { ...one, weight: 15 }, ctx)).toBe(false);
    expect(canPreassemble({ ...row, weight: 20 }, { ...one, weight: 5 }, ctx)).toBe(true);
  });
  it('busca repartos conjuntos incluso cuando reservar primero cualquiera de los dos falla', () => {
    const ctx = context();
    ctx.settings.plates = [5, 4, 3, 2, 1].map((w) => ({
      w,
      unit: 'kg',
      on: true,
      discs: w >= 4 ? 2 : 4,
    }));
    ctx.settings.bars = { ...ctx.settings.bars, barType: 'kit', capacity: 4, iron: true };
    const heavy = { ...one, weight: 24 };
    const result = pairMount(row, heavy, ctx);
    expect(result?.alternative).toBe(true);
    expect(result?.mounts.map((m) => m.solution?.achieveKg)).toEqual([18, 24]);
    expect(result?.mounts.map((m) => m.solution?.discsPerHole)).toEqual([4, 4]);
    for (const p of ctx.settings.plates) {
      const used = result!.mounts.reduce(
        (sum, m) => sum + (m.solution?.usage.find((u) => u.srcW === p.w)?.used ?? 0),
        0,
      );
      expect(used).toBeLessThanOrEqual(p.discs);
    }
    expect(canPreassemble(heavy, row, ctx)).toBe(true);
    ctx.settings.bars.capacity = 3;
    expect(checkedPairs(group(row, heavy), ctx)).toEqual([
      { ...row, rest: 180 },
      { ...heavy, rest: 90 },
    ]);
    ctx.settings.bars.capacity = 4;
    ctx.settings.plates[4].on = false;
    expect(canPreassemble(row, heavy, ctx)).toBe(false);
  });

  it('usa una de las dos mancuernas ya preparadas aunque en solitario elegiría otro disco', () => {
    const ctx = context();
    ctx.settings.plates = [
      { w: 6, unit: 'kg', on: true, discs: 2 },
      { w: 3, unit: 'kg', on: true, discs: 8 },
    ];
    const result = pairMount(curl, { ...one, weight: 12 }, ctx);
    expect(result?.shared).toBe(true);
    expect(result?.mounts.map((m) => m.solution?.usage)).toMatchObject([
      [{ srcW: 3, used: 8 }],
      [{ srcW: 3, used: 4 }],
    ]);
    ctx.settings.bars.iron = true;
    expect(pairMount(curl, { ...one, weight: 12 }, ctx)?.shared).toBe(false);
  });

  it('prioriza el par que evita ocupar otro implemento sin reordenar ni cambiar pesos', () => {
    const ctx = context();
    ctx.settings.bars.iron = true;
    expect(proposePair([row, one, plank], ctx)).toEqual([
      row,
      { ...one, superset: 'A', rest: 20 },
      { ...plank, superset: 'A' },
    ]);
  });
  it('separa cargas desconocidas o variables, tríos, grupos sueltos y pares desactivados', () => {
    const ctx = context();
    expect(canPreassemble({ ...row, weight: null }, plank, ctx)).toBe(false);
    expect(
      canPreassemble(
        { ...row, recommendation: { sets: [{ weight: 18 }, { weight: 12 }] } },
        plank,
        ctx,
      ),
    ).toBe(false);
    const list = group(row, plank);
    expect(checkedPairs([...list, { ...push, superset: 'A' }], ctx).every((i) => !i.superset)).toBe(
      true,
    );
    expect(checkedPairs([list[0]], ctx)[0].rest).toBe(180);
    ctx.settings.supersets = false;
    expect(checkedPairs(list, ctx)).toEqual([
      { ...row, rest: 180 },
      { ...plank, rest: 90 },
    ]);
    expect(list[0].rest).toBe(20);
    expect(proposePair([row, plank], ctx)).toEqual([row, plank]);
  });
  it('aplica el control a chat y calendario tras validar cargas', () => {
    const ctx = context();
    const input = {
      routine: { items: group(row, curl) },
      days: [{ exercises: group(push, plank) }],
    };
    const result = validateCoachPayloadWeights(input, {
      ...ctx,
      settings: { ...ctx.settings, increment: 2.5 },
      sessions: [],
    });
    expect(result.payload).toMatchObject({
      routine: {
        items: [
          { exId: row.exId, rest: 180 },
          { exId: curl.exId, rest: 90 },
        ],
      },
      days: input.days,
    });
    expect(result.warnings.join(' ')).toContain('superserie');
    expect(input.routine.items[0].superset).toBe('A');
  });
  it('el generador local propone pares compatibles y respeta el interruptor', () => {
    const ctx = context();
    expect(proposePair([row, curl, plank], ctx)).toEqual([
      row,
      { ...curl, superset: 'A', rest: 20 },
      { ...plank, superset: 'A' },
    ]);
    const opts = {
      todayIso: '2026-12-13',
      settings: structuredClone(DEFAULT_SETTINGS),
      exercises: exercises.map((e) => ({ ...e, bw: true, equip: '' })),
      equipment: {},
      sessions: [],
    };
    const weekly = localWeek(opts);
    expect(weekly.days.some((day) => day.exercises.some((e) => e.superset))).toBe(true);
    expect(localSuggest(opts).exercises.some((e) => e.superset)).toBe(true);
    opts.settings.supersets = false;
    expect(
      localWeek(opts)
        .days.flatMap((day) => day.exercises)
        .some((e) => e.superset),
    ).toBe(false);
    expect(localSuggest(opts).exercises.some((e) => e.superset)).toBe(false);
  });
});

describe('equipo disponible y cambios de montaje', () => {
  it('reserva el único mango independiente si se autorizó y respeta una selección manual', () => {
    const ctx = context();
    ctx.settings.bars.spareIron = true;
    const joined = pairMount(row, one, ctx);
    expect(joined?.mounts.map((m) => m.kind)).toEqual(['kit', 'iron']);
    expect(pairMount(one, row, ctx)?.mounts.map((m) => m.kind)).toEqual(['iron', 'kit']);
    expect(pairMount(row, curl, ctx)).toBeNull();
    expect(pairMount({ ...row, weight: 24 }, one, ctx)).toBeNull();
    expect(pairMount(curl, { ...one, weight: 12 }, ctx)?.shared).toBe(true);
    ctx.settings.bars.byExercise = { [one.exId]: { iron: false } };
    expect(pairMount(row, one, ctx)).toBeNull();
  });
  it('no sustituye el agarre si cambia el peso ni usa discos desactivados', () => {
    const ctx = context();
    ctx.settings.bars.spareIron = true;
    ctx.settings.bars.hierro = 0.73;
    expect(pairMount(row, one, ctx)).toBeNull();
    ctx.settings.bars.hierro = 0;
    ctx.equipment.discos = false;
    expect(pairMount(row, one, ctx)).toBeNull();
  });
  it('acerca dos barras iguales sin cambiar la prioridad ni juntar un grupo fatigado', () => {
    const ctx = context();
    const orig = [row, curl, press];
    ctx.exercises = ctx.exercises.map((e) =>
      e.id === curl.exId ? { ...e, type: 'compuesto' } : e,
    );
    expect(orderForMounts(orig, ctx)).toEqual([row, press, curl]);
    expect(orig).toEqual([row, curl, press]);
    ctx.exercises = ctx.exercises.map((e) =>
      e.id === press.exId ? { ...e, group: 'espalda' } : e,
    );
    expect(orderForMounts(orig, ctx)).toEqual(orig);
    expect(orderForMounts(orig, context())).toEqual(orig);
    expect(orderForMounts([row, ...group(curl, press)], ctx)).toEqual([row, ...group(curl, press)]);
  });
});

it('omite escalones que necesitan los discos reservados por la otra mancuerna', () => {
  const ctx = context();
  const plates = [2, 3, 4].map((w) => ({ w, unit: 'kg' as const, discs: 4, on: true }));
  ctx.settings.plates = plates;
  ctx.settings.bars.iron = true;
  ctx.settings.bars.hierro = 0;
  const opts = { mode: 'db2' as const, plates, bars: ctx.settings.bars };
  const other = { ...one, weight: 6 };
  expect(plateSteps(4, opts)).toEqual([undefined, 6]);
  expect(plateSteps(4, opts, (weight) => canPreassemble({ ...curl, weight }, other, ctx)))
    .toEqual([undefined, 8]);
});
