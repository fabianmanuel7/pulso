import { useMemo } from 'preact/hooks';
import { livePair } from '@/state/pairs';
import { separatePair } from '@/state/session';
import { active, equipment, exercises, settings } from '@/state/store';
import { PairInfo } from './PairInfo';

/** La compatibilidad depende de las series pendientes y del material actual.
 * Un cambio de teclado se puede corregir antes de confirmar el registro. */
export function LivePair({ index, onPlates }: { index: number; onPlates: () => void }) {
  const session = active.value;
  const pair = useMemo(() => {
    const current = session && livePair(session, index);
    return current && { plan: current.resolve(), letter: current.group.letter };
  }, [session, index, settings.value, equipment.value, exercises.value]);
  if (!session || !pair) return null;
  if (pair.plan)
    return pair.plan.mounts.every((m) => m.solution) ? (
      <PairInfo plan={pair.plan} letter={pair.letter} unit={session.unit} />
    ) : null;
  return (
    <div class="pair-conflict">
      <span role="status">
        Hay que cambiar el montaje. Al marcar la serie se separarán los ejercicios.
      </span>
      <div class="row wrap">
        <button type="button" class="btn sm" onClick={onPlates}>
          Revisar discos
        </button>
        <button type="button" class="btn sm quiet" onClick={() => separatePair(index)}>
          Separar ahora
        </button>
      </div>
    </div>
  );
}
