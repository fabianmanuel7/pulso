/**
 * Helpers puros de la vista Rutinas: todo lo que se puede verificar sin DOM.
 *
 * Van aparte del componente porque aquí vive la parte con casos borde:
 *
 * - **La propuesta del coach llega como texto** (`runCoachTask` devuelve prosa/JSON
 *   que el modelo se inventa un poco), así que hay que normalizarla y resolver cada
 *   nombre contra la biblioteca: lo que resuelva, al aplicarlo (`applySuggestionAsRoutine`)
 *   no se cae; lo que no, se pinta marcado para que se vea antes de aplicar.
 * - **La búsqueda de ejercicios** tolera tildes, faltas de ortografía y búsquedas
 *   por grupo muscular, igual que la  (`U.similarity`).
 * - **La generación local** («Generar auto», sin API key) monta la rutina desde una
 *   plantilla del catálogo y resuelve el peso con `suggestWeight`: es `S.routineFromTemplate`
 *   + `richItems`, con el ajuste por objetivo del modal `routines:generate`.
 * - **Agendar** propone el próximo día libre del calendario y valida el ISO del input.
 */

import { addDays } from '@/domain/dates';
import { orderForMounts } from '@/features/coach/mounts';
import {
  firstString,
  normalizeCoachRoutineItem,
  readCoachRoutineProposal,
} from '@/domain/coach-routine';
import { findExercise, GOAL_REPS, GOAL_REST, GOAL_SETS, groupLabel } from '@/domain/data';
import { matchExercise } from '@/domain/match';
import { clamp, int, num } from '@/domain/num';
import { richItems, routineFromTemplate } from '@/domain/plan';
import type { PlanInput } from '@/domain/plan';
import { norm, similarity } from '@/domain/text';
import type { Exercise, RoutineItem, RoutineTemplate, Session } from '@/domain/types';
import type { ScheduleDay } from '@/state/store';

import { dayState } from './calendar-helpers';

/** Cuántos ejercicios devuelve la búsqueda por defecto. */
export const SEARCH_LIMIT = 8;

/* ---------- borrador para editar un día del calendario ---------- */

/** Borrador aislado para editar los ejercicios de un día del calendario. */
export interface RoutineEditDraft {
  iso: string;
  name: string;
  focus: string;
  source?: string;
  items: RoutineItem[];
}

/** Solicitud efímera: editar un día no debe modificar una rutina compartida. */
const routineDraftEditRequests = new Map<string, RoutineEditDraft>();

export function requestEditRoutineDraft(draft: RoutineEditDraft, profileId: string): void {
  routineDraftEditRequests.set(profileId, {
    ...draft,
    items: draft.items.map((item) => ({ ...item })),
  });
}

export function takeRoutineEditDraft(profileId: string): RoutineEditDraft | null {
  const draft = routineDraftEditRequests.get(profileId) ?? null;
  routineDraftEditRequests.delete(profileId);
  return draft;
}

/* ---------- búsqueda de ejercicios ---------- */

/** Puntuación 0-1 de un ejercicio frente a lo escrito (nombre o grupo muscular). */
function score(query: string, ex: Exercise): number {
  return Math.max(
    similarity(query, ex.name),
    similarity(query, `${groupLabel(ex.group)} ${ex.name}`),
  );
}

/**
 * Ejercicios que encajan con lo escrito, ordenados de mejor a peor.
 *
 * `query` vacío devuelve los primeros de la biblioteca (para que el selector no
 * aparezca en blanco), **con los ★ primero**; con texto, el desempate es
 * puntuación → ★ → nombre. `exclude` evita los que ya están en la rutina.
 */
export function matchExercises(
  query: string,
  library: readonly Exercise[],
  exclude: readonly string[] = [],
  limit = SEARCH_LIMIT,
): Exercise[] {
  const q = norm(query);
  const skip = new Set(exclude);
  const pool = library.filter((ex) => ex.hidden !== true && !skip.has(ex.id));
  /* estable: sin ★ el orden de la semilla se conserva tal cual */
  const byFav = (a: Exercise, b: Exercise): number =>
    (b.fav === true ? 1 : 0) - (a.fav === true ? 1 : 0);
  if (!q) return [...pool].sort(byFav).slice(0, limit);
  return pool
    .map((ex) => ({ ex, s: score(q, ex) }))
    .filter((hit) => hit.s >= 0.4)
    .sort((a, b) => b.s - a.s || byFav(a.ex, b.ex) || a.ex.name.localeCompare(b.ex.name))
    .slice(0, limit)
    .map((hit) => hit.ex);
}

/* ---------- números en inputs ---------- */

