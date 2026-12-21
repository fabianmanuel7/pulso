/**
 * Estado de la sesión activa y del descanso. Portado del resto de
 * (lo que  era `S.setActive`, `T.rest` y el bucle de `T.loop`).
 *
 * Escribe en los **mismos sitios** que antes, para que las dos ramas compartan datos:
 *
 * | qué | dónde |
 * |---|---|
 * | sesión en curso | `pulso.state` → `active` (antes la lee igual) |
 * | descanso | `pulso.rest` → `{endsAt,total,label}` o `null` |
 *
 * El descanso se guarda aparte (no dentro del estado) porque cambia cada 15 segundos
 * y no merece reescribir todo el estado; es la misma decisión que.
 *
 * Aquí viven los EFECTOS de lo que deciden las reglas puras de `domain/session.ts` y
 * `domain/rest.ts`: marcar una serie puede arrancar el descanso, el bucle avisa con
 * pitido y vibración, y cerrar la sesión la apila y marca el día en el calendario.
 *
 * El aviso de fin de descanso son **tres capas a propósito** (antes `trainer.js:263`):
 * pitido largo + vibración (`platform/audio.ts`), keep-alive de audio y wake lock
 * (`platform/keepAlive.ts`) y la notificación programada en el service worker
 * (`platform/sw.ts` → `public/sw.js`). Cada una cubre un fallo de la anterior:
 * sin la tercera no hay aviso con el móvil bloqueado de verdad. Todas se respetan
 * con `settings.notify` / `settings.keepAwake`, y ninguna lanza excepciones.
 *
 * OJO con la música de fondo (Spotify…): el keep-alive de audio **solo se
 * enciende mientras corre un descanso** y se apaga en cuanto termina, se cancela
 * o se cierra la sesión (`ff21864`); y en navegadores con service worker ni se
 * enciende, porque el aviso lo programa el SW sin pedir foco de audio (`6361477`).
 * Un `<audio>` encendido toda la sesión atenúa la música de forma permanente.
 */
import { signal } from '@preact/signals';

import { type Suggestion } from '@/domain/analytics';
import { adaptiveLoadOptions, buildAdaptiveDecision } from '@/domain/adaptive';
import { isAvailable } from '@/domain/data';
import { today } from '@/domain/dates';
import { fmtVol } from '@/domain/format';
import type { UnresolvedName } from '@/domain/match';
import { num, round } from '@/domain/num';
import { repeatItems } from '@/domain/repeat-session';
import {
  addRest,
  fromPersisted,
  remainingSec,
  REST_NOTICE_TAG,
  restNoticeBody,
  restNoticeTitle,
  startRest,
  stopRest,
  subRest,
  tickRest,
  toPersisted,
  type PersistedRest,
} from '@/domain/rest';
import {
  addEntry,
  addSet as addSetTo,
  editSetField,
  entriesFromRoutine,
  finishEntry,
  finishSession as finishActive,
  moveEntry,
  normalizeActiveSession,
  plateTarget,
  progress as sessionProgress,
  removeEntry,
  removeSet as removeSetFrom,
  setEntryNotes,
  setRestSec as setRestSecOn,
  setSet,
  startSession,
  toggleSet,
} from '@/domain/session';
import { checkedPairs, COACH_PAIR_PREFIX } from '@/features/coach/mounts';
import { freshSupersetIds, groupOf } from '@/domain/supersets';
import { fromKg, toKg } from '@/domain/units';
import type { ActiveEntry, ActiveSession, PlanItem, RoutineItem, RestState, Session, Unit } from '@/domain/types';
import { parseLiveAdvice, type LiveAdvice, type LiveOpportunity } from '@/features/coach/live';
import { activeProfileId } from '@/state/profiles';
import { beep, ensureAudio, vibrate } from '@/platform/audio';
import {
  keepAliveNeeded,
  keepAliveOff,
  keepAliveOn,
  wakeLockOff,
  wakeLockOn,
} from '@/platform/keepAlive';
import { notifyEnd, pageNotify, requestNotifyPermission } from '@/platform/notify';
import { postToSW } from '@/platform/sw';
import { toast } from '@/ui/toast';
import { checkLivePair, livePair, splitLivePair } from './pairs';
import {
  active,
  commitWorkout,
  currentRestKey,
  discardActive,
  equipment,
  exercises,
  findRoutine,
  onStateReplaced,
  readState,
  tryReadStored,
  sessions,
  settings,
  writeActive,
  writeStored,
  updateSession,
} from '@/state/store';

const NOW = (): number => Date.now();

/**
 * La sesión en curso se reexporta aquí (donde la busca la UI de la sesión) pero
 * **vive en `state/store.ts`**: es la misma signal que escriben `writeActive`,
 * `commitSession` y `refresh`. Antes cada módulo tenía la suya, así que cerrar una
 * sesión dejaba viva la copia del otro y una importación se veía y la otra no.
 */
export { active };

/** Segundos de sesión, para el cronómetro (el bucle los refresca una vez por segundo). */
export const sessionSeconds = signal(0);

/** No escribas `pulso.rest` ni envíes cancel al SW desde una vista obsoleta. */
function forgetRestHere(): void {
  rest.value = stopRest();
  restSeconds.value = 0;
  keepAliveOff();
}

const staleWorkoutNotice = 'El entreno cambió en otra pestaña. Recarga esta pestaña para actualizarla.';

function rejectWorkoutChange(): void {
  forgetRestHere();
  toast(staleWorkoutNotice, { kind: 'warn' });
}

