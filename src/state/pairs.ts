import { groupOf } from '@/domain/supersets';
import type { ActiveSession, BarWeights, PlateModeKey } from '@/domain/types';
import { COACH_PAIR_PREFIX, pairMount, type PairMount } from '@/features/coach/mounts';
import { equipment, exercises, settings } from './store';

/** Antes de completar B, A sigue ocupando sus discos y mangos, incluso en
 * la última ronda. Ignora las rondas cerradas al cambiar de peso. */
export function livePair(session: ActiveSession, index: number) {
  const group = groupOf(session.entries, index);
  if (!group?.id.startsWith(COACH_PAIR_PREFIX) || group.indices.length !== 2) return null;
  const entries = group.indices.map((i) => session.entries[i]);
  if (entries.some((e) => e.exactRepeat)) return null;
  const position = group.indices.indexOf(index);
  const open = entries.map((entry, i) =>
    entry.sets.filter((set, j) => {
      const other = entries[1 - i].sets[j];
      return other && (!set.done || !other.done);
    }),
  );
  if (!open[0].length) return null;
  const s = settings.value;
  const library = exercises.value;
  const material = equipment.value;
  function resolve(
    weight?: number,
    mode?: PlateModeKey,
    bars: BarWeights = s.bars,
  ): PairMount | null {
    const candidate = entries.map((entry, i) => ({
      exId: entry.exId,
      recommendation: {
        sets: open[i].map((set) => ({
          weight:
            weight !== undefined && position === i && !set.done
              ? weight
              : set.weight === ''
                ? null
                : set.weight,
        })),
      },
    }));
    const plateModes = mode ? { ...s.plateModes, [entries[position].exId]: mode } : s.plateModes;
    return pairMount(candidate[0], candidate[1], {
      settings: { ...s, bars, plateModes, units: session.unit },
      exercises: library,
      equipment: material,
    });
  }
  return { group, position, resolve };
}

/** Cambia solo la copia de la sesión, nunca la rutina ni el historial. */
export function splitLivePair(session: ActiveSession, index: number): ActiveSession {
  const pair = livePair(session, index);
  if (!pair) return session;
  const { id, indices } = pair.group;
  const entries = session.entries.map((entry, i) => {
    if (!indices.includes(i)) return entry;
    const copy = { ...entry };
    delete copy.superset;
    if (copy.restSec != null && copy.restSec <= 30)
      copy.restSec =
        exercises.value.find((ex) => ex.id === copy.exId)?.rest ?? settings.value.restDefault;
    return copy;
  });
  const plan = session.plan?.map((item) => {
    if (item.superset !== id) return item;
    const copy = { ...item };
    delete copy.superset;
    const match = indices.find((i) => entries[i].exId === item.exId);
    if (match !== undefined) copy.rest = entries[match].restSec ?? undefined;
    return copy;
  });
  return { ...session, entries, ...(plan ? { plan } : {}) };
}

export function checkLivePair(session: ActiveSession, index: number): ActiveSession {
  const pair = livePair(session, index);
  return pair && !pair.resolve() ? splitLivePair(session, index) : session;
}
