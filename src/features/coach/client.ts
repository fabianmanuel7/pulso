/**
 * Cliente Gemini del coach IA: fetch directo contra la API de
 * `generativelanguage.googleapis.com`, sin SDK de Google.
 *
 * antes () manda en lo que se refiere a comportamiento, con
 * dos diferencias: la API key viaja en la cabecera `x-goog-api-key` y nunca en
 * la URL, y los fallos salen tipados con `GeminiError.kind` para que la UI sepa
 * distinguir una clave mala de una cuota agotada, de un bloqueo de seguridad o
 * de una red caída.
 */

import type { ResponseSchema } from './types';

/**
 * Modelo por defecto de la app.
 *
 * La app da soporte a tres modelos (ver `AI_MODELS`): `gemini-4-hydrogen` (el
 * recomendado) y los Gemini 3 como respaldo. Los 2.5 quedan fuera porque usan
 * `thinkingBudget` en vez de `thinkingLevel`.
 */
export const DEFAULT_MODEL = 'gemini-4-hydrogen';

/** Mensaje ya mantenido con el modelo. El rol de Gemini es `model`, no `assistant`. */
export interface ChatMsg {
  role: 'user' | 'model';
  text: string;
}

/** Opciones de una llamada a `generateContent`. */
export interface GenOpts {
  /** Herramienta de lectura, disponible solo en conversación y análisis. */
  historyTool?: boolean;
  historyExchange?: { modelParts: ApiPart[]; answers: { functionResponse: {
    name: string; id?: string; response: { result: string }
  }}[] };
  /** API key de Google; se manda en la cabecera, jamás en la URL. */
  apiKey: string;
  /** Modelo concreto; si no viene se usa `DEFAULT_MODEL`. */
  model?: string;
  /** Instrucción de sistema (va en `systemInstruction`). */
  system: string;
  /** Prompt del turno actual; se añade SIEMPRE el último, con role `user`. */
  prompt: string;
  /** Si es cierto se pide respuesta JSON (`responseMimeType`). */
  json?: boolean;
  /**
   * Forma exigida a la respuesta JSON (`generationConfig.responseSchema`): solo
   * tiene sentido con `json: true`, que es quien rellena `responseMimeType`.
   */
  responseSchema?: ResponseSchema;
  /** Conversación anterior, en orden; el rol ya es el de Gemini (`user`/`model`). */
  history?: ChatMsg[];
  /** Nivel de razonamiento; `'auto'` deja que elija el modelo. */
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'auto';
  /** Pide los pensamientos como partes con `thought: true` en la respuesta. */
  includeThoughts?: boolean;
  /** Tope de tokens de respuesta (4096 por defecto). */
  maxOutputTokens?: number;
  /** Para cancelar la llamada desde la UI. */
  signal?: AbortSignal;
  /**
   * Tiempo máximo por intento en ms (`REQUEST_TIMEOUT_MS` por defecto). Se
   * expone para los tests y para que un caller pueda acortarlo.
   */
  timeoutMs?: number;
  /**
   * Aviso de «va lento»: se llama UNA vez por intento cuando la petición pasa
   * de `slowMs` (`SLOW_NOTIFY_MS`) sin contestar. Informa, no aborta: la UI lo
   * usa para enseñar «tardando más de lo normal» y un botón de cancelar.
   */
  onSlow?: () => void;
  /** Umbral de `onSlow` en ms (`SLOW_NOTIFY_MS` por defecto; lo usan los tests). */
  slowMs?: number;
}

/** Resultado de una llamada correcta. */
export interface GenResult {
  /** Turno original de Gemini, necesario para devolver las firmas de las llamadas. */
  toolParts?: ApiPart[];
  /** Texto final (sin pensamientos), recortado. */
  text: string;
  /** Partes con `thought: true`, solo si la respuesta las trae. */
  thoughts?: string;
  /** `finishReason` del primer candidato. `MAX_TOKENS` NO es un error: la UI avisa. */
  finish?: string;
  /** `usageMetadata` traducido a los nombres cortos de la app. */
  usage?: { prompt: number; candidates: number; thoughts?: number; total: number };
  /** Modelo usado (el pedido, no el `modelVersion` que devuelve la API). */
  model: string;
  /** Milisegundos transcurridos desde que se lanzó la petición. */
  ms: number;
}

