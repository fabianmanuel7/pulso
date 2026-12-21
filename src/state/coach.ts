/**
 * Capa state del coach IA: orquesta el cerebro puro de `features/coach` contra
 * las signals del store (arquitectura `domain ← state ← ui`: aquí cabe
 * `features/coach` y `store`, nunca `@/ui`).
 *
 * Gemini diseña las propuestas. El planificador local solo interviene como
 * respaldo. Las consultas de historial son de lectura y tienen un límite.
 * Los recuerdos sugeridos se devuelven a la vista para su confirmación.
 * - **Sin API key → plan LOCAL**: `suggest` y `plan` se resuelven en el
 *   dispositivo con `features/coach/local` (sin llamar a `generateFn`, sin
 *   throw) y la respuesta lleva `payload` con el JSON; `chat` y `analyze` no
 *   tienen plan local, así que devuelven un aviso amable corto — tampoco sin
 *   throw, para que «probar el coach» sin key no acabe en un error rojo.
 * - **Con key pero la llamada falla**: se cae al plan local SOLO en
 *   `GeminiError` de kind `auth`/`network`/`quota` y SOLO en `suggest`/`plan`
 *   (misma idea que el `.catch`, que devolvía el local con «IA no
 *   disponible»); `blocked`/`parse`/`empty`/`http` se propagan porque son
 *   fallos que el usuario debe ver, no un plan que disfraza un error.
 *   Ese caída **se MARCA** en el outcome (`origin: 'local'` + `fallback` con el
 *   `kind` y el mensaje), para que la vista no lo pinte con el pie «Coach IA»
 *   ni tire el aviso «IA no disponible» al reescribir el texto con el rationale
 *   (era el bug P2 del diagnóstico `_specs/chat-coach-diagnostico.md`).
 * - **Historial de la conversación**: `opts.history` viaja en las CUATRO
 *   tareas como `contents` de Gemini (`buildRequest` lo acota a 12 turnos en
 *   `chat` y 6 en el resto, y `client.buildBody` lo normaliza). Antes solo lo
 *   recibía `chat`, así que «ten en cuenta los récords que te pasé antes» era
 *   imposible desde el chip (P1); después se metía como bloque de texto DENTRO
 *   del prompt, que era más caro y se leía como una instrucción más.
 * - El costo se mide con `deps.now` (inyectable), no con `Date.now()` suelto.
 */
import { HOLD_SECONDS_MAX } from '@/domain/prescription';
import { weeklySeries } from '@/domain/analytics';
import {
  firstString,
  isPlainRecord,
  normalizeCoachRoutineItem,
  readCoachRoutineProposal,
} from '@/domain/coach-routine';
import { isAvailable, missingEquipment } from '@/domain/data';
import type { AIExerciseProposal } from '@/domain/ai-exercise';
import {
  addDays,
  dowLong,
  iso,
  label as dateLabel,
  nowTs,
  startOfWeek,
  today,
} from '@/domain/dates';
import { fmtVol } from '@/domain/format';
import { matchExercise, unresolvedName } from '@/domain/match';
import { MATCH_THRESHOLD } from '@/domain/match';
import type { UnresolvedName } from '@/domain/match';
import { clamp, int, num, uid } from '@/domain/num';
import { WEIGHT_MAX } from '@/domain/prescription';
import { checkedPairs, COACH_PAIR_PREFIX } from '@/features/coach/mounts';
import { freshSupersetIds } from '@/domain/supersets';
import { norm, trunc } from '@/domain/text';
import type { Exercise, RoutineItem, Session, SessionEntry, SetLog, Settings } from '@/domain/types';
import { GeminiError, generate, thinkingTimeoutMs } from '@/features/coach/client';
import type { ChatMsg, GenOpts, GenResult } from '@/features/coach/client';
import { actionContext, captureAction, currentFocus, type ActionPreview } from './coach-actions';
import { activeProfileId } from './profiles';
import { coachSeriesLimits, validateCoachPayloadWeights } from '@/features/coach/weights';
import { buildContext } from '@/features/coach/context';
import { queryHistory } from '@/features/coach/history';
import type { HistoryQuery } from '@/features/coach/history';
import { localSuggest, localWeek, summarizeLocal } from '@/features/coach/local';
import type { LocalParams, PlanJSON, SuggestJSON } from '@/features/coach/local';
import { applyMemoryEntries, extractMemoryBlock } from '@/features/coach/memory';
import {
  asProposal,
  extractBlocks,
  extractCreations,
  extractRoutineBlock,
  extractSessionsBlock,
  parseJSON,
  payloadItems,
} from '@/features/coach/parse';
import {
  boundedHistory,
  buildRequest,
  CHAT_HISTORY_LIMIT,
  HISTORY_MODEL_LIMIT,
  PROMPT_HISTORY_LIMIT,
} from '@/features/coach/prompts';
import type { BuildRequestOpts, CoachRequest, CoachTask } from '@/features/coach/types';
import {
  active,
  addRoutine,
  appendSessions,
  equipment,
  exercises,
  findExercise,
  routines,
  schedule,
  sessions,
  setDay,
  setMeta,
  settings,
  updateRoutine,
} from './store';
import type { Routine, ScheduleDay } from './store';

/* ---------- entradas ---------- */

/** Dependencias inyectables (para tests y para la UI: nada de red en los tests). */
export interface CoachDeps {
  /** inyectable para tests; por defecto el client real */
  generateFn?: typeof generate;
  now?: () => number;
  /** cancelación opcional para toda la tarea (se reenvía a `generate`) */
  signal?: AbortSignal;
}

/** Opciones de una tarea del coach. */
export interface CoachTaskOpts {
  /** Solo el chat interactivo tiene un diálogo para confirmar acciones. */
  interactiveActions?: boolean;
  /** Reutiliza propuestas idénticas de este perfil durante la sesión. */
  reuse?: boolean;
  /**
   * pregunta del usuario, SIEMPRE: en `chat` es el prompt entero, en el resto
   * es la cola del prompt (en crudo, sin etiqueta). De ahí los chips con la
   * caja rellena.
   */
  userText?: string;
  /**
   * historial previo del chat, en las CUATRO tareas: viaja como `contents` de
   * Gemini (12 turnos en `chat`, 6 en el resto), acotado en `buildRequest`, y
   * se calcula ANTES de apilar este turno para que no salga duplicado. Así
   * «los récords que te pasé antes» se cumple también al pedir un entreno con
   * el chip.
   */
  history?: ChatMsg[];
  /** sesiones del HISTORIAL; si falta manda el tope de la tarea (8/10/12/16) */
  maxSessions?: number;
  /** rondas de ```consulta``` permitidas (por defecto 1; 0 = sin 2ª llamada) */
  consultRounds?: number;
  /** cancelación opcional de la tarea (se reenvía a `generate`) */
  signal?: AbortSignal;
  /**
   * Aviso de «va lento» (`generate.onSlow`): la vista lo usa para decir
   * «tardando más de lo normal» con un botón de cancelar SIN cortar la
   * llamada. Se reenvía a cada llamada de la tarea.
   */
  onSlow?: () => void;
  /** lunes local de la semana que se quiere planificar (por defecto la actual) */
  from?: string;
}