function setActive(next: ActiveSession, editLiveId?: string): boolean {
  // Los efectos de sesión y de descanso sólo siguen si la escritura no es obsoleta.
  const stamped = { ...next, updatedAt: new Date(NOW()).toISOString() };
  if (writeActive(stamped, editLiveId) === 'stale') {
    rejectWorkoutChange();
    return false;
  }
  lastFinished.value = null;
  sessionSeconds.value = elapsed(stamped);
  return true;
}

function elapsed(session: ActiveSession): number {
  return Math.max(0, Math.round((NOW() - new Date(session.startedAt).getTime()) / 1000));
}

/** Aplica una transformación pura y persiste el resultado. */
function update(fn: (session: ActiveSession) => ActiveSession): boolean {
  const current = active.value;
  return !!current && setActive(fn(current), current.id);
}

/**
 * Al arrancar una sesión (antes `T.start` + `app.js:1254`): se pide el permiso de
 * notificaciones y se enciende el wake lock si el ajuste lo deja encendido.
 * Apagar `keepAwake` lo apaga TODO (keep-alive y wake lock).
 *
 * OJO: aquí NO se enciende el keep-alive (antes `ff21864`). El `<audio>` de
 * silencio pide el foco de audio y el sistema atenúa la música de fondo
 * (Spotify…) durante TODA la sesión: solo se enciende mientras corre un
 * descanso (ver `keepAliveWith`).
 */
function startSessionEffects(): void {
  requestNotifyPermission();
  if (settings.value.keepAwake === false) {
    keepAliveOff();
    wakeLockOff();
    return;
  }
  void wakeLockOn();
}

/**
 * Sugerencia adaptativa de sesión: usa el snapshot de la prescripción real, el
 * historial comparable y el inventario/modo conocido del ejercicio.
 */
const suggestForStart = (
  exId: string,
  reps?: number,
  sets?: number,
  prescription?: { repMin: number; repMax: number; weight?: number | null },
  unit: Unit = settings.value.units,
): Suggestion => {
  const preferred = settings.value;
  const ex = exercises.value.find((item) => item.id === exId);
  const repMin = prescription?.repMin ?? (reps ? Math.min(reps, ex?.repMin ?? reps) : ex?.repMin ?? 8);
  const repMax = prescription?.repMax ?? (reps ? Math.max(reps, ex?.repMax ?? reps) : ex?.repMax ?? 12);
  return buildAdaptiveDecision({
    todayIso: today(),
    sessions: sessions.value,
    exId,
    prescription: {
      sets: sets ?? ex?.sets ?? 3,
      repMin,
      repMax,
      ...(prescription?.weight !== undefined ? { weight: prescription.weight } : {}),
    },
    unit,
    ...(preferred.increment > 0 ? {
      increment: unit === preferred.units ? preferred.increment : fromKg(toKg(preferred.increment, preferred.units), unit),
    } : {}),
    plates: preferred.plates,
    bars: preferred.bars,
    bodyweight: ex?.bw,
    timed: ex?.tags?.includes('isometrico'),
    ...adaptiveLoadOptions(ex, preferred, equipment.value),
  });
};

/**
 * Empieza una sesión. Si ya hay una en curso devuelve esa: es lo que hacía antes
 * (`T.start` con una sesión activa no la pisaba) y evita perder un entrenamiento a
 * medias por tocar "empezar" dos veces.
 */
export function startFreeSession(opts: { exIds?: string[]; name?: string } = {}): ActiveSession {
  const current = active.value;
  if (current) return current;
  ensureAudio();
  const created = startSession({
    exercises: exercises.value,
    suggest: suggestForStart,
    exIds: opts.exIds ?? [],
    name: opts.name,
    unit: settings.value.units,
  });
  setActive(created);
  startSessionEffects();
  return created;
}

/** Se validan las cargas finales tras adaptar series, convertir unidades o cambiar el equipo.
 * Los pares del editor manual y las repeticiones exactas quedan fuera. */
function recheckCoachPairs(entries: ActiveEntry[], unit: Unit, plan?: RoutineItem[]) {
  if (!entries.some((entry) => entry.superset?.startsWith(COACH_PAIR_PREFIX))) return;
  const mounts = entries.map((entry) => ({
    exId: entry.exId,
    superset: entry.superset?.startsWith(COACH_PAIR_PREFIX) ? entry.superset : undefined,
    rest: entry.restSec ?? undefined,
    recommendation: {
      sets: entry.sets.map((set) => ({ weight: set.weight === '' ? null : set.weight })),
    },
  }));
  const checked = checkedPairs(mounts, {
    settings: { ...settings.value, units: unit },
    equipment: equipment.value,
    exercises: exercises.value,
  });
  checked.forEach((item, i) => {
    if (!mounts[i].superset || item.superset) return;
    const current = entries[i];
    delete current.superset;
    current.restSec = item.rest;
    const snapshot = plan?.[i];
    if (snapshot?.exId === current.exId) {
      delete snapshot.superset;
      snapshot.rest = item.rest;
    }
  });
}

/**
 * Arranca una sesión desde una rutina guardada. Devuelve `null` si la rutina no
 * existe (quien llama avisa); si ya hay una sesión en curso devuelve ESA, igual que
 * `startFreeSession`: tocar "empezar" dos veces no pisa un entrenamiento a medias.
 *
 * `startSession` deriva los ejercicios de `routine.items` (por eso no hacen falta
 * `exIds`), y el snapshot del plan que guarda ahí es lo que luego permite comparar
 * lo entrenado con lo que prescribía la rutina.
 */