/** Error tipado de la API: `kind` dice qué tiene que hacer la UI. */
export class GeminiError extends Error {
  readonly kind: 'auth' | 'quota' | 'blocked' | 'http' | 'network' | 'empty' | 'parse';
  readonly status?: number;
  /**
   * true = ese 429 es del límite DIARIO (Google lo deja en `error.details`), no
   * del por minuto: no se recupera esperando segundos, así que `retryReason`
   * ni lo reintenta y la UI puede mandarlo directo al plan local.
   */
  readonly daily?: boolean;

  constructor(kind: GeminiError['kind'], message: string, status?: number, daily?: boolean) {
    super(message);
    this.name = 'GeminiError';
    this.kind = kind;
    this.status = status;
    if (daily) this.daily = true;
  }
}

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

/**
 * Tiempo máximo de cada petición HTTP (una llamada colgada no bloquea la app).
 * 180 s: los modelos con thinking alto (p. ej. 3.5/3.8 flash con thinking
 * high) superan con frecuencia los 60 s en tareas JSON largas.
 */
export const REQUEST_TIMEOUT_MS = 180_000;

/**
 * Espera por intento según el nivel de pensamiento (`thinkingLevel`).
 *
 * Las tareas JSON del coach (historial + inventario + esquema) tardan 30-90 s
 * con thinking alto con toda normalidad: un tope único de 60 s las cortaba en
 * seco y mandaba al usuario al plan local con el modelo aún trabajando.
 */
const THINKING_TIMEOUT_MS: Record<string, number> = {
  minimal: 60_000,
  low: 60_000,
  medium: 120_000,
  high: 240_000,
  xhigh: 300_000,
};

/**
 * Espera recomendada para un nivel de pensamiento. `'auto'` (o un nivel
 * desconocido) deja `REQUEST_TIMEOUT_MS`; el usuario puede pisarla con
 * `ai.timeoutSec` (Ajustes → Coach IA).
 */
export function thinkingTimeoutMs(level?: string | null): number {
  const key = (level ?? '').trim().toLowerCase();
  return THINKING_TIMEOUT_MS[key] ?? REQUEST_TIMEOUT_MS;
}

/**
 * A partir de aquí la UI avisa de que la llamada va lenta (con botón para
 * cancelar) en vez de parecer colgada. Se emite SIN cortar la petición: el
 * corte sigue siendo el tope duro (`timeoutMs`).
 */
export const SLOW_NOTIFY_MS = 60_000;

/**
 * Señal de un intento: externa (cancelación de la UI) + temporizador propio.
 * Se combinan con `AbortSignal.any` cuando existe; si no, se reenvía el abort
 * con listeners. `timedOut` distingue el vencimiento del aborto del usuario.
 */
interface Deadline {
  signal: AbortSignal;
  timedOut: () => boolean;
  dispose: () => void;
}

function deadline(
  external: AbortSignal | undefined,
  timeoutMs: number,
  onSlow?: () => void,
  slowMs = SLOW_NOTIFY_MS,
): Deadline {
  const timerController = new AbortController();
  let expired = false;
  const timer = setTimeout(
    () => {
      expired = true;
      timerController.abort();
    },
    Math.max(1, timeoutMs),
  );
  /* El aviso de lentitud es un temporizador APARTE del vencimiento: solo avisa.
     No se programa si el tope es tan corto que llegaría a la vez o después. */
  const slowTimer =
    onSlow && slowMs > 0 && slowMs < timeoutMs ? setTimeout(onSlow, slowMs) : null;

  const signals: AbortSignal[] = [];
  if (external) signals.push(external);
  signals.push(timerController.signal);

  let signal: AbortSignal;
  let detach = (): void => undefined;
  if (typeof AbortSignal.any === 'function') {
    signal = AbortSignal.any(signals);
  } else {
    const relay = new AbortController();
    const listeners = signals.map((source) => {
      const onAbort = (): void => relay.abort(source.reason);
      if (source.aborted) onAbort();
      else source.addEventListener('abort', onAbort);
      return () => source.removeEventListener('abort', onAbort);
    });
    signal = relay.signal;
    detach = () => listeners.forEach((off) => off());
  }

  return {
    signal,
    timedOut: () => expired,
    dispose: () => {
      clearTimeout(timer);
      if (slowTimer !== null) clearTimeout(slowTimer);
      detach();
    },
  };
}