/** Lo que devuelve `runCoachTask`, listo para pintar en la vista del coach. */
export interface CoachOutcome {
  actionPreview?: ActionPreview;
  memoryProposed?: string[];
  adjustments?: string[];
  cached?: boolean;
  /**
   * quién redactó la respuesta: `model` = la IA; `local` = el planificador del
   * dispositivo (sin key o tras un fallo) o el aviso de «todavía no hay key».
   * La vista lo usa para NO vender un plan local como respuesta del coach
   * (antes el pie decía «Coach IA» y el aviso del fallback se perdía).
   */
  origin: 'model' | 'local';
  /**
   * motivo real por el que la tarea se resolvió en el dispositivo pese a tener
   * key: `kind` y mensaje del `GeminiError` que se tragó el fallback
   * (`auth`/`network`/`quota`). Sin key no hay `fallback` (no falló nada).
   */
  fallback?: { kind: GeminiError['kind']; message: string };
  /** respuesta final SIN bloques ```consulta/```memoria */
  text: string;
  /**
   * JSON de `suggest`/`plan` ya parseado: el que trae el modelo (extraído de
   * `text`, que es lo que hoy lee `CoachView`) o el que generó el planificador
   * local. Es el camino directo para «Aplicar»: no hay que volver a parsear.
   */
  payload?: unknown;
  thoughts?: string;
  finish?: string;
  usage?: GenResult['usage'];
  /** entradas nuevas persistidas en `settings.ai.memory` */
  memoryAdded: string[];
  /** consultas que el modelo pidió y se respondieron */
  consulted: string[];
  /**
   * ejercicios NUEVOS propuestos por el modelo: los del bloque ```crear``` del
   * chat (el bloque ya NO está en `text`). En `suggest`/`plan` no se rellena
   * aquí: van inline con `isNew: true` dentro del `payload` y de ahí los saca
   * la vista (`creationsFromPayload`).
   */
  creations: AIExerciseProposal[];
  /**
   * rutina del bloque ```rutina``` del chat, ya parseada: la vista la ofrece
   * como tarjeta «Aplicar como rutina» / «Actualizar «…»» (el bloque ya NO está
   * en `text`).
   */
  routinePayload?: Record<string, unknown>;
  /**
   * sesiones pasadas del bloque ```entrenos``` del chat, ya parseadas: la vista
   * las ofrece como tarjeta «Importar al historial» (bloque ya NO en `text`).
   */
  sessionsPayload?: Record<string, unknown>;
  /** milisegundos de la tarea entera (según `deps.now`) */
  ms: number;
}

/**
 * Razón de `unresolvedName` que marca un nombre como **creable**: el matcher no
 * lo ha vetado por atributos, simplemente no existe en la biblioteca. Es el
 * criterio de `partitionUnresolved` (tarjeta de confirmación en vez de aviso).
 */
export const CREABLE_REASON = 'no está en tu biblioteca';

/** Item resuelto para aplicación o inicio directo, con motivo de peso opcional. */
export type CoachResolvedItem = RoutineItem & {
  basis?: string;
  targetReps?: number[];
  recommendation?: {
    sets: { weight: number | null; reps: number }[];
    fromWeight?: number | null;
    jump?: boolean;
  };
};

/* ---------- constantes ---------- */

/** Sesiones de contexto por tarea (el mismo reparto que antes). */
const SESSIONS_BY_TASK: Record<CoachTask, number> = {
  chat: 8,
  suggest: 10,
  plan: 12,
  analyze: 16,
};

/** Niveles que entiende `GenOpts.thinkingLevel` (`AiSettings.thinkingLevel` es un string libre). */
const THINKING_LEVELS: readonly string[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'auto'];

/** Tipos de día válidos del calendario (los mismos que `DAY_TYPES` del catálogo). */
const DAY_KEYS: readonly string[] = ['entreno', 'cardio', 'movilidad', 'descanso'];

/** Claves del bloque ```consulta``` → campo de `HistoryQuery` (el modelo escribe en castellano). */
const QUERY_ALIAS: Record<string, keyof HistoryQuery> = {
  ejercicio: 'exercise',
  exercise: 'exercise',
  tipo: 'kind',
  kind: 'kind',
  desde: 'since',
  since: 'since',
  hasta: 'until',
  until: 'until',
  limite: 'limit',
  limit: 'limit',
};

/** Semanas del análisis (el mismo tope que antes). */
const ANALYZE_WEEKS = 6;

/**
 * Tope de rondas de ```consulta```: el bucle acumula turnos y llamadas caras,
 * así que un `consultRounds` disparatado del caller no puede encadenar decenas.
 */
export const MAX_CONSULT_ROUNDS = 5;

/**
 * Aviso cuando no hay API key y la tarea no tiene plan local. Corto y amable,
 * sin throw: la app sigue siendo utilizable a medias sin configurar nada.
 */
const NO_KEY_TEXT = [
  'Todavía no tengo API key: añade la de Google AI Studio en Ajustes → Coach AI y podré chatear y analizar tu progreso.',
  'Mientras tanto, «Sugerir entreno» y «Plan semanal» sí funcionan sin conexión: se generan aquí mismo con tus datos.',
].join(' ');

/** Fallos del modelo ante los que `suggest`/`plan` caen al plan local. */
const FALLBACK_KINDS: readonly GeminiError['kind'][] = ['auth', 'network', 'quota'];

/* ---------- helpers ---------- */

/** Fecha de un día del plan: solo string (nada de `[object Object]` en el calendario). */
function dayIsoOf(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 10) : '';
}

/**
 * Resuelve una lista de ejercicios propuestos contra la biblioteca: acepta
 * `name`/`exercise`/`ejercicio` (los del coach IA) y `exId` (los ), con
 * el MISMO matcher que `resolveName` y `resolvePlan` (`domain/match`, umbral
 * 0,85 + veto de atributos).
 *
 * Lo que no resuelve YA NO se descarta en silencio: vuelve en `unresolved` con
 * el nombre original, la razón («no está en tu biblioteca» o el `conflict` del
 * matcher) y el candidato más parecido, para que quien aplique la propuesta
 * avise. Un solo fallo no debe borrar un ejercicio sin decir nada.
 */
