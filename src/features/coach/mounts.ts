/** Compatibilidad física de dos ejercicios de Coach antes de comenzar una ronda. */
import { isAvailable, type EquipmentMap } from '@/domain/data';
import { round } from '@/domain/num';
import {
  barMount,
  barType,
  exerciseBars,
  solvePlates,
  suggestPlateMode,
  type PlateSolution,
  modeSpec,
  discLimit,
} from '@/domain/plates';
import { redistribute } from './pair-plates';
import { fromKg } from '@/domain/units';
import type { Exercise, Settings } from '@/domain/types';

export interface MountContext {
  settings: Pick<Settings, 'units' | 'plates' | 'bars' | 'plateModes'> &
    Partial<Pick<Settings, 'supersets'>>;
  equipment: EquipmentMap;
  exercises: readonly Exercise[];
}

export interface MountItem {
  exId?: string;
  weight?: number | null;
  sets?: number;
  recommendation?: { sets: { weight: number | null }[] };
  superset?: string | null;
  rest?: number;
}

export interface Mount {
  name: string;
  solution: PlateSolution | null;
  limit: number;
  kind: 'body' | 'kit' | 'iron' | 'olimpica' | 'ez' | 'interior' | 'db';
  outer?: number;
  handles: number;
}

function requiredMount(item: MountItem, ctx: MountContext): Mount | null {
  const ex = ctx.exercises.find((e) => e.id === item.exId);
  if (!ex?.allowed || !isAvailable(ex, ctx.equipment)) return null;
  const sets = item.recommendation?.sets;
  const weight = item.weight ?? sets?.[0]?.weight;
  if (
    sets &&
    (!sets.length ||
      (item.sets != null && item.sets !== sets.length) ||
      sets.some((set) => set.weight !== weight))
  )
    return null;
  if (ex.bw && (weight == null || weight === 0))
    return { kind: 'body', name: ex.name, handles: 0, solution: null, limit: 0 };
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) return null;
  const { settings, equipment } = ctx;
  const mode = suggestPlateMode(ex, {
    saved: settings.plateModes[ex.id],
    hasAdjustableDumbbells: equipment.mancuernas_ajustables === true,
    hasBarbell: equipment.barra_olimpica === true,
  });
  if (mode === 'none') return null;
  const bars = exerciseBars(settings.bars, ex);
  const key = barType(bars);
  if (mode === 'bar') {
    if (
      !/barra_olimpica|barra_ez/.test(ex.equip) ||
      !equipment[key === 'ez' ? 'barra_ez' : 'barra_olimpica']
    )
      return null;
  } else if (!ex.equip.includes('mancuernas_ajustables') || !equipment.mancuernas_ajustables)
    return null;
  const result = solvePlates(weight, { mode, bars, plates: settings.plates, unit: settings.units });
  if (result.discsTotal && equipment.discos === false) return null;
  if (round(fromKg(result.achieveKg, settings.units), 2) !== round(weight, 2)) return null;
  const bar = barMount(key, result.discsPerHole, bars, ex.name);
  const kind = mode === 'bar' ? bar.layout : mode === 'db1' && bars.iron ? 'iron' : 'db';
  const handles =
    kind === 'db' ? (mode === 'db2' ? 2 : 1) : kind === 'kit' || kind === 'interior' ? 2 : 0;
  return {
    kind,
    handles,
    name: ex.name,
    solution: result,
    limit: discLimit(modeSpec(mode), { bars }),
    outer: mode === 'bar' ? bar.outer : undefined,
  };
}

export interface PairMount {
  mounts: [Mount, Mount];
  shared: boolean;
  alternative: boolean;
}

function withSolution(
  mount: Mount,
  solution: PlateSolution,
  item: MountItem,
  ctx: MountContext,
): Mount {
  if (solution.mode !== 'bar') return { ...mount, solution };
  const bars = exerciseBars(
    ctx.settings.bars,
    ctx.exercises.find((e) => e.id === item.exId),
  );
  const { layout, outer } = barMount(barType(bars), solution.discsPerHole, bars, mount.name);
  return { ...mount, solution, kind: layout, outer };
}