/** Error de vencimiento: `network` para que la UI lo trate como caída de red. */
function timeoutError(timeoutMs: number): GeminiError {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  return new GeminiError('network', `Gemini no respondió a tiempo (${seconds} s)`);
}

/** Cuerpo de la respuesta, leído campo a campo y de forma tolerante. */
interface ApiPart {
  functionCall?: { name: string; args?: unknown; id?: string };
  text?: string;
  thought?: boolean;
}

interface ApiCandidate {
  content?: { parts?: ApiPart[] };
  finishReason?: string;
}

interface ApiError {
  code?: number | string;
  message?: string;
  status?: string;
  /** `QuotaFailure`/`RetryInfo` de Google: de ahí sale la cuota diaria */
  details?: unknown;
}

interface ApiReply {
  error?: ApiError;
  promptFeedback?: { blockReason?: string };
  candidates?: ApiCandidate[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}

/** `Response` leída a mano: los tests mockean la respuesta y no siempre traen todo. */
interface LooseResponse {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<unknown>;
}

interface ThinkingConfig {
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  includeThoughts?: boolean;
}

interface GenerationConfig {
  maxOutputTokens: number;
  responseMimeType?: string;
  responseSchema?: ResponseSchema;
  thinkingConfig?: ThinkingConfig;
}

/**
 * `generationConfig.thinkingConfig`: `thinkingLevel` más `includeThoughts`.
 * `'auto'` cuenta como "sin nivel" y deja decidir al modelo. Gemini 4 Hydrogen
 * rechaza `minimal` con HTTP 400, así que ahí se manda `low`. Si no hay nada que
 * configurar no se manda la clave.
 */
function thinkingConfig(o: GenOpts): ThinkingConfig | undefined {
  const tc: ThinkingConfig = {};
  const model = String(o.model ?? '').trim() || DEFAULT_MODEL;
  if (o.thinkingLevel && o.thinkingLevel !== 'auto') {
    tc.thinkingLevel =
      model === 'gemini-4-hydrogen' && o.thinkingLevel === 'minimal' ? 'low' : o.thinkingLevel;
  }
  if (o.includeThoughts) tc.includeThoughts = true;
  return Object.keys(tc).length ? tc : undefined;
}

/**
 * `contents` válido para `generateContent`: SIEMPRE empieza en `user`, alterna
 * `user`/`model`, termina en el turno actual (que es `user`) y nunca trae
 * turnos con `parts` vacíos.
 *
 * La API rechaza con 400 `INVALID_ARGUMENT` un historial que arranque en
 * `model`, con dos turnos seguidos del mismo rol o con textos vacíos:
 * eso no podía pasar porque el chat nacía con el usuario y el historial se
 * metía como texto dentro del prompt. Ahora que la conversación viaja como
 * `contents`, un turno cortado, un mensaje en blanco o una conversación de la
 * copia  pueden romper la llamada entera. Aquí se descartan los
 * `model` iniciales, se ignoran los vacíos y se fusionan los consecutivos del
 * mismo rol (son dos turnos del mismo emisor seguidos, algo que el modelo ve
 * igual mejor en un solo mensaje).
 */
function normalizeContents(
  o: Pick<GenOpts, 'history' | 'prompt'>,
): { role: ChatMsg['role']; parts: { text: string }[] }[] {
  const turns: ChatMsg[] = [];
  const push = (m: ChatMsg): void => {
    const text = String(m.text ?? '').trim();
    if (!text) return;
    const last = turns[turns.length - 1];
    if (last && last.role === m.role) last.text += `\n\n${text}`;
    else turns.push({ role: m.role, text });
  };
  for (const m of o.history ?? []) push(m);
  /* Un inicio de conversación del modelo no es válido: se corta por la base */
  while (turns.length && turns[0].role !== 'user') turns.shift();
  /* El turno actual SIEMPRE cierra la petición como `user`. Un prompt vacío es
     un bug del caller: la API lo rechazaría con un 400 seguro, así que se corta
     aquí con un error claro en vez de mandar `parts: [{ text: '' }]`. */
  const prompt = String(o.prompt ?? '').trim();
  if (!prompt) {
    throw new GeminiError('parse', 'La petición no tiene texto: el prompt está vacío');
  }
  push({ role: 'user', text: prompt });
  return turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] }));
}

