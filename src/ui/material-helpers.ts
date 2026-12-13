import { EQUIPMENT } from '@/domain/catalog';
import { equipCats, type EquipmentMap } from '@/domain/data';
import { norm } from '@/domain/text';
import type { PlateStock } from '@/domain/types';

/** Se busca también por el nombre del grupo y las pistas del catálogo. */
export function materialGroups(query: string, equipment: EquipmentMap) {
  const words = norm(query).split(' ');
  return equipCats()
    .map((cat) => {
      const items = EQUIPMENT.filter((item) => item.cat === cat);
      const matches = items.filter((item) => {
        const text = norm([cat, item.label, item.hint].join(' '));
        return words.every((word) => text.includes(word));
      });
      return {
        cat,
        matches,
        count: items.length,
        active: items.filter((item) => equipment[item.key]).length,
      };
    })
    .filter((group) => group.matches.length > 0);
}

/** Distingue el campo aún vacío de una cantidad escrita de cero. */
export function plateDraft(
  weight: string,
  quantity: string,
  unit: PlateStock['unit'],
  on: boolean,
): PlateStock | null {
  const w = Number(weight);
  const discs = Number(quantity);
  if (
    !Number.isFinite(w) ||
    w <= 0 ||
    !quantity.trim() ||
    !Number.isSafeInteger(discs) ||
    discs < 0
  )
    return null;
  return { w, unit, discs, on };
}
