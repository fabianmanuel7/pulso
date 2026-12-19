import { inventory, type PlateSolution, type PlateUsage } from '@/domain/plates';
import type { PlateStock } from '@/domain/types';

/** Al redistribuir discos solo cambia su composición. La carga del solver
 * individual, su tope y el escalón siguiente deben permanecer intactos. */
export function redistribute(
  a: PlateSolution,
  b: PlateSolution,
  limits: [number, number],
  plates: readonly PlateStock[],
): [PlateSolution, PlateSolution] | null {
  const stock = inventory(plates).filter((item) => item.discs >= 2);
  const count = (used: PlateUsage[], item: (typeof stock)[number]) =>
    used.find((p) => p.srcUnit === item.srcUnit && p.srcW === item.srcW)?.used ?? 0;
  if (stock.every((item) => count(a.usage, item) + count(b.usage, item) <= item.discs))
    return [a, b];

  // Unidades enteras iguales a las del solver. No admitimos otra carga
  // simplemente porque las dos se vean iguales al redondear en la pantalla.
  const mass = (kg: number) => Math.round(kg * 1e9);
  const required = (s: PlateSolution) => s.perHole.reduce((sum, p) => sum + p.n * mass(p.kg), 0);
  const sizes = stock.map((p) => mass(p.kg));
  const suffix = Array<number>(stock.length + 1).fill(0);
  for (let i = stock.length - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + sizes[i] * stock[i].discs;
  const left = sizes.map(() => 0),
    right = sizes.map(() => 0);
  const failed = new Set<string>();
  // Los inventarios grandes importados no deben bloquear la interfaz. Si no
  // se encuentra una solución comprobada, se entrenan por separado.
  let budget = 50000;
  function search(i: number, x: number, y: number, l: number, r: number): boolean {
    if (!x && !y) {
      left.fill(0, i);
      right.fill(0, i);
      return true;
    }
    if (
      i === stock.length ||
      x * a.places + y * b.places > suffix[i] ||
      x > l * sizes[i] ||
      y > r * sizes[i]
    )
      return false;
    const key = [i, x, y, l, r].join('/');
    if (failed.has(key)) return false;
    const n = stock[i].discs,
      w = sizes[i];
    for (let u = Math.min(l, Math.floor(n / a.places), Math.floor(x / w)); u >= 0; u--) {
      const available = n - u * a.places;
      for (let v = Math.min(r, Math.floor(available / b.places), Math.floor(y / w)); v >= 0; v--) {
        if (--budget < 0) return false;
        left[i] = u;
        right[i] = v;
        if (search(i + 1, x - u * w, y - v * w, l - u, r - v)) return true;
      }
    }
    failed.add(key);
    return false;
  }
  if (!search(0, required(a), required(b), ...limits)) return null;
  function apply(s: PlateSolution, counts: number[]): PlateSolution {
    const perHole = stock.flatMap(({ kg, srcW, srcUnit }, i) =>
      counts[i] ? [{ kg, srcW, srcUnit, n: counts[i] }] : [],
    );
    const usage = stock.flatMap(({ kg, srcW, srcUnit, discs }, i) =>
      counts[i] ? [{ kg, srcW, srcUnit, used: counts[i] * s.places, have: discs }] : [],
    );
    const discsPerHole = counts.reduce((sum, n) => sum + n, 0);
    return { ...s, perHole, usage, discsPerHole, discsTotal: discsPerHole * s.places };
  }
  return [apply(a, left), apply(b, right)];
}