/**
 * Cuerpo de la petición. Puro: ni red ni estado, así que el contrato de la API
 * (historial + prompt al final, systemInstruction y generationConfig) se puede
 * verificar con tests sin salir del sitio.
 *
 * `dropThinking` borra `generationConfig.thinkingConfig` ENTERO (level, budget
 * e `includeThoughts`): es el último recurso del reintento por respuestas sin
 * texto (ver `generate`), para modelos que con thinking devuelven solo thoughts.
 */
export function buildBody(o: GenOpts, opts: { dropThinking?: boolean } = {}): unknown {
  const contents = normalizeContents(o);

  const generationConfig: GenerationConfig = {
    maxOutputTokens: o.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
  };
  if (o.json) generationConfig.responseMimeType = 'application/json';
  /* Solo con `json: true`: la API exige `responseMimeType: application/json`
     junto al schema y rechaza la llamada si mandamos un schema sin pedir JSON */
  if (o.json && o.responseSchema) generationConfig.responseSchema = o.responseSchema;
  const tc = opts.dropThinking ? undefined : thinkingConfig(o);
  if (tc) generationConfig.thinkingConfig = tc;

  return {
    contents: o.historyExchange ? [
      ...contents,
      { role: 'model', parts: o.historyExchange.modelParts },
      { role: 'user', parts: o.historyExchange.answers },
    ] : contents,
    ...(o.historyTool && !o.json ? {
      tools: [{ functionDeclarations: [{
        name: 'consultar_historial',
        description: 'Consulta series registradas de un ejercicio concreto del perfil actual.',
        parameters: { type: 'OBJECT', properties: {
          ejercicio: { type: 'STRING', description: 'Nombre exacto del ejercicio' },
          tipo: { type: 'STRING', enum: ['full','reciente','evolucion'] },
          desde: { type: 'STRING', description: 'Fecha inicial YYYY-MM-DD' },
          hasta: { type: 'STRING', description: 'Fecha final YYYY-MM-DD' },
          limite: { type: 'INTEGER' },
        }, required: ['ejercicio'] },
      }] }],
      ...(o.historyExchange ? { toolConfig: { functionCallingConfig: { mode: 'NONE' } } } : {}),
    } : {}),
    systemInstruction: { parts: [{ text: o.system }] },
    generationConfig,
  };
}

/**
 * Fallback de mensaje cuando la API no devuelve `error.message` (p. ej. una
 * página HTML de un proxy). El texto crudo NO se enseña al usuario: puede traer
 * HTML o detalles internos de Google. Va a `console.warn` para diagnosticar.
 */
function fallbackMessage(status: number | undefined, raw: string): string {
  const code = status ?? '?';
  if (raw) console.warn(`[coach] Respuesta no-JSON de Gemini (HTTP ${code}):`, raw.slice(0, 500));
  return `Gemini devolvió una respuesta no válida (HTTP ${code})`;
}

/**
 * Mensaje en castellano para un error `http` (5xx sobre todo). La API contesta
 * en inglés («This model is currently experiencing high demand…») y la app es en
 * castellano: no se enseña el texto crudo de Google, se explica qué pasó y qué
 * hacer. `auth`/`quota` conservan el mensaje de la API (ya suelen venir
 * traducidos y la UI los clasifica por `kind`).
 */
function httpMessage(status: number | undefined, apiMessage: string): string {
  if (status !== undefined && status >= 500) {
    return 'El servicio de Gemini está saturado o no disponible ahora mismo. Reinténtalo en unos segundos.';
  }
  const detail = apiMessage.trim();
  return detail
    ? `La API de Gemini rechazó la petición (HTTP ${status ?? '?'}): ${detail}`
    : `La API de Gemini devolvió un error (HTTP ${status ?? '?'})`;
}