export function startFromRoutine(routineId: string): ActiveSession | null {
  const current = active.value;
  if (current) return current;
  const routine = findRoutine(routineId);
  if (!routine) return null;
  ensureAudio();
  const created = startSession({
    exercises: exercises.value,
    suggest: suggestForStart,
    routine: { id: routine.id, name: routine.name, items: routine.items },
    name: routine.name,
    source: 'plan',
    unit: settings.value.units,
    dayIso: today(),
  });
  recheckCoachPairs(created.entries, created.unit, created.plan);
  setActive(created);
  startSessionEffects();
  return created;
}

/**
 * Arranca una sesión desde un PLAN: el plan de hoy, una repetición («repetición de
 * 24 sep») o la sugerencia del coach. Es el `startFromItems`
 * (`views-train.js:299`), que era `T.start({name, dayIso})` + los items escritos a
 * mano; aquí hace falta menos porque `startSession` ya soporta `opts.plan`.
 *
 * Los items pueden traer `basis`, `reps` concretas y `notes` (los llevan
 * `repeatItems` del dominio y `todayPlan` de `hoy-helpers`): `resolvePlan` los copia al
 * snapshot y a la entrada, así la tarjeta de cada ejercicio dice de dónde sale el
 * peso propuesto. `dayIso` por defecto es hoy, igual que.
 *
 * Si ya hay una sesión en curso devuelve ESA, igual que `startFreeSession`: tocar
 * «Empezar» dos veces no pisa un entrenamiento a medias.
 *
 * Los nombres del plan que NO estén en la biblioteca no se descartan en silencio:
 * salen por `opts.onUnresolved` (matcher de `domain/match`) para que la vista
 * avise, y la sesión arranca con lo que sí resolvió.
 */
export function startFromPlan(
  items: readonly PlanItem[],
  opts: {
    name?: string;
    dayIso?: string;
    onUnresolved?: (items: UnresolvedName[]) => void;
  } = {},
): ActiveSession {
  const current = active.value;
  if (current) return current;
  ensureAudio();
  const created = startSession({
    exercises: exercises.value,
    suggest: suggestForStart,
    plan: items,
    name: opts.name,
    dayIso: opts.dayIso,
    source: 'plan',
    unit: settings.value.units,
    ...(opts.onUnresolved ? { onUnresolved: opts.onUnresolved } : {}),
  });
  if (items.some((item) => item.repeatSets)) {
    for (const entry of created.entries) {
      if (entry.superset?.startsWith(COACH_PAIR_PREFIX)) entry.exactRepeat = true;
    }
  } else {
    recheckCoachPairs(created.entries, created.unit, created.plan);
  }
  setActive(created);
  startSessionEffects();
  return created;
}

/**
 * Punto único para repetir una sesión guardada. Devuelve `null` si ya hay una
 * sesión activa; la UI usa ese resultado para evitar avisar un éxito falso.
 */
export function repeatSession(session: Session, dayIso = today()): ActiveSession | null {
  if (active.value) return null;
  return startFromPlan(repeatItems(session), {
    name: session.name || 'Entrenamiento',
    dayIso,
  });
}

/**
 * Enciende las capas de «móvil bloqueado» (permiso de avisos y wake lock) para la
 * sesión que ya está en `active`. La fusión de `state/sync.ts` escribe la sesión
 * y llama directamente a esta función, así que no hay que volver a ponerla.
 */
export function armSession(): void {
  if (!active.value) return;
  ensureAudio();
  startSessionEffects();
}

/**
 * Índice del ejercicio recién añadido: `SessionCard` lo usa para hacer scroll y
 * marcar la tarjeta con `.new` (1,5 s), igual que `focusEntry`
 * (`views-train.js:274`). Vive aquí y no dentro del componente para que "Añadir
 * rutina" desde la vista de Rutinas también lleve la vista al sitio.
 */
export const justAdded = signal<number | null>(null);

/** La UI limpia la marca al terminar el scroll (si no, repetir el mismo índice no repite el efecto). */
export function clearJustAdded(): void {
  justAdded.value = null;
}

/** La sugerencia de los ejercicios añadidos vive en el mismo marco que la sesión activa. */
function suggestForSession(unit: Unit): Parameters<typeof entriesFromRoutine>[1] {
  return (exId, reps, sets, prescription) => suggestForStart(exId, reps, sets, prescription, unit);
}

/**
 * Añade ejercicios al FINAL de la sesión (nunca toca los que ya están) y devuelve
 * el índice del PRIMERO de los nuevos — es con lo que la UI hace el scroll.
 */
export function addEntries(entries: readonly ActiveEntry[]): number | null {
  const current = active.value;
  if (!current || !entries.length) return null;
  const first = current.entries.length;
  /* los ids de par que ya usa la sesión: el run que choque se renombra en bloque,
     para que la rutina añadida no se fusione con la que ya estaba (duplicar una
     rutina, añadirla dos veces, dos rutinas del coach con la misma letra) */
  const taken = current.entries.map((entry) => entry.superset ?? '').filter(Boolean);
  /* volver a añadir un ejercicio que se completó antes: deja de estar «cerrado»,
     o al sincronizar el otro dispositivo lo volvería a quitar */
  const readded = new Set(entries.map((entry) => entry.exId));
  const stillFinished = (current.finished ?? []).filter((exId) => !readded.has(exId));
  const accepted = update((session) => {
    const base: typeof session = { ...session };
    if (stillFinished.length) base.finished = stillFinished;
    else delete base.finished;
    let next = base;
    for (const entry of freshSupersetIds(entries, taken)) next = addEntry(next, entry);
    return next;
  });
  if (!accepted) return null;
  justAdded.value = first;
  return first;
}