export function pairMount(
  first: MountItem,
  second: MountItem,
  ctx: MountContext,
): PairMount | null {
  if (!ctx.settings.supersets || first.exId === second.exId) return null;
  const a = requiredMount(first, ctx),
    b = requiredMount(second, ctx);
  if (!a || !b) return null;
  const preferred = combine(a, b, first, second, ctx);
  if (preferred || !ctx.settings.bars.spareIron) return preferred;
  // El hierro es un único mango extra. Nunca sustituye un ajuste manual ni
  // cambia los kilos para hacer encajar la pareja.
  for (const [i, mount] of [a, b].entries()) {
    const item = i === 0 ? first : second;
    if (
      !item.exId ||
      mount.kind !== 'db' ||
      mount.handles !== 1 ||
      ctx.settings.bars.byExercise?.[item.exId]?.iron !== undefined
    )
      continue;
    const iron = requiredMount(item, {
      ...ctx,
      settings: { ...ctx.settings, bars: { ...ctx.settings.bars, iron: true } },
    });
    if (iron?.kind !== 'iron') continue;
    const joined = combine(i === 0 ? iron : a, i === 1 ? iron : b, first, second, ctx);
    if (joined) return joined;
  }
  return null;
}

function combine(
  a: Mount,
  b: Mount,
  first: MountItem,
  second: MountItem,
  ctx: MountContext,
): PairMount | null {
  const plan: PairMount = { mounts: [a, b], shared: false, alternative: false };
  const x = a.solution,
    y = b.solution;
  if (!x || !y) return plan;
  if (a.kind === b.kind) {
    if (a.outer === b.outer && x.achieveKg === y.achieveKg) {
      if (
        x.perHole.length === y.perHole.length &&
        x.perHole.every((p, i) => {
          const q = y.perHole[i];
          return p.n === q.n && p.srcW === q.srcW && p.srcUnit === q.srcUnit;
        })
      )
        return { ...plan, shared: true };
      // Si una mancuerna sola elegiría otros discos, tomar una del par.
      if (a.kind === 'db' && x.places !== y.places) {
        const pair = x.places === 4 ? x : y;
        const single = x.places === 2 ? x : y;
        const shared = {
          ...single,
          perHole: pair.perHole,
          discsPerHole: pair.discsPerHole,
          discsTotal: pair.discsTotal / 2,
          usage: pair.usage.map((p) => ({ ...p, used: p.used / 2 })),
        };
        return {
          shared: true,
          alternative: true,
          mounts: x === single ? [{ ...a, solution: shared }, b] : [a, { ...b, solution: shared }],
        };
      }
    }
    if (a.kind !== 'db') return null;
  }
  if (a.handles + b.handles > 2) return null;
  const joint = redistribute(x, y, [a.limit, b.limit], ctx.settings.plates);
  if (!joint) return null;
  if (joint[0] === x) return plan;
  return {
    mounts: [withSolution(a, joint[0], first, ctx), withSolution(b, joint[1], second, ctx)],
    shared: false,
    alternative: true,
  };
}

export function canPreassemble(first: MountItem, second: MountItem, ctx: MountContext): boolean {
  return pairMount(first, second, ctx) !== null;
}

export { COACH_PAIR_PREFIX } from '@/domain/supersets';

/** Mantiene el orden y la prescripción. Una transición breve no sirve de descanso normal. */
export function checkedPairs<T extends MountItem>(
  items: readonly T[],
  ctx: MountContext,
  onSplit?: () => void,
): T[] {
  const out = items.slice();
  for (let i = 0; i < items.length;) {
    const id = items[i].superset;
    if (!id) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < items.length && items[end].superset === id) end++;
    if (end - i !== 2 || !canPreassemble(items[i], items[i + 1], ctx)) {
      onSplit?.();
      for (let k = i; k < end; k++) {
        const copy = { ...items[k] };
        delete copy.superset;
        if (copy.rest != null && copy.rest <= 30)
          copy.rest = ctx.exercises.find((ex) => ex.id === copy.exId)?.rest ?? 90;
        out[k] = copy;
      }
    }
    i = end;
  }
  return out;
}