/**
 * Lee un `<input type="number">`: vacío o basura → `fallback`, y siempre acotado
 * a `[min, max]`. El vacío no puede dar `0` (el 0 es un peso real, no "sin poner").
 */
export function bounded(raw: string, min: number, max: number, fallback: number): number {
  const text = String(raw ?? '').trim();
  const value = text === '' ? fallback : int(text, fallback);
  return clamp(value, min, max);
}

/** Peso base de un item: vacío → `null` (sin peso), nunca `0`. */
export function weightOrNull(raw: string): number | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const value = num(text, Number.NaN);
  return Number.isFinite(value) ? value : null;
}

/* ---------- rutinas: datos para pintar ---------- */

/** Total de series que prescribe una rutina (cada item sin `sets` vale 3, como antes). */
export function routineSets(items: readonly RoutineItem[] | undefined): number {
  return (items ?? []).reduce((total, item) => total + int(item.sets, 3), 0);
}

/** Badge del origen de la rutina: `ia` → IA, `generador` → auto, lo demás → manual. */
export function sourceBadge(source: unknown): { cls: string; label: string } {
  const value = typeof source === 'string' ? source : '';
  if (value === 'ia') return { cls: 'badge a', label: 'IA' };
  if (value === 'generador') return { cls: 'badge', label: 'auto' };
  return { cls: 'badge', label: 'manual' };
}

/** La sesión más reciente que arrancó desde esa rutina (o `null`: nunca usada). */
export function lastUsed(sessions: readonly Session[], routineId: string): Session | null {
  let best: Session | null = null;
  for (const session of sessions) {
    if (session.routineId !== routineId) continue;
    if (!best || sessionKey(session) > sessionKey(best)) best = session;
  }
  return best;
}

/** Clave de ordenación de una sesión: fecha (YYYY-MM-DD) y luego inicio. */
function sessionKey(session: Session): string {
  return `${session.date}|${session.startedAt ?? ''}`;
}

/* ---------- propuesta del coach ---------- */

/** Un ejercicio propuesto, ya en números y con el nombre resuelto. */
export interface SuggestionExercise {
  /** ID canónico cuando se resolvió; conserva un `exId` inválido si venía en la propuesta. */
  exId?: string;
  /** Evita volver a interpretar como nombre un ID desconocido mostrado en preview. */
  idOnly?: boolean;
  /** Nombre tal y como se va a guardar (el de la biblioteca si se pudo resolver) */
  name: string;
  /** ¿Está en la biblioteca? Si no, `applySuggestionAsRoutine` lo omitirá */
  matched: boolean;
  sets: number;
  repMin: number;
  repMax: number;
  rest: number;
  weight: number | null;
  notes: string;
  /** id del par de superserie, tal cual lo mandó el coach (`A`, `B`…) o `null` */
  superset?: string | null;
}

/** Propuesta de rutina del coach, lista para pintar y para aplicar. */
export interface RoutineSuggestion {
  title: string;
  focus: string;
  notes: string;
  source: string;
  rationale: string[];
  exercises: SuggestionExercise[];
}

/**
 * Nombre de la biblioteca para el que ha escrito el modelo, con el matcher
 * ÚNICO de `domain/match` (umbral 0,85 + veto por conflicto de atributos):
 *
 * - `exact`/`fuzzy` → se conserva el nombre de la biblioteca y `matched: true`
 *   (así, al aplicar la propuesta, el nombre ya resuelve exacto);
 * - `none` → se conserva TAL CUAL el nombre del coach y `matched: false`: eso se
 *   pinta con su badge, no se reescribe un ejercicio ni se inventa otro.
 *
 * El veto es lo que impide que «unilateral con mancuerna» caiga en «Kroc Row»
 * bilateral o que «… inclinado» acabe en la versión plana del catálogo.
 */
function resolveName(
  name: string,
  library: readonly Exercise[],
): { id?: string; name: string; matched: boolean } {
  const match = matchExercise(name, library);
  if (match.ex) return { id: match.ex.id, name: match.ex.name, matched: true };
  return { name, matched: false };
}

/**
 * Normaliza la propuesta del coach (`{title, focus?, rationale?, exercises|items}`).
 * Devuelve `null` si la entrada no se parece a una sugerencia o si no queda NI UN
 * ejercicio con nombre (el mismo criterio que `applySuggestionAsRoutine`).
 */