/** El picker multi: N ejercicios de una vez, rellenos como los de `startFromItems`. */
export function addExercises(exIds: readonly string[]): number | null {
  const current = active.value;
  if (!current || !exIds.length) return null;
  return addEntries(
    entriesFromRoutine(
      { items: exIds.map((exId) => ({ exId })) },
      suggestForSession(current.unit),
      exercises.value,
    ),
  );
}

/** La señal ya pasó por normalizeActiveSession al cargar. Comparamos la misma
 * representación para distinguir una migración en memoria de una edición externa. */
function storedWorkoutChanged(current: ActiveSession, stored: ActiveSession | null | undefined): boolean {
  return !!stored && JSON.stringify(normalizeActiveSession(stored)) !== JSON.stringify(current);
}

export function manualReplacementOptions(session: ActiveSession, index: number) {
  const entry = session.entries[index];
  if (!entry?.sets.some((set) => !set.done)) return [];
  const group = groupOf(session.entries, index);
  if (group?.indices.some((i) => session.entries[i].sets.some((set) => set.done))) return [];
  const taken = new Set([...session.entries.map((item) => item.exId), ...(session.finished ?? [])]);
  return exercises.value.filter((ex) =>
    ex.allowed && !ex.hidden && !taken.has(ex.id) && isAvailable(ex, equipment.value));
}

/** La carga y el rango se calculan únicamente para el sustituto. */
export function previewReplacement(session: ActiveSession, index: number, exId: string): ActiveEntry | null {
  if (!manualReplacementOptions(session, index).some((ex) => ex.id === exId)) return null;
  const previous = session.entries[index];
  const sets = previous.sets.filter((set) => !set.done).length;
  return entriesFromRoutine(
    { items: [{ exId, sets, superset: groupOf(session.entries, index)?.id }] },
    suggestForSession(session.unit),
    exercises.value,
  )[0] ?? null;
}

/** Al cambiar a mitad del ejercicio conservamos las series hechas y sus notas. */
export function replaceExerciseAt(index: number, exId: string): boolean {
  const current = active.peek();
  if (!current) return false;
  const replacement = previewReplacement(current, index, exId);
  if (!replacement) return false;
  const stored = readState().active;
  if (storedWorkoutChanged(current, stored)) return false;
  const previous = current.entries[index];
  const completed = previous.sets.filter((set) => set.done);
  const entries = current.entries.slice();
  if (completed.length) {
    entries.splice(index, 1, { ...previous, sets: completed }, replacement);
  } else {
    entries[index] = replacement;
  }
  const changed = { ...current, entries };
  const checked = checkLivePair(changed, index);
  if (!setActive(checked, current.id)) return false;
  if (checked !== changed) notifySplit();
  if (completed.length) justAdded.value = index + 1;
  return true;
}

/**
 * Añade una rutina a la sesión EN CURSO (`train:start-routine` con `T.active()`).
 * Devuelve el índice del primer ejercicio añadido, o `null` si no hay sesión, la
 * rutina no existe o ningún ejercicio está en la biblioteca.
 */
export function addRoutineToSession(routineId: string): number | null {
  const routine = findRoutine(routineId);
  const current = active.value;
  if (!routine || !current) return null;
  const sourceUnit = settings.value.units;
  // Las rutinas históricas no guardan unidad: al empezar una rutina esos números
  // se leen en la preferencia actual. Conserva esa interpretación y convierte
  // sólo la copia para la sesión existente.
  const items = sourceUnit === current.unit ? routine.items : routine.items.map((item) =>
    item.weight == null ? item : { ...item, weight: round(fromKg(toKg(item.weight, sourceUnit), current.unit), 2) },
  );
  const entries = entriesFromRoutine({ items }, suggestForSession(current.unit), exercises.value);
  recheckCoachPairs(entries, current.unit);
  return addEntries(entries);
}

function notifySplit() {
  toast('Superserie separada. Estos ejercicios requieren cambiar el montaje.', { kind: 'warn' });
}

export function separatePair(index: number): void {
  update(session => splitLivePair(session, index));
}

/** En una superserie del Coach la carga es común a todas las series pendientes.
 * En los demás ejercicios se mantiene la edición individual. */
export function applyPlateWeight(entryIndex: number, weight: number): void {
  update((session) => {
    const entry = session.entries[entryIndex];
    if (!entry) return session;
    const setIndex = plateTarget(entry);
    if (setIndex < 0) return session;
    if (!livePair(session, entryIndex))
      return setSet(session, entryIndex, setIndex, { weight, suggested: false });
    return withPendingWeight(session, entryIndex, weight);
  });
}

function withPendingWeight(session: ActiveSession, index: number, weight: number): ActiveSession {
  const entries = session.entries.slice();
  const entry = entries[index];
  entries[index] = {
    ...entry,
    sets: entry.sets.map(set => set.done ? set : { ...set, weight, suggested: false }),
  };
  return checkLivePair({ ...session, entries }, index);
}

/** Acción explícita del menú. Es la única edición manual que unifica escalones. */
export function applyPendingWeight(index: number): boolean {
  const current = active.value;
  const entry = current?.entries[index];
  const weight = entry?.sets.find(set => !set.done)?.weight;
  if (!current || !entry || typeof weight !== 'number') return false;
  const next = withPendingWeight(current, index, weight);
  if (!setActive(next, current.id)) return false;
  if (entry.superset && !next.entries[index].superset) notifySplit();
  return true;
}