/** HTTP con error: 401/403 → clave, 429 → cuota, el resto → http (siempre con `status`). */
function httpError(status: number | undefined, data: unknown, raw: string): GeminiError {
  const reply = data && typeof data === 'object' ? (data as ApiReply) : null;
  const apiErr = reply?.error;
  const httpish = status !== undefined && status >= 400 ? status : undefined;
  const apiCode = typeof apiErr?.code === 'number' ? apiErr.code : undefined;
  const code = httpish ?? apiCode;
  const apiStatus =
    typeof apiErr?.status === 'string'
      ? apiErr.status
      : typeof apiErr?.code === 'string'
        ? apiErr.code
        : '';
  const rawMessage = apiErr?.message || fallbackMessage(status, raw);
  let kind: GeminiError['kind'] = 'http';
  if (
    code === 401 ||
    code === 403 ||
    apiStatus === 'UNAUTHENTICATED' ||
    apiStatus === 'PERMISSION_DENIED'
  )
    kind = 'auth';
  else if (code === 429 || apiStatus === 'RESOURCE_EXHAUSTED') kind = 'quota';
  /* Solo el 429 puede ser el límite diario (el texto de Google va en inglés, de
     ahí que se mire `rawMessage`): el mensaje lleva la marca para que la UI diga
     «cuota diaria» en vez de repetir ese texto. */
  const daily = kind === 'quota' && isDailyQuota(apiErr, rawMessage);
  /* Los `http` (5xx incluidos) se traducen: el usuario no debe leer inglés. */
  const message =
    kind === 'http' && apiErr?.message ? httpMessage(code ?? status, apiErr.message) : rawMessage;
  return new GeminiError(
    kind,
    daily ? `Cuota diaria de Gemini agotada: ${message}` : message,
    code ?? status,
    daily,
  );
}

/**
 * ¿Un `retryDelay` de Google («41s», «5m», «1.5h») son segundos? Devuelve
 * `NaN` si la cadena no la entendemos, para no convertir un detalle nuevo en
 * una decisión equivocada.
 */
function retryDelaySeconds(value: unknown): number {
  if (typeof value !== 'string') return Number.NaN;
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/.exec(value.trim());
  if (!match) return Number.NaN;
  const n = Number(match[1]);
  const unit = match[2] ?? 's';
  if (unit === 'h') return n * 3600;
  if (unit === 'm') return n * 60;
  if (unit === 'ms') return n / 1000;
  return n;
}

/** `quotaId`/`metricName`/`description` que nombran un límite POR DÍA. */
const DAY_QUOTA_RE = /perday|daily/i;

/**
 * ¿Un 429 es del límite DIARIO y no del por minuto? La distinción vive en
 * `error.details`:
 *
 * - `QuotaFailure.violations[].quotaId` (p. ej. `…PerDayPerProject…`);
 * - un `RetryInfo` con `retryDelay` de minutos u horas (el límite por minuto
 *   se resuelve en segundos: reintentar tiene sentido, esperar un día no).
 *
 * Si no hay detalles, se mira el mensaje («…per day…»). Falso negativo → el
 * error sigue siendo un reintento normal, que es el comportamiento de siempre.
 */
function isDailyQuota(err: ApiError | undefined, message: string): boolean {
  const details = err && Array.isArray(err.details) ? err.details : [];
  for (const raw of details) {
    if (!raw || typeof raw !== 'object') continue;
    const detail = raw as Record<string, unknown>;
    const type = typeof detail['@type'] === 'string' ? detail['@type'] : '';
    if (type.includes('QuotaFailure')) {
      const violations = Array.isArray(detail.violations) ? detail.violations : [];
      for (const violation of violations) {
        if (!violation || typeof violation !== 'object') continue;
        for (const key of ['quotaId', 'metricName', 'description']) {
          const text = (violation as Record<string, unknown>)[key];
          if (typeof text === 'string' && DAY_QUOTA_RE.test(text.replace(/[\s_-]+/g, ''))) {
            return true;
          }
        }
      }
    }
    if (type.includes('RetryInfo') && retryDelaySeconds(detail.retryDelay) >= 300) return true;
  }
  return DAY_QUOTA_RE.test(message.replace(/[\s_-]+/g, ''));
}

/** Red caída (o respuesta ilegible a mitad de camino): siempre `network`. */
function networkError(err: unknown): GeminiError {
  const detail = err instanceof Error ? err.message : String(err);
  return new GeminiError('network', `No se pudo conectar con Gemini (${detail})`);
}

/* ---------- política de reintentos ---------- */

