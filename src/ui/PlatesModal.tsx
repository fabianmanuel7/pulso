import { suggestPlateMode } from '@/domain/plates';
import { plateInitialWeight, plateTarget } from '@/domain/session';
import type { ActiveEntry, Unit } from '@/domain/types';
import { livePair } from '@/state/pairs';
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
  const current = active.value;
  const pair = current ? livePair(current, current.entries.indexOf(entry)) : null;
  return (
    <Modal title={`Discos · ${entry.name}`} onClose={onClose}>
      <Plates
        paired={pair ?? undefined}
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