/** El descanso debe proceder de la serie anterior, incluso si dos ejercicios se llaman igual. */
export function canExtendLiveRest({ entryIndex, setIndex }: LiveOpportunity, now = NOW()): boolean {
  const current = active.value;
  const entry = current?.entries[entryIndex];
  const timer = rest.value;
  return !!current && !!entry && timer.running && restSeconds.value > 0 &&
    remainingSec(timer, now) > 0 && timer.label === entry.name &&
    restSource?.sessionId === current.id && restSource.entryIndex === entryIndex &&
    restSource.exId === entry.exId && restSource.setIndex === setIndex - 1 &&
    entry.sets[setIndex - 1]?.ts === restSource.ts && checkRestOwnership() === 'current';
}

/** Sólo al aceptar. Una respuesta tardía nunca debe arrastrar cambios a otras series. */
export function applyLiveAdvice(
  opportunity: LiveOpportunity,
  advice: LiveAdvice,
  profileId: string,
): boolean {
  const current = active.peek();
  if (!current || profileId !== activeProfileId.peek()) return false;
  const { entryIndex, setIndex } = opportunity;
  const entry = current.entries[entryIndex];
  const target = entry?.sets[setIndex];
  if (!target || target.done) return false;
  const material = { settings: settings.peek(), equipment: equipment.peek(), exercises: exercises.peek() };
  const checked = parseLiveAdvice(JSON.stringify(advice), current, opportunity, material);
  if (!checked) return false;

  // writeActive comprueba el id. Aquí también hay que detectar ediciones del mismo
  // entreno en otra pestaña mientras se esperaba la respuesta.
  const stored = readState().active;
  if (storedWorkoutChanged(current, stored)) return false;
  const weight = checked.weight ?? '';
  const changeSet = checked.reps !== target.reps || weight !== target.weight;
  if (changeSet) {
    const next = setSet(current, entryIndex, setIndex, { reps: checked.reps, weight, suggested: false });
    if (!setActive(next, current.id)) return false;
  } else if (!stored) {
    return false;
  }

  const now = NOW();
  if (checked.extraRest > 0 && canExtendLiveRest(opportunity, now)) {
    setRest(addRest(rest.peek(), checked.extraRest, now));
    scheduleRestNotice();
    return true;
  }
  return changeSet;
}

export const removeExercise = (index: number): void => void update((s) => removeEntry(s, index));
export const moveExercise = (index: number, delta: number): void =>
  void update((s) => moveEntry(s, index, delta));
export const addSet = (index: number): void => void update((s) => addSetTo(s, index));
export const removeSet = (index: number, setIndex: number): void =>
  void update((s) => removeSetFrom(s, index, setIndex));
export const setEntryRest = (index: number, sec: number): void =>
  void update((s) => setRestSecOn(s, index, sec));
export const setNotes = (index: number, notes: string, coachNoteShared = false): void =>
  void update((s) => setEntryNotes(s, index, notes, coachNoteShared));
export function setSavedAdaptiveFeedback(
  sessionId: string,
  entryIndex: number,
  feedback: 'time' | 'difficulty' | null,
): void {
  const current = sessions.value.find((session) => session.id === sessionId);
  const entry = current?.entries[entryIndex];
  if (!current || !entry?.adaptation) return;
  const adaptation = { ...entry.adaptation };
  if (feedback) adaptation.feedback = feedback;
  else delete adaptation.feedback;
  const entries = current.entries.map((item, index) =>
    index === entryIndex ? { ...item, adaptation } : item,
  );
  const saved = updateSession(sessionId, { entries });
  if (saved && lastFinished.value?.id === sessionId) lastFinished.value = saved;
}

/** Edita peso o reps: escribe la serie y arrastra el valor hacia abajo. */
export function editSet(
  index: number,
  setIndex: number,
  field: 'weight' | 'reps',
  value: number | '',
): void {
  const current = active.value;
  if (!current) return;
  const before = current.entries[index]?.sets[setIndex];
  const next = editSetField(current, index, setIndex, field, value, new Date(NOW()).toISOString());
  if (!setActive(next, current.id)) return;
  if (before?.done && !next.entries[index]?.sets[setIndex]?.done && rest.value.running) {
    stopRestTimer();
  }
}

/** RPE de una serie: se acota a 1-10 y no se arrastra a las de abajo. */
export function setRpe(index: number, setIndex: number, value: number | ''): void {
  const rpe = value === '' ? null : round(Math.min(10, Math.max(1, num(value))), 1);
  update((s) => setSet(s, index, setIndex, { rpe }));
}

export function setSessionNotes(notes: string): void {
  const current = active.value;
  if (!current) return;
  setActive({ ...current, notes }, current.id);
}

/** Renombrar la sesión en curso (`Entrenamiento libre` → `Empuje A`). */
export function renameSession(name: string): void {
  const current = active.value;
  if (!current) return;
  setActive({ ...current, name: name.trim() || current.name }, current.id);
}

/**
 * Marca o desmarca una serie y hace lo que toque con el descanso. Las reglas están
 * en `domain/session.ts` (y probadas allí); aquí solo se ejecuta la decisión.
 */
