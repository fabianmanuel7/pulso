import { useMemo } from 'preact/hooks';
import { fmtN } from '@/domain/format';
import { exerciseBars, inventory, plateSteps, suggestPlateMode } from '@/domain/plates';
import { livePair } from '@/state/pairs';
import { applyPlateWeight, editSet } from '@/state/session';
import { active, equipment, exercises, settings } from '@/state/store';

export function WeightSteps({
  index,
  series,
  focused,
  guard,
}: {
  index: number;
  series: number;
  focused?: boolean;
  guard?: () => boolean;
}) {
  const session = active.value;
  const prefs = settings.value;
  const material = equipment.value;
  const library = exercises.value;
  // El cronómetro repinta la vista cada segundo, sin cambiar el montaje.
  const controls = useMemo(() => {
    const entry = session?.entries[index];
    const set = entry?.sets[series];
    if (!session || !entry || !set) return null;
    const { unit } = session;
    const current = Number(set.weight);
    const exercise = library.find((ex) => ex.id === entry.exId);
    const mode = suggestPlateMode(exercise ?? { name: entry.name }, {
      saved: prefs.plateModes[entry.exId],
      hasAdjustableDumbbells: material.mancuernas_ajustables === true,
      hasBarbell: material.barra_olimpica === true,
    });
    const usePlates =
      mode !== 'none' && material.discos !== false && inventory(prefs.plates).length > 0;
    const pair = usePlates ? livePair(session, index) : null;
    const bars = exerciseBars(prefs.bars, exercise);
    const plan = pair?.resolve();
    const iron = pair && plan?.mounts[pair.position]?.kind === 'iron';
    // Si comparten la única barra o ambos mangos, cualquier cambio unilateral
    // obliga a desmontar. Evita resolver el inventario entero en cada pulsación.
    const fixed =
      plan?.shared &&
      !bars.spareIron &&
      (plan.mounts[0].kind !== 'db' || plan.mounts.some((m) => m.handles === 2));
    const steps = !usePlates
      ? null
      : fixed
        ? [undefined, undefined]
        : plateSteps(
            current,
            { unit, mode, bars: iron ? { ...bars, iron: true } : bars, plates: prefs.plates },
            pair ? (weight) => !!pair.resolve(weight) : undefined,
          );
    return { unit, mode, current, steps, pair };
  }, [session, prefs, material, library, index, series]);
  if (!controls) return null;
  const { unit, mode, current, steps, pair } = controls;
  const step = unit === 'lb' ? 5 : 2.5;
  const label = mode === 'db2' ? 'Por mano' : focused ? 'Peso' : 'Serie ' + (series + 1);
  return (
    <div
      class={focused ? 'fw-rep-shortcuts fw-weight-shortcuts' : 'set-weight-nudge'}
      role="group"
      aria-label={`Ajustar peso de la serie ${series + 1}`}
    >
      <span>{label}</span>
      {[-1, 1].map((dir, i) => {
        const next = steps ? steps[i] : Math.max(0, Math.round((current + dir * step) * 100) / 100);
        const caption = steps
          ? (dir < 0 ? '↓ ' : '↑ ') + (next == null ? '—' : fmtN(next, 2) + ' ' + unit)
          : (dir < 0 ? '−' : '+') + fmtN(step, 2) + ' ' + unit;
        return (
          <button
            key={dir}
            type="button"
            class={(focused ? 'btn' : 'btn sm quiet') + (steps ? ' plate-step' : '')}
            disabled={next == null || next === current || next > 999}
            aria-label={`${dir < 0 ? 'Bajar' : 'Subir'} ${label.toLowerCase()}${next == null ? '' : ' a ' + fmtN(next, 2) + ' ' + unit}${pair ? ' en las series pendientes' : ''}`}
            onClick={() => {
              if (next == null || (guard && !guard())) return;
              if (pair) applyPlateWeight(index, next);
              else editSet(index, series, 'weight', next);
            }}
          >
            {caption}
          </button>
        );
      })}
    </div>
  );
}
