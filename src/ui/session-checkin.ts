import { supersetPosition } from '@/domain/supersets';
import type { PlanItem, RoutineItem, Unit } from '@/domain/types';

export interface SessionCheckIn {
  energy: number;
  sleepHours: number;
  minutes: number;
  soreness: string;
}

/** Turno explícito que acompaña la propuesta actual, sin modificar el plan guardado. */
export function sessionCheckInPrompt(
  checkIn: SessionCheckIn,
  items: readonly PlanItem[],
  nameOf: (id: string) => string,
  unit: Unit = 'kg',
  timed: (id: string) => boolean = id => id === 'plancha',
): string {
  const plan = items
    .map((item, index) => {
      const id = item.exId ?? '';
      const label = item.name || nameOf(id) || id || 'Ejercicio';
      const pair = supersetPosition(items, index);
      const block = pair ? `, superserie ${pair.letter} (${pair.position}/${pair.size})` : '';
      const loads = item.recommendation?.sets.map(set => set.weight) ?? [];
      const load = new Set(loads).size > 1
        ? `, cargas por serie ${loads.map(w => w ?? 'sin fijar').join('/')} ${item.sourceUnit ?? unit}`
        : item.weight == null ? '' : `, carga prevista ${item.weight} ${item.sourceUnit ?? unit}`;
      const targets = item.targetReps?.length ? `, objetivos ${item.targetReps.join('/')}` : '';
      return `- ${label}: ${item.sets ?? 3} series, ${item.repMin ?? (timed(id) ? 30 : 8)}-${item.repMax ?? (timed(id) ? 60 : 12)} ${timed(id) ? 'segundos' : 'repeticiones'}, descanso ${item.rest ?? 90} s${load}${targets}${block}`;
    })
    .join('\n');
  return [
    'Ajusta SOLO la sesión de hoy según este check-in. Devuelve la sesión completa en el formato de tarea suggest. Conserva los ejercicios y su orden si son adecuados. Omite o sustituye movimientos incompatibles con las molestias indicadas. Ajusta series, repeticiones, descanso o carga solo si hace falta. No cambies ninguna rutina ni el calendario.',
    `Energía: ${checkIn.energy}/5.`,
    `Sueño: ${checkIn.sleepHours} horas.`,
    `Tiempo disponible: ${checkIn.minutes} minutos.`,
    `Molestias: ${checkIn.soreness.trim() || 'ninguna indicada'}.`,
    `Sesión actual: ${items.length ? `\n${plan}` : 'sin ejercicios'}`,
  ].join('\n');
}

/** La aceptación solo inicia una sesión temporal; no escribe en el calendario. */
export function checkInRoutineItems(items: readonly RoutineItem[]): RoutineItem[] {
  return items.map((item) => ({ ...item }));
}