export function toggleSetAt(index: number, setIndex: number, on?: boolean): void {
  const current = active.value;
  if (!current) return;
  // El teclado puede pasar por un valor intermedio. Espera a confirmar la serie
  // antes de separar un par y calcular si corresponde saltar el descanso.
  const marking = on ?? !current.entries[index]?.sets[setIndex]?.done;
  const checked = marking ? checkLivePair(current, index) : current;
  const result = toggleSet(checked, index, setIndex, {
    on,
    autoRest: settings.value.autoRest,
    restDefault: settings.value.restDefault,
    restRunning: rest.value.running,
    now: new Date(NOW()).toISOString(),
  });
  if (!result) return;
  if (!setActive(result.session, current.id)) return;
  if (checked !== current) notifySplit();
  ensureAudio();
  if (result.rest.action === 'start') {
    const entry = result.session.entries[index];
    const ts = entry.sets[setIndex].ts;
    const source = ts ? { sessionId: current.id, entryIndex: index, exId: entry.exId, setIndex, ts } : null;
    startRestTimer(result.rest.sec, result.rest.label, source);
  } else if (result.rest.action === 'cancel') {
    stopRestTimer();
  }
}

/** Resultado de cerrar la sesión: guardada o el motivo por el que no se pudo. */
export type FinishResult = { ok: true; session: Session } | { ok: false; reason: 'empty' | 'save' | 'already-saved' | 'stale' };

/**
 * La sesión que se acaba de guardar, para la hoja de fin de sesión.
 *
 * Vive en una signal y NO en el estado del componente `SessionCard` porque esa
 * tarjeta se desmonta al terminar cuando cierras desde Hoy
 * (`sessionDockMode` en `app/App.tsx`): un mensaje local desaparecía con ella.
 * Aquí solo se publica la sesión; el resumen (récords, delta, racha) lo calcula
 * la capa de UI con `sessionDoneSummary`, que es donde vive esa aritmética.
 */
export const lastFinished = signal<Session | null>(null);

/**
 * Cierra la sesión: la apila en el historial, marca el día como hecho y limpia el
 * estado. Devuelve `empty` si no hay sesión o ninguna serie marcada, y `save` si
 * no se pudo persistir (entonces la sesión sigue activa y el descanso intacto).
 */
export function finishSession(notes?: string): FinishResult {
  const current = active.value;
  if (!current) return { ok: false, reason: 'empty' };
  const done = finishActive(current, { notes });
  if (!done) return { ok: false, reason: 'empty' };
  const volume = sessionProgress(current).volume;
  const saved = commitWorkout(done, null, current.id);
  if (saved !== 'saved') {
    if (saved === 'stale') forgetRestHere();
    return { ok: false, reason: saved };
  }
  lastFinished.value = done;
  sessionSeconds.value = 0;
  stopRestTimer();
  beep('done', settings.value);
  /* la sesión ya no avisa de nada: se apagan las capas de "móvil bloqueado" */
  keepAliveOff();
  wakeLockOff();
  if (settings.value.notify !== false) {
    const title = 'Sesión guardada';
    const body = [done.name, `${fmtVol(volume)} kg de volumen`].filter(Boolean).join(' · ');
    const sent = postToSW({ type: 'notify', title, body, tag: REST_NOTICE_TAG });
    if (!sent) pageNotify(title, body);
  }
  return { ok: true, session: done };
}

export function discardSession(): void {
  if (discardActive() === 'stale') {
    rejectWorkoutChange();
    return;
  }
  stopRestTimer();
  keepAliveOff();
  wakeLockOff();
}

/** Resultado de completar un ejercicio sin cerrar la rutina. */
export type FinishEntryResult =
  | { ok: true; session: Session; remaining: number }
  | { ok: false; reason: 'empty' | 'no-entry' | 'save' | 'already-saved' | 'stale' };

/**
 * «Completar ejercicio» de la sesión en curso: lo guarda como una sesión aparte
 * con SU fecha y hora y lo quita de la rutina en curso.
 *
 * Es lo que permite repartir una rutina entre días: haces dos ejercicios hoy, los
 * completas, y mañana sigues con el resto sin que el historial mezcle los dos
 * días. Si era el último ejercicio pendiente la sesión se cierra entera (misma
 * ruta que «Finalizar»); si no, sigue activa con el resto, re-fechada a ahora.
 *
 * El `exId` cerrado viaja en `active.finished`: al sincronizar, el otro
 * dispositivo lo descarta en vez de devolverlo a la sesión en curso.
 */
export function finishEntryAt(index: number): FinishEntryResult {
  const current = active.value;
  if (!current) return { ok: false, reason: 'empty' };
  const entry = current.entries[index];
  if (!entry) return { ok: false, reason: 'no-entry' };

  const now = new Date(NOW()).toISOString();
  const result = finishEntry(current, index, { now, dayIso: today() });
  if (!result) return { ok: false, reason: 'empty' };

  /* el `exId` cerrado viaja en `active.finished`: al sincronizar, el otro
     dispositivo lo descarta en vez de devolverlo a la sesión en curso. */
  const finished = [...new Set([...(current.finished ?? []), entry.exId])].sort();
  const remaining = result.remaining ? { ...result.remaining, finished, updatedAt: now } : null;

  /* UNA escritura: el registro y la sesión que queda se guardan juntos o nada */
  const saved = commitWorkout(result.session, remaining, current.id);
  if (saved !== 'saved') {
    if (saved === 'stale') forgetRestHere();
    return { ok: false, reason: saved };
  }
  sessionSeconds.value = remaining ? elapsed(remaining) : 0;

  stopRestTimer();
  beep('done', settings.value);
  if (remaining) {
    return { ok: true, session: result.session, remaining: remaining.entries.length };
  }

  /* era el último ejercicio: se cierra como una sesión normal */
  lastFinished.value = result.session;
  keepAliveOff();
  wakeLockOff();
  return { ok: true, session: result.session, remaining: 0 };
}

/* ---------- descanso ---------- */

