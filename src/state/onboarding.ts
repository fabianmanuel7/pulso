/**
 * Onboarding de primera vez (`meta.onboarded`).
 *
 * antes lo hacía todo dentro del modal (); aquí la lógica
 * se separa de la UI para poder probarla sin DOM: el modal solo recoge los
 * valores y llama a `applyOnboarding`.
 *
 * Ojo: `meta.onboarded` lo escribía ANTES solo `importState` (`store.ts`), así
 * que sin este módulo un usuario nuevo nunca veía el modal y la clave se
 * quedaba `false` para siempre.
 */
import { equipPreset } from '@/domain/data';
import {
  addRoutine,
  applyEquipment,
  exercises,
  schedule,
  sessions,
  setDay,
  setMeta,
  setSettingsPath,
} from '@/state/store';
import { today } from '@/domain/dates';
import { firstRoutineForOnboarding } from '@/domain/onboarding-helpers';

/** Lo que el usuario elige en el modal (los mismos campos que antes). */
export interface OnboardingValues {
  name: string;
  goal: string;
  days: number;
  units: string;
  /** preset de material: `basico | gym | todo | ninguno` */
  equip: string;
}

/** Marca el onboarding como visto (los dos caminos de salida del modal). */
export function markOnboarded(): void {
  setMeta({ onboarded: true });
}

/** Conserva los planes del usuario y permite sustituir el ejemplo de bienvenida. */
export function canScheduleFirstRoutine(): boolean {
  const iso = today();
  const day = schedule.value[iso];
  if (sessions.value.some((session) => session.date === iso)) return false;
  if (!day) return true;
  if (day.status && day.status !== 'planned') return false;
  if (day.type === 'descanso' || (Array.isArray(day.plan) && day.plan.length)) return false;
  return day.routineId === 'rt-personal-kroc' || (!day.routineId && !day.title);
}

export function applyOnboarding(values: OnboardingValues | null): void {
  markOnboarded();
  if (!values) return;
  setSettingsPath('name', values.name);
  setSettingsPath('goal', values.goal);
  setSettingsPath('daysPerWeek', values.days);
  setSettingsPath('units', values.units);
  const selectedEquipment = equipPreset(values.equip);
  applyEquipment(selectedEquipment);

  const draft = firstRoutineForOnboarding(exercises.value, selectedEquipment, values.goal);
  if (!draft.items.length) return;
  const routine = addRoutine({
    name: draft.name,
    focus: draft.focus,
    source: draft.source,
    notes: draft.notes,
    items: draft.items.map((item) => ({ ...item })),
  });
  if (canScheduleFirstRoutine()) {
    setDay(today(), {
      routineId: routine.id,
      title: routine.name,
      type: 'entreno',
      status: 'planned',
      source: 'manual',
    });
  }
}
