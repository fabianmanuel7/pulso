import { fmtN } from '@/domain/format';
import { endCapacity, inventory, type PlateGroup } from '@/domain/plates';
import type { BarWeights, PlateStock, Settings } from '@/domain/types';

type Mount = NonNullable<Settings['lastMount']>;

export function mountKey(
  session: string | undefined,
  tool: string,
  handleKg: number,
  bars: BarWeights,
  plates: readonly PlateStock[],
) {
  // Solo exteriores e interior + exterior usan el mismo par de mangos.
  const kit = tool === 'interior' || tool === 'kit';
  return JSON.stringify([
    session,
    kit ? 'kit' : tool,
    handleKg,
    kit ? bars.conector : null,
    endCapacity(bars),
    inventory(plates).map(({ srcW, srcUnit, discs }) => [srcW, srcUnit, discs]),
  ]);
}

export function plateLabel(p: Pick<PlateGroup, 'srcW' | 'srcUnit'>) {
  return fmtN(p.srcW, 6) + ' ' + p.srcUnit;
}

export function plateChanges(now: Mount, before?: Mount) {
  if (before?.key !== now.key || !Array.isArray(before.inner) || !Array.isArray(before.outer))
    return null;
  function zone(target: string[], source: string[]) {
    const count = (list: string[], w: string) => list.filter((x) => x === w).length;
    return [...new Set([...source, ...target])]
      .map((w) => ({ w, delta: count(target, w) - count(source, w) }))
      .filter(({ delta }) => delta)
      .sort((a, b) => Math.sign(a.delta) - Math.sign(b.delta))
      .map(({ w, delta }) => (delta > 0 ? 'Añade ' : 'Quita ') + Math.abs(delta) + ' × ' + w)
      .join(' · ');
  }
  return { outer: zone(now.outer, before.outer), inner: zone(now.inner, before.inner) };
}