const restoreRestKey = currentRestKey();
const restoredRest = tryReadStored<PersistedRest>(restoreRestKey);
// Si una escritura falla, conserva la última versión realmente observada.
// Una cuenta nueva sólo en memoria sigue siendo válida mientras la clave quede vacía.
let lastRestWrite = {
  key: restoreRestKey,
  value: restoredRest.ok ? restoredRest.value : null,
};

// La etiqueta sola no distingue ejercicios repetidos ni un temporizador manual.
// Tras recargar no conocemos el origen y por prudencia no ampliamos el descanso.
let restSource: { sessionId: string; entryIndex: number; exId: string; setIndex: number; ts: string } | null = null;

/** Descanso en curso, reactivo. */
export const rest = signal<RestState>(fromPersisted(lastRestWrite.value, NOW()));

/** Segundos que quedan, refrescados por el bucle: es lo que pinta la cuenta atrás. */
export const restSeconds = signal(remainingSec(rest.value, NOW()));

function publishLocalRest(next: RestState, now = NOW()): void {
  rest.value = next;
  restSeconds.value = remainingSec(next, now);
}

function setRest(next: RestState): void {
  const key = currentRestKey();
  const value = toPersisted(next);
  if (writeStored(key, value)) lastRestWrite = {key, value};
  publishLocalRest(next);
}

function checkRestOwnership(): 'current' | 'stale' | 'unavailable' {
  const key = currentRestKey();
  if (key !== lastRestWrite.key) return 'stale';
  const persisted = tryReadStored<PersistedRest>(key);
  if (!persisted.ok) return 'unavailable';
  const actual = persisted.value;
  const expected = lastRestWrite.value;
  return actual === expected ||
    (actual && expected && actual.endsAt === expected.endsAt &&
      actual.total === expected.total && actual.label === expected.label)
    ? 'current' : 'stale';
}

/**
 * Programa el aviso en el service worker. Es la ÚNICA capa que sobrevive a la
 * pestaña congelada (pitido y vibración necesitan la página viva), así que se
 * vuelve a mandar en cada cambio de `endsAt` (+15/−15) y al restaurar `pulso.rest`.
 * `postToSW` es síncrono y nunca lanza: no bloquea la UI ni en dev (devuelve
 * `false` y ya está).
 */
function scheduleRestNotice(): void {
  const state = rest.value;
  if (!state.running || settings.value.notify === false) return;
  postToSW({
    type: 'schedule-rest',
    at: state.endsAt,
    title: restNoticeTitle,
    body: restNoticeBody(state.label),
    tag: REST_NOTICE_TAG,
  });
}

/** No debe quedar ningún `schedule-rest` colgado: saltar/desmarcar o cerrar el aviso. */
function cancelRestNotice(): void {
  postToSW({ type: 'cancel-rest' });
}

/**
 * Enciende el keep-alive SOLO mientras dura un descanso (antes `trainer.js`, con
 * los fixes `ff21864` + `6361477`). Tres guardas, en el mismo orden que antes:
 *
 * 1. `keepAwake: false` lo apaga del todo;
 * 2. `keepAliveNeeded()` es la guarda de Android con SW: ahí el aviso lo
 *    programa el service worker sin pedir foco de audio, así que el `<audio>` de
 *    silencio solo daba ducking con Spotify. Queda como último recurso en
 *    navegadores sin SW y en iOS (que no ejecuta el SW en segundo plano);
 * 3. sin ninguna de esas condiciones se enciende (y se apaga al terminar el
 *    descanso, en `stopRestTimer` y en el `loop()` de fin/cierre).
 */
function keepAliveWith(): void {
  if (settings.value.keepAwake === false || !keepAliveNeeded()) {
    keepAliveOff();
    return;
  }
  keepAliveOn();
}

/** Segundos del aviso de prueba de Ajustes (antes usaba 5, con mínimo 3). */
export const TEST_NOTICE_SEC = 5;

/** Qué devuelve `testRestNotice`: la UI traduce cada caso a su toast. */
export type TestNoticeResult = 'rest-running' | 'notify-off' | 'no-sw' | 'ok';

/** Tag propio: no puede ser el del descanso, o sustituiría el aviso real. */
const TEST_NOTICE_TAG = 'pulso-test';

/**
 * Aviso de prueba (antes `6361477`, `T.testRestNotice`): programa un aviso en el
 * SW para comprobar en el móvil que llega con la pantalla bloqueada. Devuelve el
 * motivo si no se puede lanzar, y aquí NO se avisa — los toasts los pinta la UI
 * (`state/` no importa de `ui/`).
 *
 * No pisa un descanso en curso: el SW guarda un único aviso pendiente y se
 * perdería el real.
 */
export function testRestNotice(sec: number = TEST_NOTICE_SEC): TestNoticeResult {
  const secs = Math.max(3, Math.trunc(num(sec, 5)));
  if (rest.value.running) return 'rest-running';
  if (settings.value.notify === false) return 'notify-off';
  requestNotifyPermission();
  /* sin controlador el SW no recibe nada: decirlo en vez de dar 'ok' y que el
     usuario espere un aviso que no va a llegar (en dev no hay SW a propósito) */
  const sent = postToSW({
    type: 'schedule-rest',
    at: NOW() + secs * 1000,
    title: 'Aviso de prueba',
    body: 'Si ves esto con el móvil bloqueado, el aviso del descanso funciona',
    tag: TEST_NOTICE_TAG,
  });
  return sent ? 'ok' : 'no-sw';
}

