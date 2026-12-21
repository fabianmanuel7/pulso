import { fmtN } from '@/domain/format';
import { active, applyPendingWeight } from '@/state/session';
import { toast } from './toast';

export function ApplyPendingWeight({ index, onClose }: { index: number; onClose: () => void }) {
  const session = active.value;
  const pending = session?.entries[index]?.sets.filter((set) => !set.done);
  if (!session || !pending || pending.length < 2) return null;
  const weight = pending[0].weight;
  const amount = weight === '' ? '' : `${fmtN(weight, 2)} ${session.unit}`;
  return (
    <button
      type="button"
      class="btn sm ghost"
      disabled={weight === '' || pending.every((set) => set.weight === weight)}
      onClick={() => {
        if (applyPendingWeight(index)) {
          onClose();
          toast(`${amount} en las ${pending.length} series pendientes`, { kind: 'ok' });
        }
      }}
    >
      Aplicar a pendientes{amount && ' · ' + amount}
    </button>
  );
}