/**
 * Política de reintentos, UNA sola para todos los callers (antes dependía de si
 * había un `fetch` mockeado, y eso significaba que la ruta de producción no la
 * cubría ningún test).
 *
 * - `unusable` (la respuesta llegó pero no sirve): 2 reintentos con backoff
 *   corto de 300-600 ms, que es repetir la petición lo antes posible.
 * - `transient` (red caída, 429 o 5xx): hasta `TRANSIENT_RETRIES` reintentos con
 *   backoff exponencial + jitter, siempre con una pared de tiempo
 *   (`TRANSIENT_BUDGET_MS`) contada desde el primer intento. La API devuelve 503
 *   «high demand» en picos que se resuelven solos en segundos; un tope de 2
 *   reintentos de 300 ms se rendía ANTES de que pasara el pico. Quien quiera
 *   cortar antes tiene `GenOpts.signal`.
 *
 * Con `fetchFn` inyectado (tests) la espera es 0, pero los reintentos y la
 * pared de tiempo son los MISMOS: lo que se prueba es la política real.
 */
const UNUSABLE_RETRIES = 2;
/** Exportado para que los tests fijen el contrato sin repetir el número. */
export const TRANSIENT_RETRIES = 8;
const TRANSIENT_BUDGET_MS = 60_000;
const BACKOFF_MIN_MS = 300;
const BACKOFF_SPAN_MS = 300;
const TRANSIENT_BACKOFF_MIN_MS = 500;
const TRANSIENT_BACKOFF_MAX_MS = 4_000;

/**
 * ¿Un `GeminiError` permite reintentar y por qué?
 *
 * - `unusable` (caso i): la respuesta llegó pero no sirve — `empty` cubre
 *   candidatos ausentes, texto vacío y `finishReason` `MALFORMED_RESPONSE`.
 * - `transient` (caso ii): fallo de red, 429 o un 5xx del servidor.
 * - `null`: nunca se reintenta (auth 400/403, `blocked`, `parse`, resto de 4xx
 *   y la cuota DIARIA: reintentarla solo añade latencia a un error que no se
 *   resuelve esperando segundos).
 */
function retryReason(err: GeminiError): 'unusable' | 'transient' | null {
  if (err.daily) return null;
  if (err.kind === 'empty') return 'unusable';
  if (err.kind === 'network') return 'transient';
  if (err.kind === 'quota' && err.status === 429) return 'transient';
  if (err.kind === 'http' && typeof err.status === 'number' && err.status >= 500) {
    return 'transient';
  }
  return null;
}

/**
 * Pausa antes del siguiente intento. Con `fetchFn` inyectado es 0 (los tests no
 * esperan de verdad); en red real un transitorio espera con backoff exponencial
 * + jitter y el resto con los 300-600 ms de siempre.
 */
function backoff(fetchFn: unknown, reason: 'unusable' | 'transient', attempt: number): number {
  if (fetchFn) return 0;
  if (reason !== 'transient') return BACKOFF_MIN_MS + Math.floor(Math.random() * BACKOFF_SPAN_MS);
  const exp = Math.min(TRANSIENT_BACKOFF_MIN_MS * 2 ** attempt, TRANSIENT_BACKOFF_MAX_MS);
  return exp + Math.floor(Math.random() * (exp / 2));
}

/** Mensaje de fallo de un candidato sin texto utilizable (para el log del reintento). */
function unusableMessage(finish: string | undefined): string {
  if (finish === 'MALFORMED_RESPONSE') {
    return 'finishReason MALFORMED_RESPONSE: la API no devolvió una respuesta utilizable';
  }
  return 'La API devolvió una respuesta sin texto';
}

/**
 * UN intento contra la API (sin reintentos): petición, lectura de la respuesta
 * y traducción a `GenResult`. Rechaza con `GeminiError` igual que `generate`.
 *
 * `dropThinking` quita `thinkingConfig` del body: se usa en el reintento por
 * respuestas sin texto (hipótesis: thinking + ciertos modelos → solo thoughts).
 */