/* Al abrir la app con un descanso en marcha se vuelve a programar en el SW: si no,
   el aviso se habría perdido con la pestaña cerrada (antes `T.rest.restore()`). El
   keep-alive también se recupera, pero SOLO si sigue corriendo un descanso. */
scheduleRestNotice();
if (rest.value.running) keepAliveWith();

/**
 * Arranca el descanso: lo manda al SW (`schedule-rest`) y enciende el keep-alive
 * de audio. El tiempo sigue saliendo de `endsAt - Date.now()`, como siempre:
 * esto solo son avisos.
 */
export function startRestTimer(sec: number, label: string, source: typeof restSource = null): void {
  ensureAudio();
  restSource = source;
  setRest(startRest(sec, label, NOW()));
  scheduleRestNotice();
  keepAliveWith();
}

export function stopRestTimer(): void {
  setRest(stopRest());
  cancelRestNotice();
  /* el silencio ya cumplió: se suelta el foco de audio para que la música de
     fondo (Spotify…) recupere su volumen cuanto antes (antes `ff21864`) */
  keepAliveOff();
}

type BeforeRestHidden = () => void;

function actOnVisibleRest(
  intent: 'add' | 'sub' | 'skip',
  sec: number,
  beforeHidden?: BeforeRestHidden,
): void {
  const current = rest.peek();
  if (!current.running) return;
  const now = NOW();
  if (intent === 'sub' && remainingSec(current, now) === 0) return;

  const ownership = checkRestOwnership();
  if (ownership === 'stale') {
    beforeHidden?.();
    forgetRestHere();
    toast('El descanso cambió en otra pestaña. No se modificó el temporizador actual.', {
      kind: 'warn',
    });
    return;
  }
  if (intent === 'skip') {
    beforeHidden?.();
    if (ownership === 'current') stopRestTimer();
    else forgetRestHere();
    return;
  }

  if (current.endsAt <= now) restSource = null;
  const next = intent === 'add' ? addRest(current, sec, now) : subRest(current, sec, now);
  if (ownership === 'current') {
    setRest(next);
    scheduleRestNotice();
  } else {
    // Sin lectura compartida verificable, sólo se cambia la cuenta de esta vista.
    publishLocalRest(next, now);
  }
  if (intent === 'add') keepAliveWith();
  beep('tick', settings.value);
}

/** `+15 s` puede abrir otra cuenta desde «Completado» para este mismo descanso. */
export function addRestSeconds(sec = 15, beforeHidden?: BeforeRestHidden): void {
  actOnVisibleRest('add', sec, beforeHidden);
}

export function subRestSeconds(sec = 15, beforeHidden?: BeforeRestHidden): void {
  actOnVisibleRest('sub', sec, beforeHidden);
}

/** Para botones del temporizador que ve el usuario, no para cambios de sesión. */
export function skipVisibleRest(beforeHidden?: BeforeRestHidden): void {
  actOnVisibleRest('skip', 0, beforeHidden);
}

/**
 * Un paso del bucle (cada 500 ms, lo arranca `App`).
 *
 * Pinta la cuenta atrás, suelta los tics de los últimos 3 s y lanza el aviso de fin
 * una sola vez: pitido largo y vibración (capa 1) y notificación (capa 3: el SW si
 * la pestaña está oculta, la propia página si está visible — igual que antes).
 * El descanso programado en el SW se cancela al terminar y al cerrarse solo a los 30 s.
 */
export function loop(): void {
  const now = NOW();
  if (active.value) sessionSeconds.value = elapsed(active.value);
  const { state, tick, finished, closed } = tickRest(rest.value, now, {
    countdownTick: settings.value.countdownTick,
  });
  if (state === rest.value) {
    // La cuenta en pantalla no necesita leer almacenamiento cada 500 ms.
    restSeconds.value = remainingSec(state, now);
    return;
  }

  // Justo antes del tic, vencimiento o autocierre, confirma que ninguna otra
  // pestaña reemplazó el descanso. Una vista vieja no escribe ni cancela el SW.
  const ownership = checkRestOwnership();
  if (ownership === 'stale') {
    forgetRestHere();
    return;
  }
  if (ownership === 'current') setRest(state);
  else publishLocalRest(state, now); // sin lectura, sólo contador y avisos locales

  if (tick) beep('tick', settings.value);
  if (finished) {
    beep('end', settings.value);
    vibrate([160, 80, 160, 80, 160], settings.value.vibrate);
    if (ownership === 'current' && settings.value.notify !== false) {
      notifyEnd(restNoticeTitle, restNoticeBody(state.label), { tag: REST_NOTICE_TAG });
    }
    if (ownership === 'current') cancelRestNotice();
    /* el pitido ya está programado: se suelta el foco de audio para que la música
       de fondo (Spotify…) recupere su volumen cuanto antes (igual que antes) */
    keepAliveOff();
  }
  if (closed) {
    if (ownership === 'current') cancelRestNotice();
    keepAliveOff();
  }
}

/** Arranca el bucle. Devuelve la función para pararlo (se usa en el `useEffect` de App). */
export function startLoop(intervalMs = 500): () => void {
  const id = window.setInterval(loop, intervalMs);
  return () => window.clearInterval(id);
}

/**
 * Tras importar o borrar todo, el descanso vive fuera de `pulso.state`: se
 * detiene y se limpia para que no siga corriendo uno de la etapa anterior.
 */
function resetRest(): void {
  setRest(stopRest());
  cancelRestNotice();
  keepAliveOff();
  wakeLockOff();
  sessionSeconds.value = 0;
}

onStateReplaced(resetRest);