export function resolveCoachItems(
  list: unknown,
  opts: { preserveAdaptive?: boolean; legacyTargets?: boolean; gemini?: boolean; todayIso?: string } = {},
): {
  items: CoachResolvedItem[];
  unresolved: UnresolvedName[];
} {
  if (!Array.isArray(list)) return { items: [], unresolved: [] };
  const limits = opts.gemini
    ? coachSeriesLimits({
        settings: settings.value,
        sessions: sessions.value,
        equipment: equipment.value,
        exercises: exercises.value,
        todayIso: opts.todayIso ?? today(),
      })
    : null;
  const items: CoachResolvedItem[] = [];
  const unresolved: UnresolvedName[] = [];
  for (const raw of list) {
    if (!isPlainRecord(raw)) continue;
    const exId = firstString(raw, ['exId']);
    const name = firstString(raw, ['name', 'exercise', 'ejercicio']);
    const found = exId ? findExercise(exId) : null;
    let ex: Exercise | null = found;
    let failure: UnresolvedName | null = null;
    if (!ex) {
      if (raw.idOnly === true && exId) {
        failure = { name: exId, reason: 'ya no está en tu biblioteca' };
      } else if (name) {
        const match = matchExercise(name, exercises.value);
        ex = match.ex ?? null;
        if (!ex && match.candidate && match.score >= MATCH_THRESHOLD) {
          if (!match.candidate.allowed) {
            failure = {
              name,
              reason: 'Ejercicio vetado en Ajustes',
              candidate: { id: match.candidate.id, name: match.candidate.name },
            };
          } else if (!isAvailable(match.candidate, equipment.value)) {
            const missing = missingEquipment(match.candidate, equipment.value);
            failure = {
              name,
              reason: `No disponible: falta ${missing.join(', ') || 'material'}`,
              candidate: { id: match.candidate.id, name: match.candidate.name },
            };
          }
        }
        if (!ex && !failure) failure = unresolvedName(name, match);
      } else if (exId) {
        /* sin nombre solo queda el id, que es como lo pinta la UI */
        failure = { name: exId, reason: 'ya no está en tu biblioteca' };
      }
    }
    if (!ex) {
      /* un objeto sin nombre ni id no es un ejercicio perdido: no hay nada que avisar */
      if (failure) unresolved.push(failure);
      continue;
    }
    /* Un plan no anula las preferencias del usuario ni su material actual.
       La misma regla se usa para sugerencias y días del calendario. */
    const proposedName = name || ex.name;
    if (!ex.allowed) {
      unresolved.push({
        name: proposedName,
        reason: 'Ejercicio vetado en Ajustes',
        candidate: { id: ex.id, name: ex.name },
      });
      continue;
    }
    if (!isAvailable(ex, equipment.value)) {
      const missing = missingEquipment(ex, equipment.value);
      unresolved.push({
        name: proposedName,
        reason: `No disponible: falta ${missing.join(', ') || 'material'}`,
        candidate: { id: ex.id, name: ex.name },
      });
      continue;
    }
    /* El modelo es libre de devolver `sets: 40` o `rest: 50000`: sin este
       saneado, un JSON raro acababa guardado tal cual en una rutina. Los rangos
       son los del editor manual (`domain/exercise-draft.ts`). */
    const normalized = normalizeCoachRoutineItem(raw, ex.name, {
      sets: ex.sets,
      repMin: ex.repMin,
      repMax: ex.repMax,
      rest: ex.rest,
      weight: null,
    }, ex.tags?.includes('isometrico'));
    const item: CoachResolvedItem = {
      exId: ex.id,
      sets: normalized.prescription.sets,
      repMin: normalized.prescription.repMin,
      repMax: normalized.prescription.repMax,
      rest: normalized.prescription.rest,
      weight: normalized.prescription.weight,
      notes: normalized.notes,
      /* el coach marca el par con una letra compartida en dos ejercicios seguidos */
      ...(normalized.superset
        ? { superset: normalized.superset }
        : {}),
    };
    // Solo el planificador local puede conservar un objetivo por debajo del
    // rango tras registrar dificultad. El rango de la rutina no cambia.
    const targetReps = (opts.preserveAdaptive || opts.legacyTargets) && Array.isArray(raw.targetReps) && raw.targetReps.length === normalized.prescription.sets
      ? raw.targetReps.map((value) => Number(value))
      : [];
    if (
      targetReps.length &&
      targetReps.every(
        (reps) =>
          Number.isFinite(reps) &&
          Math.round(reps) >= (opts.preserveAdaptive ? 1 : normalized.prescription.repMin) &&
          Math.round(reps) <= normalized.prescription.repMax,
      )
    ) {
      item.targetReps = targetReps.map(Math.round);
    }
    if (opts.preserveAdaptive && isPlainRecord(raw.recommendation) && Array.isArray(raw.recommendation.sets)) {
      const source = raw.recommendation.sets;
      if (source.length === normalized.prescription.sets) {
        const sets = source.map((candidate) => {
          if (!isPlainRecord(candidate)) return null;
          const reps = Number(candidate.reps);
          const rawWeight = candidate.weight;
          const weight = rawWeight === null ? null : Number(rawWeight);
          if (
            !Number.isFinite(reps) ||
            Math.round(reps) < 1 ||
            Math.round(reps) > normalized.prescription.repMax ||
            (weight !== null && (!Number.isFinite(weight) || weight < 0 || weight > WEIGHT_MAX))
          ) {
            return null;
          }
          return { weight, reps: Math.round(reps) };
        });
        const validSets = sets.filter(
          (set): set is { weight: number | null; reps: number } => set !== null,
        );
        if (validSets.length === sets.length) {
          const fromWeight = raw.recommendation.fromWeight;
          const validFromWeight =
            typeof fromWeight === 'number' &&
            Number.isFinite(fromWeight) &&
            fromWeight >= 0 &&
            fromWeight <= WEIGHT_MAX;
          item.recommendation = {
            sets: validSets,
            ...(fromWeight === null ? { fromWeight: null } : validFromWeight ? { fromWeight } : {}),
            ...(typeof raw.recommendation.jump === 'boolean' ? { jump: raw.recommendation.jump } : {}),
          };
        }
      }
    }
    const basis = firstString(raw, ['basis']);
    if (basis) item.basis = basis;
    if (opts.gemini) {
      // Se construye el snapshot desde la prescripción saneada, nunca desde
      // un objeto recommendation arbitrario enviado por el modelo.
      const { sets, repMin, repMax, weight } = normalized.prescription;
      const targets = raw.targetReps;
      item.targetReps =
        Array.isArray(targets) &&
        targets.length === sets &&
        targets.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= repMin && n <= repMax)
          ? targets.slice()
          : Array<number>(sets).fill(Math.round((repMin + repMax) / 2));
      const limited = limits?.(ex, { ...normalized.prescription, targetReps: item.targetReps });
      if (limited) {
        Object.assign(item, limited);
        const loads = limited.recommendation.sets.map((set) => set.weight);
        item.weight = loads.every((load) => load === loads[0]) ? loads[0] : null;
      } else {
        item.recommendation = { sets: item.targetReps.map((reps) => ({ weight, reps })) };
      }
      item.basis =
        limited?.basis ??
        (basis
          ? `Gemini · ${trunc(basis.replace(/^Gemini · /, ''), 240)}`
          : 'Objetivo propuesto por Gemini');
    }
    items.push(item);
  }
  const safe = checkedPairs(items, {
    settings: settings.value,
    exercises: exercises.value,
    equipment: equipment.value,
  });
  return { items: uniqueSupersetIds(safe), unresolved };
}

/**
 * Las letras del modelo (`A`, `B`…) no pueden ser el id del par: dos rutinas suyas
 * con la misma letra se fusionaban al juntarse en una sesión, y `unlinkAt` borra por
 * id, así que separar un par limpiaba también los otros runs con esa letra. Se
 * reescriben a ids propios (`ss-…`), uno por run consecutivo. La letra que se pinta
 * («SS A») sale del orden del grupo, no del id, así que no se pierde nada.
 */
function uniqueSupersetIds<T extends RoutineItem>(items: T[]): T[] {
  const used = items.map((item) => item.superset ?? '').filter(Boolean);
  return freshSupersetIds(items, used).map((item) =>
    item.superset ? { ...item, superset: COACH_PAIR_PREFIX + item.superset } : item,
  );
}

/**
 * `notes` de una rutina propuesta: lo que traiga el objeto + el `rationale`
 * concatenado, separados con ` | ` y sin trozos vacíos (antes dejaba un `|`
 * suelto cuando no había `notes`).
 */
function joinNotes(notes: string, rationale: string): string {
  return [notes.trim(), rationale.trim()].filter(Boolean).join(' | ');
}

/**
 * Origen que se guarda en la RUTINA: `'ia'` manda y lo que traía
 * `localSuggest`/`localWeek` (`'local'`) se guarda como `'generador'`, que es
 * como antes etiquetaba lo nacido en el planificador del dispositivo
 * (`sug.source === 'ia' ? 'ia': 'generador'`). El resto de orígenes pasa tal
 * cual, para no pisar rutinas importadas o manuales.
 */
function routineSource(raw: string): string {
  if (raw === 'local') return 'generador';
  return raw || 'ia';
}

/**
 * Tolerante al formato del bloque ```consulta```: el modelo escribe en
 * castellano (`ejercicio`, `tipo`, `desde`, `hasta`, `limite`), pero también
 * se aceptan las claves en inglés de `HistoryQuery`. Devuelve `null` si no hay
 * nombre de ejercicio (eso no debe romper la tarea).
 */