export function toSuggestion(raw: unknown, library: readonly Exercise[]): RoutineSuggestion | null {
  const proposal = readCoachRoutineProposal(raw);
  if (!proposal) return null;

  const exercises: SuggestionExercise[] = [];
  for (const entry of proposal.entries) {
    const name = firstString(entry, ['name', 'exercise', 'ejercicio']);
    const exId = firstString(entry, ['exId']);
    const byId = exId ? library.find((exercise) => exercise.id === exId) : undefined;
    if (!name && !exId) continue;
    const resolved = byId
      ? { id: byId.id, name: byId.name, matched: true }
      : name
        ? resolveName(name, library)
        : { id: exId, name: exId, matched: false };
    const exercise = byId ?? library.find(ex => ex.id === resolved.id);
    const timed = exercise?.tags?.includes('isometrico');
    const normalized = normalizeCoachRoutineItem(
      entry,
      resolved.name,
      timed && exercise
        ? { sets: exercise.sets, repMin: exercise.repMin, repMax: exercise.repMax, rest: exercise.rest, weight: null }
        : { sets: 3, repMin: 8, repMax: 12, rest: 90, weight: null },
      timed,
    );
    exercises.push({
      ...(resolved.id || exId ? { exId: resolved.id || exId } : {}),
      ...(!name && exId && !byId ? { idOnly: true } : {}),
      name: normalized.name,
      matched: resolved.matched,
      sets: normalized.prescription.sets,
      repMin: normalized.prescription.repMin,
      repMax: normalized.prescription.repMax,
      rest: normalized.prescription.rest,
      weight: normalized.prescription.weight,
      notes: normalized.notes,
      /* el par viaja hasta la tarjeta y hasta «Aplicar»: sin esto se guardaba a
         ciegas una rutina con superseries que el usuario nunca vio */
      superset: normalized.superset,
    });
  }
  if (!exercises.length) return null;

  return {
    title: proposal.title,
    focus: proposal.focus,
    notes: proposal.notes,
    source: proposal.source,
    rationale: proposal.rationale,
    exercises,
  };
}

/* ---------- generación local (plantillas, sin API key) ---------- */

/** Rotación que ofrece el selector de «Generar auto» (antes: 0/2/3/5). */
export const ROTATE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '0', label: 'No rotar' },
  { value: '2', label: '2 sesiones' },
  { value: '3', label: '3 sesiones' },
  { value: '5', label: '5 sesiones' },
];

/** Rotación por defecto: pesan las últimas 3 sesiones, como antes. */
export const DEFAULT_ROTATE = 3;

/**
 * Datos que se pintan de una plantilla: cuántos ejercicios trae y a qué grupos
 * toca (el «6 ejercicios · Pecho · Hombros · Tríceps» de la sección Plantillas).
 * El recuento es la suma de la receta, no lo que acabe saliendo: con poco
 * material pueden faltar ejercicios y eso se ve al generar.
 */
export function templateSummary(tpl: RoutineTemplate): { count: number; groups: string } {
  let count = 0;
  const groups: string[] = [];
  for (const pair of tpl.recipe) {
    count += int(pair[1], 0);
    const label = groupLabel(String(pair[0] ?? ''));
    if (label && !groups.includes(label)) groups.push(label);
  }
  return { count, groups: groups.join(' · ') };
}

/** Un ejercicio de la propuesta local, ya resuelto contra la biblioteca. */
export interface AutoItem {
  exId: string;
  name: string;
  /** grupo en castellano (`groupLabel`) */
  group: string;
  sets: number;
  repMin: number;
  repMax: number;
  rest: number;
  /** en `settings.units`; `null` = sin historial del que sugerir */
  weight: number | null;
  /** de dónde sale el peso («última vez 60 kg × 8», «sin historial») */
  basis: string;
  notes: string;
}

/** Rutina local propuesta, lista para pintar y para guardar con `addRoutine`. */
export interface AutoProposal {
  name: string;
  focus: string;
  notes: string;
  source: string;
  items: AutoItem[];
}

/**
 * Rutina generada a partir de una plantilla del catálogo, SIN red y SIN API key
 * (es la vía principal de generación de la pestaña Rutinas).
 *
 * Tres decisiones, todas  (`views-routines.js:115`, modal `routines:generate`):
 *
 * - **Material y prohibiciones**: los elige `routineFromTemplate` → `pickForGroup`,
 *   que solo contempla ejercicios permitidos y disponibles con `input.equipment`.
 * - **Series/reps/descanso por objetivo**: la receta trae los de la biblioteca y aquí
 *   se ajustan a `GOAL_*` (los aislados pierden una serie), que es lo que prometía
 *   el texto del modal.
 * - **Peso**: `richItems` lo resuelve con `suggestWeight` (histórico del usuario) en
 *   la unidad de los ajustes; sin historial queda `null` (la sesión sugerirá luego).
 *
 * Devuelve `null` si la plantilla no existe o si con ese material no sale NI UN
 * ejercicio, igual que el toast «No hay ejercicios disponibles con tu equipo».
 */