async function requestOnce(
  o: GenOpts,
  url: string,
  key: string,
  model: string,
  call: (url: string, init: RequestInit) => Promise<unknown>,
  dropThinking: boolean,
  t0: number,
  signal: AbortSignal | undefined,
): Promise<GenResult> {
  /* El body se monta fuera del try: un prompt vacío lanza `GeminiError('parse')`
     y no debe confundirse con un fallo de red. */
  const body = JSON.stringify(buildBody(o, { dropThinking }));
  let fetched: unknown;
  try {
    fetched = await call(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body,
      signal: signal ?? o.signal,
    });
  } catch (err) {
    if (err instanceof GeminiError) throw err;
    throw networkError(err);
  }
  const res = fetched as LooseResponse;

  const status = typeof res.status === 'number' ? res.status : undefined;
  let data: unknown = null;
  let raw = '';
  let unparsable = false;
  try {
    if (typeof res.text === 'function') raw = await res.text();
    else if (typeof res.json === 'function') data = await res.json();
  } catch (err) {
    throw networkError(err);
  }
  if (raw.trim()) {
    try {
      data = JSON.parse(raw);
    } catch {
      unparsable = true;
      data = null;
    }
  }

  const failed =
    res.ok === false || (res.ok === undefined && status !== undefined && status >= 400);
  if (failed) throw httpError(status, data, raw);
  if (unparsable) throw new GeminiError('parse', fallbackMessage(status, raw));
  if (!data || typeof data !== 'object')
    throw new GeminiError('empty', 'Respuesta vacía de la API');

  const reply = data as ApiReply;
  if (reply.error) throw httpError(status, reply, '');
  const blockReason = reply.promptFeedback?.blockReason;
  if (blockReason)
    throw new GeminiError('blocked', `Respuesta bloqueada por la API (${blockReason})`);
  const candidate = reply.candidates?.[0];
  if (!candidate) throw new GeminiError('empty', 'La API no devolvió candidatos');

  let text = '';
  let thoughts = '';
  for (const part of candidate.content?.parts ?? []) {
    if (!part.text) continue;
    if (part.thought) thoughts += part.text;
    else text += part.text;
  }

  const finish = candidate.finishReason;
  const out: GenResult = { text: text.trim(), model, ms: Date.now() - t0 };
  if (o.historyTool && !o.historyExchange && !o.json && candidate.content?.parts?.some(part => part.functionCall)) {
    out.toolParts = candidate.content.parts;
  }
  const thinking = thoughts.trim();
  if (thinking) out.thoughts = thinking;
  if (finish) out.finish = finish;
  /* Sin texto utilizable → `empty` (reintentable). MAX_TOKENS NO: hay que
     enseñar el trozo parcial a la UI, y repetir con el mismo tope no arregla nada. */
  if (finish === 'MALFORMED_RESPONSE' || (!out.text && !out.toolParts && finish !== 'MAX_TOKENS')) {
    throw new GeminiError('empty', unusableMessage(finish));
  }

  const usageMeta = reply.usageMetadata;
  if (usageMeta) {
    const usage: NonNullable<GenResult['usage']> = {
      prompt: usageMeta.promptTokenCount ?? 0,
      candidates: usageMeta.candidatesTokenCount ?? 0,
      total: usageMeta.totalTokenCount ?? 0,
    };
    if (typeof usageMeta.thoughtsTokenCount === 'number')
      usage.thoughts = usageMeta.thoughtsTokenCount;
    out.usage = usage;
  }
  return out;
}

/**
 * Llamada a `POST /v1beta/models/{model}:generateContent`.
 *
 * **Política de reintentos**:
 *
 * 1. Se reintenta SOLO si (i) la respuesta no tiene texto utilizable (sin
 *    candidatos, `finishReason` `MALFORMED_RESPONSE` o vacío, o texto vacío) o
 *    (ii) fallo de red / HTTP 429 / 5xx.
 * 2. En el ÚLTIMO reintento de (i) —y desde el primero de ellos— se quita
 *    `thinkingConfig` ENTERO del body: hipótesis comprobada en los tests de red:
 *    con thinking este modelo a veces devuelve solo thoughts y ningún candidato
 *    con texto. Los reintentos de (ii) repiten el mismo body.
 * 3. NUNCA se reintenta con texto utilizable ni en errores 400/403 (`auth`),
 *    `blocked`, `parse` ni el resto de 4xx.
 * 4. (i) son `UNUSABLE_RETRIES` reintentos con backoff de 300-600 ms. (ii) son
 *    `TRANSIENT_RETRIES` con backoff exponencial y pared de tiempo
 *    `TRANSIENT_BUDGET_MS`, para surfear los 503 «high demand» de la API sin
 *    dejar la app parada.
 * 5. La política es la MISMA con `fetchFn` inyectado o sin él; lo único que
 *    cambia es que en los tests la espera es 0 para no alargar la suite.
 *
 * Rechaza con `GeminiError`: `auth` sin key o con 401/403, `quota` con 429,
 * `blocked` si la API bloquea el prompt, `http` para el resto de errores HTTP,
 * `network` si no hay conexión, `empty` sin candidatos/texto utilizable (tras
 * agotar reintentos) y `parse` si la respuesta no era JSON. Un `finishReason`
 * `MAX_TOKENS` NO lanza: devuelve el texto parcial para que la UI pueda avisar
 * de que se cortó.
 */