function parseQuery(block: string): HistoryQuery | null {
  let raw: unknown;
  try {
    raw = parseJSON<unknown>(block);
  } catch {
    return null;
  }
  if (!isPlainRecord(raw)) return null;

  const mapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const target = QUERY_ALIAS[key];
    if (target) mapped[target] = value;
  }
  const exercise = firstString(mapped, ['exercise']);
  if (!exercise) return null;

  const query: HistoryQuery = { exercise };
  const kind = mapped.kind;
  if (kind === 'full' || kind === 'reciente' || kind === 'evolucion') query.kind = kind;
  if (typeof mapped.since === 'string' && mapped.since) query.since = mapped.since.slice(0, 10);
  if (typeof mapped.until === 'string' && mapped.until) query.until = mapped.until.slice(0, 10);
  const limit = num(mapped.limit, 0);
  if (limit > 0) query.limit = Math.trunc(limit);
  return query;
}

/** Bloque extra del contexto, igual que antes (`DÍA DE HOY` / `SEMANA OBJETIVO`). */
function contextExtra(
  task: CoachTask,
  todayIso: string,
  from: string,
  to: string,
): string | undefined {
  if (task === 'suggest') return `DÍA DE HOY: ${dateLabel(todayIso)} (${dowLong(todayIso)})`;
  if (task === 'plan') return `SEMANA OBJETIVO: ${from} → ${to}`;
  return undefined;
}

/** Brief de volumen semanal del análisis (el mismo formato de `C.analyzeProgress`). */
function weeklyBrief(list: readonly Session[], weeks: number, todayIso: string): string {
  return weeklySeries(list, weeks, todayIso)
    .map(
      (week) =>
        `${week.label}: ${fmtVol(week.volume)} kg, ${week.sessions} sesiones, ${week.sets} series`,
    )
    .join('\n');
}

/**
 * Copia de `settings.ai` con los ajustes que `GenOpts` entiende.
 *
 * Exportado como `aiGenOptions` (contrato de Fase 0, spec
 * `_specs/creacion-ejercicios-plan.md` §3.3): el generador de ejercicios arma
 * sus `GenOpts` con la MISMA key, modelo y thinking que el coach sin duplicar
 * estas líneas ni tocar `features/coach/client.ts`.
 *
 * No manda `temperature`: desde Gemini 3.6 la API la ignora (y la rechazará en
 * generaciones futuras), así que el ajuste se retiró de la app entera.
 */
/**
 * Tope de espera por intento: `ai.timeoutSec` manda (0 o vacío = automático)
 * y, si no lo ha fijado el usuario, el del nivel de pensamiento. Se acota a
 * 600 s para que un valor absurdo no deje la app esperando para siempre.
 */
function timeoutFor(ai: Settings['ai']): number {
  const manual = num(ai.timeoutSec, 0);
  if (manual > 0) return Math.round(Math.min(600, Math.max(1, manual)) * 1000);
  return thinkingTimeoutMs(ai.thinkingLevel);
}

export function aiGenOptions(ai: Settings['ai'], req: CoachRequest): GenOpts {
  const opts: GenOpts = {
    apiKey: String(ai.apiKey ?? ''),
    model: String(ai.model ?? ''),
    system: req.system,
    prompt: req.prompt,
    json: req.json,
    maxOutputTokens: int(ai.maxTokens, 4096),
    timeoutMs: timeoutFor(ai),
  };
  if (THINKING_LEVELS.includes(ai.thinkingLevel)) {
    opts.thinkingLevel = ai.thinkingLevel as GenOpts['thinkingLevel'];
  }
  /* El esquema viaja con las tareas JSON (`suggest`/`plan`): `client.buildBody`
     solo lo manda si además se pide `responseMimeType: application/json` */
  if (req.json && req.responseSchema) opts.responseSchema = req.responseSchema;
  if (ai.includeThoughts) opts.includeThoughts = true;
  return opts;
}

/** El presupuesto de JSON también cubre el razonamiento del modelo. */
export function jsonTaskMaxOutputTokens(
  configuredMax: number | undefined,
  thinkingLevel: GenOpts['thinkingLevel'],
): number {
  const minimum = thinkingLevel === 'high' || thinkingLevel === 'xhigh' ? 16_384 : 8192;
  return Math.max(configuredMax ?? 4096, minimum);
}

/* ---------- plan local (sin IA) ---------- */

/** ¿Es una de las dos tareas que el planificador local sabe resolver solo? */
function isLocalTask(task: CoachTask): task is 'suggest' | 'plan' {
  return task === 'suggest' || task === 'plan';
}

/** ¿Es un fallo del modelo del tipo que compensa caer al plan local? */
function isFallbackError(err: unknown): err is GeminiError {
  return err instanceof GeminiError && (FALLBACK_KINDS.includes(err.kind) ||
    err.kind === 'empty' || err.kind === 'parse' || (err.kind === 'http' && (err.status ?? 0) >= 500));
}

/**
 * Genera la propuesta en el dispositivo con el MISMO snapshot de estado que
 * usaría el modelo: la foto (`base`) que `runCoachTask` tomó al empezar, no una
 * lectura de las signals llegado el momento (si el usuario cambia el material
 * a mitad de una llamada cara, la propuesta sigue siendo coherente con lo que
 * se le contó al modelo).
 */
function buildLocal(
  task: CoachTask,
  base: Omit<LocalParams, 'todayIso'>,
  todayIso: string,
  from: string,
): SuggestJSON | PlanJSON {
  const params: LocalParams = { ...base, todayIso };
  return task === 'suggest' ? localSuggest(params) : localWeek({ ...params, from });
}

/**
 * `CoachOutcome` de una propuesta local.
 *
 * `text` es el resumen legible (título + rationale) y DEBAJO lleva el JSON en
 * una cercilla ```json: las vistas de hoy leen `outcome.text` con `parseJSON`
 * (`RoutinesView`, `CalendarView` y `CoachView`), que es tolerante y se queda
 * con el trozo JSON, así que «Aplicar» sigue funcionando sin tocar la UI. El
 * JSON ya parseado va además en `payload`, que es el camino directo.
 *
 * `origin` sale SIEMPRE `'local'` y, si la caída fue por un fallo de la API
 * (`cause`), `fallback` conserva `kind` y mensaje: es lo que la vista traduce
 * en «Plan local (sin IA) · IA no disponible: …» en vez del pie «Coach IA».
 */
