import { suggestPlateMode } from '@/domain/plates';
import { plateInitialWeight, plateTarget } from '@/domain/session';
import type { ActiveEntry, Unit } from '@/domain/types';
import { COACH_PAIR_PREFIX, pairMount } from '@/features/coach/mounts';
import { active, equipment, exercises, rememberPlateMode, settings } from '@/state/store';
import { Modal } from './Modal';
import { Plates } from './Plates';

export interface PlatesModalProps {
  entry: ActiveEntry;
  /** Los pesos de esta sesión ya se guardan en esta unidad. */
  unit: Unit;
  onClose: () => void;
  /** Peso listo para aplicar, en la unidad fija de la sesión. */
  onUse: (weight: number) => void;
}

export function PlatesModal({ entry, unit, onClose, onUse }: PlatesModalProps) {
  const s = settings.value;
  const ex = exercises.value.find((item) => item.id === entry.exId);
  const mode = suggestPlateMode(ex ?? { name: entry.name }, {
    saved: s.plateModes[entry.exId],
    hasAdjustableDumbbells: equipment.value.mancuernas_ajustables === true,
    hasBarbell: equipment.value.barra_olimpica === true,
  });
  const entries = entry.superset?.startsWith(COACH_PAIR_PREFIX)
    ? (active.value?.entries.filter((e) => e.superset === entry.superset) ?? [])
    : [];
  const items = entries.map((e) => ({
    exId: e.exId,
    recommendation: {
      sets: e.sets.map((set) => ({ weight: set.weight === '' ? null : set.weight })),
    },
  }));
  const plan =
    items.length === 2
      ? pairMount(items[0], items[1], {
          settings: { ...s, units: unit },
          exercises: exercises.value,
          equipment: equipment.value,
        })
      : null;
  const position = entries.findIndex((e) => e.exId === entry.exId);
  return (
    <Modal title={`Discos · ${entry.name}`} onClose={onClose}>
      <Plates
        paired={
          plan && position >= 0 && plan.mounts.every((m) => m.solution)
            ? { plan, position }
            : undefined
        }
        plates={s.plates}
        bars={s.bars}
        unit={unit}
        initialTarget={plateInitialWeight(entry) || ''}
        initialMode={mode}
        series={plateTarget(entry) + 1}
        exerciseId={entry.exId}
        exerciseEquip={ex?.equip}
        exerciseName={entry.name}
        onModeChange={(mode) => rememberPlateMode(entry.exId, mode)}
        onUse={onUse}
      />
    </Modal>
  );
}
