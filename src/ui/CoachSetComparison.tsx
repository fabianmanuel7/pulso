import { isTimedEntry, lastEntry } from '@/domain/analytics';
import type { Exercise, Unit } from '@/domain/types';
import { toKg } from '@/domain/units';
import { sessions } from '@/state/store';

/** Solo compara series en el mismo orden, unidad de medida y lastre.
 * Un mensaje antiguo no debe tomar como referencia una sesión posterior. */
export function CoachSetComparison({
  exercise,
  targets,
  count,
  weight,
  unit,
  timestamp,
}: {
  exercise: Exercise;
  targets: unknown;
  count: number;
  weight: number | null;
  unit?: Unit;
  timestamp: string;
}) {
  const timed = !!exercise.tags?.includes('isometrico');
  if (
    !(timed || exercise.bw) ||
    !Array.isArray(targets) ||
    targets.length !== count ||
    !count ||
    count > 12 ||
    !targets.every((n) => Number.isInteger(n) && n > 0)
  )
    return null;
  const before = Date.parse(timestamp);
  const previous = lastEntry(
    sessions.value.filter(
      (s) =>
        !s.demo &&
        s.source !== 'demo' &&
        Date.parse(s.endedAt || s.startedAt) <= before &&
        s.entries.some((e) => e.exId === exercise.id && e.sets.some((set) => set.done)),
    ),
    exercise.id,
  );
  if (!previous || previous.session.partial || timed !== isTimedEntry(previous.entry)) return null;
  const { entry, session } = previous;
  if (
    entry.sets.length !== count ||
    entry.sets.some(
      (set, i) =>
        !set.done ||
        !(set.reps > 0) ||
        (set.setIndex ?? i) !== i ||
        Math.abs(toKg(set.weight ?? 0, session.unit) - toKg(weight ?? 0, unit ?? session.unit)) >=
          0.05,
    )
  )
    return null;
  return (
    <div
      class="coach-sets"
      role="group"
      aria-label={timed ? 'Segundos por serie' : 'Repeticiones por serie'}
    >
      <div style={{ gridTemplateColumns: `auto repeat(${count}, minmax(34px, 1fr))` }}>
        <span>Última vez</span>
        {entry.sets.map((s, i) => (
          <span key={i}>{s.reps}</span>
        ))}
        <span>Objetivo</span>
        {targets.map((n, i) => (
          <strong key={i} class={n !== entry.sets[i].reps ? 'changed' : ''}>
            {n}
          </strong>
        ))}
      </div>
    </div>
  );
}