function localOutcome(payload: SuggestJSON | PlanJSON, ms: number, cause?: unknown): CoachOutcome {
  const note = cause instanceof Error ? `IA no disponible: ${cause.message}` : '';
  const text = [summarizeLocal(payload), note].filter((line) => line.trim() !== '').join('\n\n');
  const outcome: CoachOutcome = {
    origin: 'local',
    text: `${text}\n\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``,
    payload,
    memoryAdded: [],
    consulted: [],
    creations: [],
    ms,
  };
  /* el motivo NO se pierde: la vista lo enseña en el pie y en el aviso, que es
     lo que antes desaparecía al reescribirse el texto con el rationale */
  if (cause instanceof GeminiError) outcome.fallback = { kind: cause.kind, message: cause.message };
  return outcome;
}

/**
 * JSON de `suggest`/`plan` ya parseado de la respuesta del modelo, con el mismo
 * criterio que `payloadOf` de CoachView: si no parece una propuesta (o no es
 * JSON), no hay payload y manda lo que la vista saque del texto.
 */
function extractPayload(task: CoachTask, text: string): unknown {
  if (!isLocalTask(task)) return undefined;
  let raw: unknown;
  try {
    raw = parseJSON<unknown>(text);
  } catch {
    return undefined;
  }
  if (!isPlainRecord(raw)) return undefined;
  const list = task === 'plan' ? raw.days : raw.exercises ?? raw.items;
  if (!Array.isArray(list)) return undefined;
  const usable = list.some((entry: unknown) => isPlainRecord(entry) &&
    (task === 'plan' ? typeof entry.date === 'string' && (entry.type === 'entreno' || entry.type === 'descanso')
      : Boolean(firstString(entry, ['name', 'exId', 'exerciseId']))));
  return usable ? raw : undefined;
}

/* ---------- la tarea ---------- */

/**
 * Ejecuta una tarea del coach y devuelve la respuesta ya limpia.
 *
 * Flujo: contexto → `buildRequest` → `generate` → (bucle de consultas) →
 * memoria → `CoachOutcome`. Las señales se leen al empezar, así que la tarea
 * entera trabaja contra una foto del estado.
 *
 * Sin API key no se llega a `buildRequest` en `suggest`/`plan`: el plan sale
 * del dispositivo (`buildLocal`) y `generateFn` no se invoca ni siquiera
 * mockeado. Con key, un fallo `auth`/`network`/`quota` en esas dos tareas cae
 * en el mismo sitio (ver la cabecera del módulo).
 */
const recentProposals = new Map<string, {at: number; outcome: CoachOutcome}>();

export async function runCoachTask(
  task: CoachTask,
  opts: CoachTaskOpts = {},
  deps: CoachDeps = {},
): Promise<CoachOutcome> {
  const clock = deps.now ?? Date.now;
  const t0 = clock();
  const profile = activeProfileId.value;
  const signal = opts.signal ?? deps.signal;
  const st = settings.value;
  const ensureCurrent = () => {
    if (signal?.aborted) throw new GeminiError('network','Llamada a Gemini cancelada');
    if (activeProfileId.value !== profile ||
        settings.value.ai.shareTrainingHistory !== st.ai.shareTrainingHistory ||
        settings.value.ai.shareMemory !== st.ai.shareMemory) {
      throw new DOMException('Consulta cancelada por cambio de perfil o permisos', 'AbortError');
    }
  };
  ensureCurrent();
  const ai = st.ai;
  const hasKey = String(ai.apiKey ?? '').trim() !== '';

  /* Una misma foto para el contexto, la validación y el respaldo sin conexión. */
  const snap: Omit<LocalParams, 'todayIso'> = {
    settings: st,
    exercises: exercises.value,
    equipment: equipment.value,
    sessions: sessions.value,
  };

  /* 1 · contexto (también lo necesita el plan local: la fecha de hoy) */
  const todayIso = iso(new Date(clock()));
  const from = startOfWeek(task === 'plan' && opts.from ? opts.from : todayIso);
  const to = addDays(from, 6);

  /* 0 · sin API key: NADA de red */
  if (!hasKey) {
    if (isLocalTask(task)) {
      return localOutcome(buildLocal(task, snap, todayIso, from), clock() - t0);
    }
    return {
      origin: 'local',
      text: NO_KEY_TEXT,
      memoryAdded: [],
      consulted: [],
      creations: [],
      ms: clock() - t0,
    };
  }
  const shareHistory = ai.shareTrainingHistory !== false;
  const shareMemory = ai.shareMemory !== false;
  const preview = task === 'chat' && opts.interactiveActions ? captureAction(todayIso) : null;
  const focus = shareMemory ? currentFocus(todayIso) : '';
  const historyForModel = shareHistory ? snap.sessions : [];
  const ctx = buildContext({
    settings: shareMemory ? st : {...st, ai: {...ai, memory: ''}},
    sessions: historyForModel,
    routines: routines.value,
    schedule: shareHistory ? schedule.value : {},
    equipment: snap.equipment,
    exercises: snap.exercises,
    active: shareHistory ? active.value : null,
    opts: {
      todayIso,
      ...(task === 'plan' ? { weekFrom: from } : {}),
      includeLocalDecisions: false,
      maxSessions: opts.maxSessions ?? SESSIONS_BY_TASK[task],
      extra: contextExtra(task, todayIso, from, to),
    },
  });

  /* 2 · petición */
  const reqOpts: BuildRequestOpts = {
    context: ctx + (focus ? '\nPrioridad temporal confirmada: ' + focus : '') +
      (preview ? '\n' + actionContext(todayIso,shareHistory,shareMemory) : '') + (shareHistory ? '' : '\nEl usuario ha desactivado el historial. No infieras su experiencia de la ausencia de datos.'),
    memory: shareMemory && !isLocalTask(task),
    consult: shareHistory && opts.consultRounds !== 0,
    system: String(ai.systemPrompt ?? ''),
    unit: st.units,
    goal: st.goal,
    daysPerWeek: st.daysPerWeek,
    /* solo se le pide al modelo emparejar si el usuario quiere superseries */
    supersets: st.supersets,
  };
  /* La pregunta viaja en TODAS las tareas (antes solo en chat/analyze, y así el
     `ask` de los chips de acción rápida se perdía en suggest/plan): en chat es
     el prompt entero y en el resto cierra el prompt, en crudo y sin etiqueta.
     NO se mete además en `history`: `buildRequest` la pone en el prompt, que es
     el turno final — duplicarla daría el mismo mensaje dos veces.
     El historial previo viaja TAMBIÉN en las cuatro tareas, ya acotado por
     `buildRequest` (12 turnos en chat, 6 en el resto) y como `contents` de
     Gemini en todas. */
  reqOpts.question = opts.userText ?? '';
  reqOpts.history = shareHistory ? opts.history ?? [] : [];
  if (task === 'plan') {
    reqOpts.from = from;
    reqOpts.to = to;
  }
  if (task === 'analyze') {
    reqOpts.weeks = ANALYZE_WEEKS;
    reqOpts.weeklyBrief = weeklyBrief(historyForModel, ANALYZE_WEEKS, todayIso);
  }
  const req = buildRequest(task, reqOpts);
  // Caché volátil acotada, sin key ni escritura en almacenamiento. El contexto
  // cambia al entrenar, modificar el equipo, cambiar de semana o editar memoria.
  const cacheKey = isLocalTask(task) && opts.reuse !== undefined
    ? JSON.stringify([profile, task, todayIso, ai.model, ai.thinkingLevel, req]) : '';
  const cached = recentProposals.get(cacheKey);
  if (opts.reuse && cached && t0 >= cached.at && t0 - cached.at < 15 * 60_000) {
    // El inventario o las cargas recientes pueden cambiar aun si el usuario
    // ha excluido su historial del contexto enviado a Gemini.
    const checked = validateCoachPayloadWeights(cached.outcome.payload, { ...snap, todayIso });
    if (!checked.warnings.length && JSON.stringify(checked.payload) === JSON.stringify(cached.outcome.payload)) {
      return { ...structuredClone(cached.outcome), cached: true, ms: 0, usage: undefined };
    }
    recentProposals.delete(cacheKey);
  }
  const base = aiGenOptions(ai, req);
  if (task === 'suggest' || task === 'plan') {
    base.maxOutputTokens = jsonTaskMaxOutputTokens(base.maxOutputTokens, base.thinkingLevel);
  }

  /* 3 · llamada (sin key no se llega aquí; el fallo de la PRIMERA llamada en
     suggest/plan se resuelve con el plan local, ver cabecera del módulo) */
  const genFn: typeof generate = deps.generateFn ?? generate;
  const consultable = shareHistory && (task === 'chat' || task === 'analyze');
  const rounds = consultable
    ? Math.min(MAX_CONSULT_ROUNDS, Math.max(0, int(opts.consultRounds ?? 1, 1)))
    : 0;
  if (rounds > 0) base.historyTool = true;
  const consulted: string[] = [];
  /* tope de turnos de ESTA tarea (el mismo que ya aplicó `buildRequest`) y
     turnos que AÑADE el bucle de consulta, aparte, para poder reservarles sitio
     en cada vuelta (ver más abajo) */
  const limit = task === 'chat' ? CHAT_HISTORY_LIMIT : PROMPT_HISTORY_LIMIT;
  let kept: ChatMsg[] = req.history ?? [];
  const extra: ChatMsg[] = [];

  let prompt = req.prompt;
  let history: ChatMsg[] = kept;
  let res: GenResult;
  try {
    res = await genFn({
      ...base,
      ...(history.length ? { history } : {}),
      ...(signal ? { signal } : {}),
      ...(opts.onSlow ? { onSlow: opts.onSlow } : {}),
    });
  } catch (err) {
    /* Cancelado por el usuario: NO se rescata con el plan local. El usuario ya
       dijo que no quiere seguir esperando, así que la vista avisa del corte en
       vez de enseñarle un plan que no pidió. */
    if (signal?.aborted) throw err;
    ensureCurrent();
    if (isLocalTask(task) && isFallbackError(err)) {
      return localOutcome(buildLocal(task, snap, todayIso, from), clock() - t0, err);
    }
    throw err;
  }
  ensureCurrent();
  let nativeRounds = 0;
  if (rounds && res.toolParts) {
    const calls = res.toolParts.flatMap(part => part.functionCall ? [part.functionCall] : []);
    if (!calls.length || calls.length > 4 || calls.some(call => call.name !== 'consultar_historial')) {
      throw new GeminiError('parse', 'Consulta de historial no válida');
    }
    const answers = calls.map(call => {
      const query = parseQuery(JSON.stringify(call.args ?? {}));
      if (query) consulted.push(query.exercise);
      const result = query ? queryHistory(historyForModel, {...query,limit: Math.min(30,query.limit ?? 30)}, {
        unit: st.units, exercises: snap.exercises,
      }) : 'Especifica un ejercicio de la biblioteca';
      return { functionResponse: { name: call.name, ...(call.id ? {id:call.id} : {}), response:{result} } };
    });
    res = await genFn({...base, history, historyExchange: {modelParts:res.toolParts, answers}, signal, onSlow:opts.onSlow});
    ensureCurrent();
    nativeRounds = 1;
  }
  let text: string;

  /* 4 · bucle de consulta: el MISMO system y el historial ACOTADO al tope de la
     tarea. Cada vuelta reserva 2 huecos para sus turnos nuevos: sin ese ajuste
     la 2ª llamada salía con 14 mensajes cuando el chat admite 12, y la API la
     habría rechazado (o, peor, el modelo habría leído el doble de conversación
     de la que le habíamos dicho que recordara). */
  for (let round = nativeRounds; ; round++) {
    const { rest, blocks } = extractBlocks(res.text, 'consulta');
    if (!blocks.length || round >= rounds) {
      text = rest;
      break;
    }
    const answers: string[] = [];
    for (const block of blocks.slice(0,4)) {
      const query = parseQuery(block);
      if (!query) continue; /* un bloque ilegible no rompe la tarea */
      consulted.push(query.exercise);
      answers.push(
        queryHistory(historyForModel, {...query, limit: Math.min(30,query.limit ?? 30)}, { unit: st.units, exercises: snap.exercises }),
      );
    }
    if (!answers.length) {
      text = rest;
      break;
    }
    const message = `DATOS DE LA CONSULTA:\n${answers.join('\n\n')}\n\nContinúa con tu respuesta.`;
    /* El turno del usuario entra SIN recortar: es la petición completa (en
       `analyze` trae además las instrucciones de formato), y recortarla dejaría
       la 2ª llamada sin las reglas. La respuesta del modelo sí se acota: solo
       aporta lo que pidió, no su prosa entera. */
    extra.push(
      { role: 'user', text: prompt },
      { role: 'model', text: trunc(res.text, HISTORY_MODEL_LIMIT) },
    );
    /* `extra` crece una pareja por ronda: se recortan las más antiguas para que
       el historial final NUNCA supere el tope de la tarea. Después `kept` solo
       ocupa el hueco que deja `extra`, así que la suma cabe en `limit`. */
    if (extra.length > limit) extra.splice(0, extra.length - limit);
    kept = boundedHistory(kept, Math.max(0, limit - extra.length));
    history = [...kept, ...extra];
    prompt = message;
    res = await genFn({
      ...base,
      prompt,
      historyTool: false,
      history,
      ...(signal ? { signal } : {}),
      ...(opts.onSlow ? { onSlow: opts.onSlow } : {}),
    });
  }

  ensureCurrent();
  if (preview) {
    const { blocks } = extractBlocks(text, 'accion');
    if (blocks.length) {
      const actionPreview = blocks.length === 1 ? preview(blocks[0]) : null;
      return {
        origin: 'model',
        text: actionPreview ? 'Propuesta para revisar antes de aplicar.' :
          'No pude validar los cambios con los datos y permisos actuales. No se ha modificado nada.',
        ...(actionPreview ? {actionPreview} : {}),
        consulted, creations: [], memoryAdded: [], ms:clock()-t0,
      };
    }
  }

  /* 5 · rutina: se extrae ANTES que los demás bloques para que el orden en que
     el modelo los emita no rompa `extractMemoryBlock` (que exige que ```memoria```
     cierre la respuesta). Sin bloque ```rutina``` el texto queda intacto. */
  const { rest: afterRoutine, routine: routinePayload } = extractRoutineBlock(text);

  /* 6 · entrenos pasados: el bloque ```entrenos``` viaja aparte para que la
     vista lo ofrezca como tarjeta «Importar al historial» (nunca se importa
     nada aquí: hace falta la confirmación del usuario). */
  const { rest: afterSessions, sessions: sessionsPayload } = extractSessionsBlock(afterRoutine);

  /* 7 · ejercicios nuevos: el bloque ```crear``` sale del texto y viaja aparte,
     para que la vista pinte su tarjeta de confirmación — aquí NUNCA se crea
     nada, eso es un clic del usuario */
  const { rest: afterCreations, creations } = extractCreations(afterSessions);

  const { rest: clean, block: memoryBlock } = extractMemoryBlock(afterCreations);
  const memoryProposed = shareMemory && memoryBlock
    ? applyMemoryEntries(String(ai.memory ?? ''), memoryBlock).added : [];

  /* 7 · una tarea JSON sin JSON utilizable cae al plan local en vez de dejar al
     usuario con «no devolvió una sugerencia legible». Pasa sobre todo cuando el
     thinking alto consume el presupuesto y el `finishReason` es `MAX_TOKENS`:
     el cliente devuelve el texto parcial a propósito (para que el chat pueda
     enseñarlo), pero en `suggest`/`plan` un JSON a medias no sirve de nada. */
  const rawPayload = extractPayload(task, clean);
  if (isLocalTask(task) && rawPayload === undefined) {
    const cortado = res.finish === 'MAX_TOKENS';
    const cause = new GeminiError(
      'parse',
      cortado
        ? 'La propuesta se cortó por el límite de tokens y no se pudo interpretar'
        : 'La propuesta no traía un JSON interpretable',
    );
    return localOutcome(buildLocal(task, snap, todayIso, from), clock() - t0, cause);
  }

  const checked = validateCoachPayloadWeights(rawPayload ?? routinePayload, { ...snap, todayIso });
  // La procedencia la establece el cliente. Una etiqueta del modelo nunca
  // transforma la propuesta en un resultado local de confianza.
  if (isPlainRecord(checked.payload) && rawPayload) checked.payload.source = 'ia';
  const payload = rawPayload ? checked.payload : undefined;
  const outcome: CoachOutcome = {
    origin: 'model',
    text: payload ? JSON.stringify(payload) : clean.trim(),
    payload,
    thoughts: res.thoughts,
    finish: res.finish,
    usage: res.usage,
    memoryAdded: [],
    ...(memoryProposed.length ? {memoryProposed} : {}),
    ...(checked.warnings.length ? {adjustments:checked.warnings} : {}),
    consulted,
    creations,
    ...(routinePayload && !rawPayload && isPlainRecord(checked.payload) ? {routinePayload:checked.payload} : {}),
    ...(sessionsPayload ? { sessionsPayload } : {}),
    ms: clock() - t0,
  };
  if (cacheKey && payload) {
    if (recentProposals.size >= 4) recentProposals.clear();
    recentProposals.set(cacheKey, {at:t0,outcome:structuredClone(outcome)});
  }
  return outcome;
}

/* ---------- aplicar resultados ---------- */

/** Resultado de aplicar una propuesta del coach: la rutina + lo que no resolvió. */
export interface SuggestionOutcome {
  /** `null` si la entrada ni siquiera parece una sugerencia o no quedó NI UN ejercicio */
  routine: Routine | null;
  /** nombres propuestos que NO se asociaron a ningún ejercicio: avisar, no callar */
  unresolved: UnresolvedName[];
  /** `true` si se actualizó una rutina existente en vez de crear una nueva */
  updated?: boolean;
  /** hay ejercicios desconocidos pendientes de crear o descartar; no se guardó */
  deferred?: boolean;
}

/**
 * Convierte una sugerencia del coach en una rutina guardada (`source: 'ia'`, o
 * `'generador'` cuando la propuesta vino del planificador local).
 *
 * Valida `{title, focus?, rationale?, source?, notes?, exercises|items:[…]}`,
 * resuelve cada `name` contra la biblioteca con `resolveItems` y devuelve la
 * rutina junto con los `unresolved` — antes lo que no resolvía desaparecía sin
 * más, y ahora la vista puede decir exactamente qué se cayó y por qué.
 */
export function applySuggestionAsRoutine(sug: unknown): SuggestionOutcome {
  const proposal = readCoachRoutineProposal(sug);
  if (!proposal) return { routine: null, unresolved: [] };
  const { items, unresolved } = resolveCoachItems(proposal.entries, {
    preserveAdaptive: proposal.source === 'local',
  });
  const isUpdate = isPlainRecord(sug) && firstString(sug, ['action']) === 'update';
  /* No guardar parcialmente una propuesta con ejercicios que esperan la
     decisión explícita de crear o descartar. Tampoco se actualiza una rutina
     existente si cualquier item quedó fuera: eso sería una actualización parcial. */
  if (
    unresolved.some((entry) => entry.reason === CREABLE_REASON) ||
    (isUpdate && unresolved.length > 0)
  ) {
    return { routine: null, unresolved, deferred: true };
  }
  if (!items.length) return { routine: null, unresolved };

  const source = routineSource(proposal.source);
  const focus = proposal.focus;
  const notes = joinNotes(proposal.notes, proposal.rationale.join(' '));
  const routineItems: RoutineItem[] = items.map((item) => {
    const clean = { ...item };
    // Una rutina fija una única carga. Las series variables se recalculan al comenzar.
    if (new Set(item.recommendation?.sets.map((set) => set.weight)).size > 1) clean.weight = null;
    delete clean.basis;
    delete clean.targetReps;
    delete clean.recommendation;
    return clean;
  });

  /* Un bloque ```rutina``` con "action":"update" debe editar la rutina que ya
     existe (por id o por nombre normalizado), no crear un duplicado. */
  if (isUpdate) {
    const routineId = firstString(sug, ['routineId']);
    const target = firstString(sug, ['target', 'title']);
    const existing = routines.value.find(
      (candidate) =>
        (routineId !== '' && candidate.id === routineId) ||
        (target !== '' && norm(candidate.name) === norm(target)),
    );
    if (existing) {
      const updated = updateRoutine(existing.id, {
        name: firstString(sug, ['title']) || existing.name,
        focus: focus || existing.focus,
        notes: notes || existing.notes,
        items: routineItems,
      });
      if (updated) return { routine: updated, unresolved, updated: true };
    }
  }

  const routine = addRoutine({
    name: proposal.title,
    focus,
    source,
    notes,
    items: routineItems,
  });
  return { routine, unresolved, updated: false };
}

/**
 * Aplica un plan semanal del coach: cada día apunta el calendario
 * (`status: 'rest'` para `descanso`, `'planned'` para el resto, como antes) y,
 * si el día trae ejercicios reconocibles, se guardan en `plan` del día salvo que
 * el modelo enlace una rutina ya existente (`routineId`), que se respeta.
 *
 * Devuelve cuántos días se escribieron, cuántas rutinas se enlazaron y —acumulado
 * de TODOS los días— los nombres que no se asociaron a ningún ejercicio: un plan
 * no puede perder ejercicios sin que la vista lo cuente. Un plan sin `days` no
 * toca nada ni siquiera `meta`.
 *
 * Los días ANTERIORES a hoy se descartan (`skipped`): un plan de la semana en
 * curso llega con el lunes ya pasado, y aplicarlo sobrescribía el calendario de
 * días que ya ocurrieron. Las fechas se comparan como ISO local, así que el
 * orden lexicográfico es el cronológico. `todayIso` se expone para poder probar
 * el corte sin depender del reloj.
 */
export function applyWeek(
  plan: unknown,
  todayIso: string = today(),
  expectedFrom?: string,
): {
  days: number;
  routines: number;
  unresolved: UnresolvedName[];
  /** días del plan que se ignoraron por ser anteriores a hoy */
  skipped: number;
  /** fechas no escritas porque todos sus ejercicios eran inviables */
  omittedDates?: string[];
} {
  const out: {
    days: number;
    routines: number;
    unresolved: UnresolvedName[];
    skipped: number;
    omittedDates?: string[];
  } = {
    days: 0,
    routines: 0,
    unresolved: [],
    skipped: 0,
  };
  if (!isPlainRecord(plan) || !Array.isArray(plan.days)) return out;

  const source = firstString(plan, ['source']) || 'ia';
  const omittedDates: string[] = [];
  const weekFrom = expectedFrom ? startOfWeek(expectedFrom) : '';
  const weekTo = weekFrom ? addDays(weekFrom, 6) : '';
  for (const raw of plan.days) {
    if (!isPlainRecord(raw)) continue;
    const dayIso = dayIsoOf(raw.date) || dayIsoOf(raw.iso);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayIso)) continue;
    /* Defensa final: ninguna propuesta puede escribir fuera de la semana que
       el usuario tenía abierta aunque el modelo ignore el rango solicitado. */
    if (weekFrom && (dayIso < weekFrom || dayIso > weekTo)) {
      out.skipped++;
      continue;
    }
    if (dayIso < todayIso) {
      out.skipped++;
      continue;
    }

    const list = Array.isArray(raw.exercises) ? raw.exercises : raw.items;
    const { items, unresolved } = resolveCoachItems(list, {gemini: source === 'ia', preserveAdaptive: source === 'local', todayIso});
    out.unresolved.push(...unresolved);
    const routineId = firstString(raw, ['routineId']);
    const linkedRoutine = routineId ? routines.value.find((candidate) => candidate.id === routineId) : null;
    let linkedItems: RoutineItem[] = [];
    let linkedSafe = false;
    if (linkedRoutine) {
      const checked = resolveCoachItems(linkedRoutine.items);
      out.unresolved.push(...checked.unresolved);
      linkedItems = checked.items;
      linkedSafe = checked.unresolved.length === 0;
    }
    const hadExerciseProposal = Array.isArray(list) && list.length > 0;
    const type =
      typeof raw.type === 'string' && DAY_KEYS.includes(raw.type)
        ? raw.type
        : items.length || hadExerciseProposal || linkedRoutine
          ? 'entreno'
          : 'descanso';
    const title = firstString(raw, ['title']) || (type === 'descanso' ? 'Descanso' : 'Entreno');
    const focus = firstString(raw, ['focus']);
    if (type !== 'descanso' && hadExerciseProposal && items.length === 0) {
      /* No borres el plan previo ni escribas un entreno vacío cuando todo lo
         propuesto está vetado, sin material o sin resolver. */
      omittedDates.push(dayIso);
      continue;
    }
    if (type !== 'descanso' && linkedRoutine && !linkedSafe && linkedItems.length === 0) {
      omittedDates.push(dayIso);
      continue;
    }
    const patch: ScheduleDay = {
      type,
      title,
      status: type === 'descanso' ? 'rest' : 'planned',
      focus,
      source,
      restorePlan: undefined,
    };
    /* Un routineId nunca salta la comprobación actual de vetos/material. */
    // Si la rutina contiene pares, conserva la copia validada sin tocar la rutina manual.
    if (linkedRoutine && linkedSafe && !linkedRoutine.items.some((item) => item.superset) && type !== 'descanso') {
      patch.routineId = linkedRoutine.id;
      out.routines++;
    } else if (items.length) {
      patch.plan = items.map((item) => ({ ...item, sourceUnit: settings.value.units }));
      patch.routineId = undefined;
    } else if (linkedItems.length) {
      patch.plan = linkedItems;
      patch.routineId = undefined;
    }
    setDay(dayIso, patch);
    out.days++;
  }

  if (omittedDates.length) out.omittedDates = omittedDates;
  if (out.days > 0) setMeta({ lastPlanAt: nowTs() });
  return out;
}

/**
 * Convierte un bloque ```entrenos``` del chat en sesiones REALES del historial.
 *
 * Los nombres se resuelven con el MISMO matcher que el resto del coach. Lo que no
 * se puede crear (porque choca con un ejercicio existente) se avisa; lo que solo
 * falta en la biblioteca se ofrece como tarjeta de creación. Mientras quede
 * cualquier ejercicio por crear NO se escribe nada: así se evita importar una
 * sesión a medias y duplicarla al volver a pulsar «Importar» tras crear.
 */
export function applyImportedSessions(
  payload: unknown,
  opts: { skipNames?: readonly string[] } = {},
): {
  sessions: Session[];
  unresolved: UnresolvedName[];
  creatable: AIExerciseProposal[];
  warnings: UnresolvedName[];
} {
  const empty = { sessions: [], unresolved: [], creatable: [], warnings: [] };
  if (!isPlainRecord(payload) || !Array.isArray(payload.sessions)) return empty;

  const skipped = new Set((opts.skipNames ?? []).map((name) => norm(name)));
  const allUnresolved: UnresolvedName[] = [];
  const built: Session[] = [];
  const toWeight = (raw: unknown): number | null => {
    if (raw === null || raw === undefined) return null;
    const value = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.min(value, WEIGHT_MAX);
  };

  for (const rawSession of payload.sessions) {
    if (!isPlainRecord(rawSession)) continue;
    const rawDate = firstString(rawSession, ['date']);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : today();
    const unit =
      rawSession.unit === 'lb' ? 'lb' : rawSession.unit === 'kg' ? 'kg' : settings.value.units;
    const name = firstString(rawSession, ['name', 'title']) || 'Sesión importada';
    const rawItems = Array.isArray(rawSession.exercises) ? rawSession.exercises : rawSession.items;
    const entries: SessionEntry[] = [];

    if (Array.isArray(rawItems)) {
      for (const item of rawItems) {
        if (!isPlainRecord(item)) continue;
        const itemName = firstString(item, ['name', 'exercise', 'ejercicio']);
        if (!itemName) continue;
        const match = matchExercise(itemName, exercises.value);
        if (!match.ex) {
          if (skipped.has(norm(itemName))) continue;
          allUnresolved.push(unresolvedName(itemName, match));
          continue;
        }

        const timed = match.ex.tags?.includes('isometrico');
        const limit = timed ? HOLD_SECONDS_MAX : 99;
        const sets: SetLog[] = [];
        if (Array.isArray(item.sets)) {
          for (const set of item.sets) {
            if (!isPlainRecord(set)) continue;
            sets.push({
              weight: toWeight(set.weight),
              reps: clamp(int(timed ? set.seconds ?? set.reps : set.reps, timed ? match.ex.repMin : 8), 1, limit),
              rpe: set.rpe != null ? clamp(num(set.rpe), 1, 10) : null,
              done: true,
            });
          }
        } else if (typeof item.sets === 'number') {
          /* formato compacto: `sets: 3, reps: 8, weight: 20` */
          const count = clamp(int(item.sets, 3), 1, 12);
          const reps = clamp(int((timed ? item.seconds : null) ?? item.reps ?? item.repMin, timed ? match.ex.repMin : 8), 1, limit);
          const weight = toWeight(item.weight);
          const rpe = item.rpe != null ? clamp(num(item.rpe), 1, 10) : null;
          for (let i = 0; i < count; i++) sets.push({ weight, reps, rpe, done: true });
        }
        if (!sets.length) continue;

        entries.push({
          exId: match.ex.id,
          ...(timed ? { timed: true } : {}),
          name: match.ex.name,
          group: match.ex.group,
          notes: firstString(item, ['notes']),
          sets,
        });
      }
    }

    if (!entries.length) continue;
    const values = entries
      .flatMap((entry) => entry.sets)
      .map((set) => set.rpe)
      .filter((value): value is number => value != null);
    const rpe =
      rawSession.rpe != null
        ? clamp(num(rawSession.rpe), 1, 10)
        : values.length
          ? clamp(values.reduce((acc, value) => acc + value, 0) / values.length, 1, 10)
          : null;
    built.push({
      id: uid('s'),
      name,
      date,
      startedAt: `${date}T10:00:00.000Z`,
      endedAt: `${date}T10:00:00.000Z`,
      unit,
      source: 'import',
      entries,
      notes: firstString(rawSession, ['notes']),
      rpe,
    });
  }

  const { creatable, warnings } = partitionUnresolved(allUnresolved, payload);
  if (creatable.length) return { sessions: [], unresolved: allUnresolved, creatable, warnings };
  if (built.length) appendSessions(built);
  return { sessions: built, unresolved: allUnresolved, creatable: [], warnings };
}

/* ---------- propuestas de ejercicios nuevos al aplicar ---------- */

/**
 * Parte lo que no se resolvió al aplicar una propuesta:
 *
 * - **creable**: `reason === 'no está en tu biblioteca'` → la vista pinta la
 *   tarjeta de confirmación con los atributos que traía el payload (o los que
 *   se infieran del nombre);
 * - **warnings**: el veto por conflicto de atributos («… inclinado») sigue
 *   siendo SOLO un aviso, como hasta ahora: es un nombre mal dicho, no un
 *   ejercicio nuevo.
 *
 * Pura y aparte a propósito: `resolveItems`/`applySuggestionAsRoutine`/
 * `applyWeek` conservan SU forma (`{items, unresolved}`, `{routine, unresolved}`
 * y `{days, routines, unresolved}`), que es la que fijan sus tests.
 *
 * Los atributos del ejercicio se leen con `asProposal` (el mismo normalizador
 * del bloque ```crear```) en vez de con una copia local: eran dos funciones
 * idénticas y solo una estaba probada.
 */
export function partitionUnresolved(
  unresolved: readonly UnresolvedName[],
  payload: unknown,
): { creatable: AIExerciseProposal[]; warnings: UnresolvedName[] } {
  const items = payloadItems(payload);
  const creatable: AIExerciseProposal[] = [];
  const warnings: UnresolvedName[] = [];
  const seen = new Set<string>();

  for (const item of unresolved) {
    if (item.reason !== CREABLE_REASON) {
      warnings.push(item);
      continue;
    }
    const key = norm(item.name);
    if (seen.has(key)) continue; /* el mismo nombre dos veces = UNA tarjeta */
    seen.add(key);
    const raw = items.find(
      (candidate) =>
        typeof candidate.name === 'string' && norm(candidate.name.trim()) === norm(item.name),
    );
    creatable.push(asProposal(raw ?? { name: item.name }) ?? { name: item.name });
  }
  return { creatable, warnings };
}

/** ¿Hay API key configurada? (la mira en `settings.ai.apiKey`, como `C.hasKey`). */
export function hasApiKey(): boolean {
  return String(settings.value.ai.apiKey ?? '').trim() !== '';
}