export async function generate(o: GenOpts, fetchFn?: typeof fetch): Promise<GenResult> {
  const key = String(o.apiKey ?? '').trim();
  if (!key) throw new GeminiError('auth', 'Falta la API key de Gemini (Ajustes → Coach AI)');

  const model = String(o.model ?? '').trim() || DEFAULT_MODEL;
  const url = `${BASE}/models/${encodeURIComponent(model)}:generateContent`;
  const t0 = Date.now();
  const call: (url: string, init: RequestInit) => Promise<unknown> = fetchFn ?? fetch;

  const timeoutMs = o.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let dropThinking = false;
  /* El aviso de lentitud es de la LLAMADA (una vez, en el primer intento que
     pase del umbral); los reintentos no lo repiten. */
  let slowNotified = false;
  const notifySlow = (): void => {
    if (slowNotified) return;
    slowNotified = true;
    o.onSlow?.();
  };
  for (let attempt = 0; ; attempt++) {
    slowNotified = attempt > 0;
    const gate = deadline(o.signal, timeoutMs, o.onSlow ? notifySlow : undefined, o.slowMs);
    try {
      return await requestOnce(o, url, key, model, call, dropThinking, t0, gate.signal);
    } catch (err) {
      /* Un vencimiento o un aborto del usuario no se reintenta: solo alargaría
         la espera. */
      if (gate.timedOut()) throw timeoutError(timeoutMs);
      if (o.signal?.aborted) throw new GeminiError('network', 'Llamada a Gemini cancelada');
      if (!(err instanceof GeminiError)) throw err;
      const reason = retryReason(err);
      if (!reason) throw err;
      const transient = reason === 'transient';
      if (attempt >= (transient ? TRANSIENT_RETRIES : UNUSABLE_RETRIES)) throw err;
      if (transient && Date.now() - t0 >= TRANSIENT_BUDGET_MS) throw err;
      /* (i): a partir de AHORA el body se manda sin thinkingConfig */
      if (reason === 'unusable') dropThinking = true;
      const wait = backoff(fetchFn, reason, attempt);
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    } finally {
      gate.dispose();
    }
  }
}

/**
 * Comprobación rápida de conexión: manda un prompt que solo se puede contestar
 * con "OK" y sin thinking para que sea barata. No lanza nunca: devuelve `ok` y,
 * si falla, el mensaje del error en `detail` y su `kind` (`auth` = la key no
 * vale o el modelo no está disponible para tu proyecto), para que la UI pueda
 * abrir el aviso concreto en vez de un toast genérico.
 */
export async function testConnection(
  apiKey: string,
  model: string,
  fetchFn?: typeof fetch,
): Promise<{ ok: boolean; ms: number; detail: string; kind?: GeminiError['kind'] }> {
  const t0 = Date.now();
  try {
    const res = await generate(
      {
        apiKey,
        model,
        system: 'Eres un comprobador de conexión. Responde solo "OK".',
        prompt: 'Responde exactamente con: OK',
      },
      fetchFn,
    );
    const ok = res.text.includes('OK');
    return {
      ok,
      ms: Date.now() - t0,
      detail: ok ? res.text : `No respondió "OK": ${res.text.slice(0, 80)}`,
    };
  } catch (err) {
    return {
      ok: false,
      ms: Date.now() - t0,
      detail: err instanceof Error ? err.message : String(err),
      kind: err instanceof GeminiError ? err.kind : undefined,
    };
  }
}