export function generateAuto(
  input: PlanInput,
  templateId: string,
  rotate: number | string = DEFAULT_ROTATE,
): AutoProposal | null {
  const draft = routineFromTemplate(input, templateId, {
    rotate: int(rotate, DEFAULT_ROTATE),
    source: 'generador',
  });
  if (!draft || !draft.items.length) return null;

  const goal = input.settings.goal;
  const goalSets = GOAL_SETS[goal] ?? 4;
  const reps = GOAL_REPS[goal] ?? [8, 12];
  const goalRest = GOAL_REST[goal] ?? 90;

  const prescribed = draft.items.map((item) => {
    const ex = findExercise(input.exercises, item.exId);
    if (ex?.tags?.includes('isometrico'))
      return { exId: ex.id, sets: ex.sets, repMin: ex.repMin, repMax: ex.repMax, rest: ex.rest };
    const compound = ex ? ex.type === 'compuesto' : true;
    return {
      exId: item.exId,
      sets: compound ? goalSets : Math.max(3, goalSets - 1),
      repMin: int(reps[0], 8),
      repMax: int(reps[1], 12),
      rest: goalRest,
    };
  });

  const ordered = orderForMounts(richItems(input, prescribed), input);
  const items: AutoItem[] = ordered.map((row) => ({
    exId: row.exId,
    name: row.name,
    group: groupLabel(row.group),
    sets: row.sets,
    repMin: row.repMin,
    repMax: row.repMax,
    rest: row.rest,
    // Un peso fijo en la plantilla anularía la progresión por serie al empezar.
    weight: row.weight > 0 && !row.recommendation?.sets.some(set => set.weight !== row.weight)
      ? row.weight : null,
    basis: row.basis,
    notes: row.notes,
  }));
  if (!items.length) return null;

  return {
    name: draft.name,
    focus: draft.focus,
    notes: draft.notes,
    source: draft.source,
    items,
  };
}

/**
 * Los items de la propuesta como `RoutineItem` para `addRoutine`: se quedan solo
 * con los campos que guarda el estado (los de pantalla —nombre, grupo, `basis`—
 * viven en la propuesta, no en el `localStorage` compartido con antes).
 */
export function autoRoutineItems(items: readonly AutoItem[]): RoutineItem[] {
  return items.map((item) => ({
    exId: item.exId,
    sets: item.sets,
    repMin: item.repMin,
    repMax: item.repMax,
    rest: item.rest,
    weight: item.weight,
    notes: item.notes,
  }));
}

/* ---------- agendar en el calendario ---------- */

/**
 * Primer día (desde `fromIso`, incluido) sin nada planificado ni sesión
 * registrada: es con lo que se abre el picker de «Agendar» (`App.ui.dayPicker`
 *  empezaba en hoy y listaba 14 jornadas).
 *
 * El criterio de "libre" es el del calendario (`dayState(...) === 'free'`), así
 * que un día con sesión encima de un plan vacío NO se propone. Si las `horizon`
 * jornadas siguientes están todas ocupadas se devuelve mañana: el input tiene
 * que nacer con un valor editable.
 */
export function nextFreeDay(
  schedule: Readonly<Record<string, ScheduleDay>>,
  sessions: readonly Session[],
  fromIso: string,
  horizon = 14,
): string {
  const busy = new Map<string, number>();
  for (const session of sessions) {
    const day = session.date || (session.startedAt ?? '').slice(0, 10);
    if (day) busy.set(day, (busy.get(day) ?? 0) + 1);
  }
  const days = clamp(int(horizon, 14), 1, 120);
  for (let i = 0; i < days; i++) {
    const isoDate = addDays(fromIso, i);
    if (dayState(schedule[isoDate], busy.get(isoDate) ?? 0) === 'free') return isoDate;
  }
  return addDays(fromIso, 1);
}

/**
 * Patch que escribe `setDay` al agendar una rutina: la misma semántica de
 * `routines:schedule` + `App.ui.dayPicker`  (`app.js:454`) — rutina,
 * tipo `entreno`, estado `planificado`, el nombre como título y origen manual.
 *
 * Va en helper (y no en línea en el componente) porque `setDay` hace merge: lo
 * que NO se escriba aquí se hereda del día que hubiera.
 */
export function scheduleRoutinePatch(routine: { id: string; name?: string }): Partial<ScheduleDay> {
  return {
    routineId: routine.id,
    type: 'entreno',
    status: 'planned',
    title: typeof routine.name === 'string' && routine.name.trim() ? routine.name : 'Entrenamiento',
    source: 'manual',
    restorePlan: undefined,
  };
}

/** ¿Es un `YYYY-MM-DD` válido que no sea anterior a `fromIso` (hoy)? */
export function validScheduleIso(raw: string, fromIso: string): boolean {
  const value = String(raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return value >= fromIso;
}
