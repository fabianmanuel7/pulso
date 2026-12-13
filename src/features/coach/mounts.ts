/** Compatibilidad física de dos ejercicios de Coach antes de comenzar una ronda. */
import { isAvailable, type EquipmentMap } from '@/domain/data';
import { round } from '@/domain/num';
import {
  barMount,
  barType,
  exerciseBars,
  solvePlates,
  suggestPlateMode,
  type PlateUsage,
} from '@/domain/plates';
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

interface Mount {
  kind: 'body' | 'kit' | 'iron' | 'olimpica' | 'ez' | 'interior' | 'db';
  outer?: number;
  handles: number;
  usage: PlateUsage[];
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
  if (ex.bw && (weight == null || weight === 0)) return { kind: 'body', handles: 0, usage: [] };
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
  return { kind, handles, usage: result.usage, outer: mode === 'bar' ? bar.outer : undefined };
}

function usedBy(mount: Mount, plate: PlateUsage) {
  return mount.usage.find((p) => p.srcW === plate.srcW && p.srcUnit === plate.srcUnit)?.used ?? 0;
}

export function canPreassemble(first: MountItem, second: MountItem, ctx: MountContext): boolean {
  if (!ctx.settings.supersets || first.exId === second.exId) return false;
  const a = requiredMount(first, ctx),
    b = requiredMount(second, ctx);
  if (!a || !b) return false;
  if (a.kind === 'body' || b.kind === 'body') return true;
  if (a.kind === b.kind) {
    // Una sola mancuerna también se puede tomar del par ya montado.
    const copiesA = a.kind === 'db' ? a.handles : 1;
    const copiesB = b.kind === 'db' ? b.handles : 1;
    if (
      a.outer === b.outer &&
      a.usage.length === b.usage.length &&
      a.usage.every((p) => p.used / copiesA === usedBy(b, p) / copiesB)
    )
      return true;
    if (a.kind !== 'db') return false;
  }
  if (a.handles + b.handles > 2) return false;
  return a.usage.every((p) => p.used + usedBy(b, p) <= p.have);
}

export const COACH_PAIR_PREFIX = 'coach-';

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
  for (let i = 0; i + 1 < items.length; i++) {
    const a = items[i],
      b = items[i + 1];
    if (
      a.sets !== b.sets ||
      ctx.exercises.find((ex) => ex.id === a.exId)?.group ===
        ctx.exercises.find((ex) => ex.id === b.exId)?.group
    )
      continue;
    if (!canPreassemble(a, b, ctx)) continue;
    return items.map((item, j) =>
      j === i
        ? { ...item, superset: 'A', rest: 20 }
        : j === i + 1
          ? { ...item, superset: 'A' }
          : item,
    );
  }
  return items;
}