/** Como máximo un bloque local, entre grupos distintos, sin reordenar el plan. */
export function proposePair<T extends MountItem>(items: T[], ctx: MountContext): T[] {
  if (!ctx.settings.supersets) return items;
  let selected = -1,
    best = Infinity;
  for (let i = 0; i + 1 < items.length; i++) {
    const a = items[i],
      b = items[i + 1];
    if (
      a.superset ||
      b.superset ||
      a.sets !== b.sets ||
      ctx.exercises.find((ex) => ex.id === a.exId)?.group ===
        ctx.exercises.find((ex) => ex.id === b.exId)?.group
    )
      continue;
    const plan = pairMount(a, b, ctx);
    if (!plan) continue;
    // Primero un solo montaje físico, después dos independientes. Desempate
    // por discos necesarios sin tocar el orden ni las series de la sesión.
    const counts = plan.mounts.map((m) => m.solution?.discsTotal ?? 0);
    const score =
      (plan.shared ? Math.max(...counts) : counts[0] + counts[1]) +
      (plan.shared || plan.mounts.some((m) => !m.solution) ? 0 : 1000) +
      (plan.alternative ? 100 : 0);
    if (score < best) {
      best = score;
      selected = i;
    }
  }
  if (selected < 0) return items;
  return items.map((item, j) =>
    j === selected
      ? { ...item, superset: 'A', rest: 20 }
      : j === selected + 1
        ? { ...item, superset: 'A' }
        : item,
  );
}

/** Solo para borradores locales. El primer movimiento, los bloques ya
 * preparados y la prioridad de compuestos/aislados se conservan. */
export function orderForMounts<T extends MountItem>(items: T[], ctx: MountContext): T[] {
  if (items.length < 3) return items;
  const rows = items.map((item) => ({
    item,
    ex: ctx.exercises.find((ex) => ex.id === item.exId),
    mount: item.superset ? null : requiredMount(item, ctx),
  }));
  type Row = (typeof rows)[number];
  function cost(a: Row | undefined, b: Row | undefined): number {
    const x = a?.mount,
      y = b?.mount;
    if (!x?.solution || !y?.solution) return 0;
    // Una reconversión del kit cuesta más que cambiar un disco por lado.
    if (x.kind !== y.kind) return x.handles && y.handles ? 8 : 4;
    const u = x.solution.usage,
      v = y.solution.usage;
    const common = u.reduce(
      (n, p) =>
        n +
        Math.min(p.used, v.find((q) => q.srcUnit === p.srcUnit && q.srcW === p.srcW)?.used ?? 0),
      0,
    );
    const moves = x.solution.discsTotal + y.solution.discsTotal - 2 * common;
    return Math.min(4, moves) + (x.outer === y.outer ? 0 : 1);
  }
  for (let i = 1; i + 1 < rows.length; i++) {
    const prev = rows[i - 1],
      a = rows[i],
      b = rows[i + 1],
      next = rows[i + 2];
    if (
      !a.mount?.solution ||
      !b.mount?.solution ||
      !a.ex ||
      !b.ex ||
      a.ex.type !== b.ex.type ||
      a.ex.fav !== b.ex.fav ||
      !['compuesto', 'aislado'].includes(a.ex.type) ||
      a.ex.group === 'core' ||
      b.ex.group === 'core'
    )
      continue;
    // No juntar dos grupos que estaban separados ni adelantar un ejercicio
    // sobre otro del mismo grupo que ya se eligió como prioritario.
    if (
      a.ex.group === b.ex.group ||
      prev.ex?.group === b.ex.group ||
      next?.ex?.group === a.ex.group
    )
      continue;
    if (cost(prev, b) + cost(a, next) < cost(prev, a) + cost(b, next)) {
      rows[i] = b;
      rows[i + 1] = a;
    }
  }
  return rows.map((row) => row.item);
}
