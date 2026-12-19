import { useMemo } from 'preact/hooks';
import { fmtN } from '@/domain/format';
import type { PlateGroup } from '@/domain/plates';
import type { Unit } from '@/domain/types';
import { fromKg } from '@/domain/units';
import { pairMount, type Mount, type PairMount } from '@/features/coach/mounts';
import { proposalMount } from '@/features/coach/weights';
import { equipment, exercises, settings } from '@/state/store';

function distribution(mount: Mount) {
  const s = mount.solution;
  if (!s) return 'Peso corporal';
  function describe(discs: PlateGroup[]) {
    return (
      discs
        .filter((p, i) => i === discs.indexOf(p))
        .map((p) => `${discs.filter((d) => d === p).length} × ${fmtN(p.srcW)} ${p.srcUnit}`)
        .join(' + ') || 'sin discos'
    );
  }
  const parts = s.perHole.flatMap((p) => Array<PlateGroup>(p.n).fill(p));
  if (mount.kind === 'interior')
    return `Barra del kit · por lado: exterior ${describe(parts.slice(0, mount.outer))}, interior ${describe(parts.slice(mount.outer))}`;
  const label =
    mount.kind === 'kit'
      ? 'Barra del kit · solo exteriores'
      : mount.kind === 'olimpica'
        ? 'Barra olímpica'
        : mount.kind === 'ez'
          ? 'Barra EZ'
          : mount.kind === 'iron'
            ? 'Mango de hierro'
            : mount.handles === 2
              ? 'Dos mancuernas'
              : 'Una mancuerna del kit';
  return `${label} · ${s.mode === 'bar' ? 'por lado' : 'por extremo'}: ${describe(parts)}`;
}

export function PairInfo({ plan, unit, letter }: { plan: PairMount; unit: Unit; letter?: string }) {
  return (
    <details class="pair-info" open={!letter && plan.alternative}>
      <summary>
        {letter ? `SS ${letter} · ` : 'Superserie · '}
        {plan.shared ? 'Reutiliza el montaje' : 'Prepara ambos montajes'}
      </summary>
      {plan.alternative && <div>Reparto ajustado para usar los discos disponibles.</div>}
      {plan.mounts.map((m, i) => (
        <p key={i}>
          <strong>
            {m.name}
            {m.solution &&
              ` · ${fmtN(fromKg(m.solution.achieveKg, unit), 2)} ${unit}${m.handles === 2 && m.kind === 'db' ? ' por mano' : ''}`}
          </strong>
          <br />
          {distribution(m)}
        </p>
      ))}
    </details>
  );
}

export function ProposalPair({
  letter,
  first,
  second,
  unit,
}: {
  letter: string;
  first: unknown;
  second: unknown;
  unit?: Unit;
}) {
  const s = settings.value,
    library = exercises.value,
    equip = equipment.value;
  const plan = useMemo(
    () =>
      pairMount(proposalMount(first, library), proposalMount(second, library), {
        settings: { ...s, units: unit ?? s.units },
        exercises: library,
        equipment: equip,
      }),
    [first, second, unit, s, library, equip],
  );
  if (!plan || plan.mounts.some((m) => !m.solution)) return null;
  return <PairInfo plan={plan} unit={unit ?? s.units} letter={letter} />;
}
