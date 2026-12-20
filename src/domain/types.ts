/**
 * Tipos del dominio. Lo que todavía no se ha portado se marca con ★ y llega con
 * su módulo (store, data, trainer…). El objetivo es que `AppState` sea el
 * contrato único del estado y que cualquier campo sin portar se vea a simple
 * vista en lugar de esconderse detrás de un `any`.
 */

export type Unit = 'kg' | 'lb';

/** Una medida del inventario tal y como se guarda en ajustes. */
export interface PlateStock {
  w: number;
  unit: Unit;
  /** discos individuales de esa medida (entero ≥ 0); es lo que cuenta la UI */
  discs: number;
  on: boolean;
}

/** Peso de cada mango/barra sin discos. */
export type BarType = 'auto' | 'kit' | 'interior' | 'olimpica' | 'ez';
export interface BarWeights {
  barType?: BarType;
  byExercise?: Record<string, { barType?: BarType; iron?: boolean }>;
  iron?: boolean;
  /** Permite reservar un único mango independiente al planificar parejas. */
  spareIron?: boolean;
  hierro?: number;
  conector?: number;
  capacity?: number;
  olimpica: number;
  ez: number;
  mancuerna: number;
}

export type PlateModeKey = 'bar' | 'db1' | 'db2' | 'none';

export type Theme = 'amoled' | 'dark' | 'light';
export type Level = 'principiante' | 'intermedio' | 'avanzado';
export type ExerciseType = 'compuesto' | 'aislado' | 'cardio' | 'movilidad';

/* ---------- catálogo (generado en `catalog.ts`) ---------- */

/** Una pieza del catálogo de material. */
export interface EquipmentItem {
  key: string;
  label: string;
  hint: string;
  cat: string;
}

export interface MuscleGroup {
  key: string;
  label: string;
  color: string;
}

/** Opción con clave (nivel, tema, objetivo, nivel de razonamiento…). */
export interface OptionItem {
  key: string;
  label: string;
  hint?: string;
}

export interface ModelOption {
  id: string;
  label: string;
  hint: string;
}

export interface RoutineTemplate {
  id: string;
  name: string;
  hint: string;
  /** [grupo muscular, cuántos ejercicios] */
  recipe: [string, number][];
}

export interface DayType {
  key: string;
  label: string;
}

/**
 * Un ejercicio de la biblioteca. El estado guarda esta misma forma (los que crea
 * el usuario llevan `custom: true`).
 */
export interface Exercise {
  id: string;
  name: string;
  group: string;
  /** `''` = peso corporal · `'a&b|c'` = requiere a Y (b o c) */
  equip: string;
  type: ExerciseType;
  sets: number;
  repMin: number;
  repMax: number;
  rest: number;
  /** permitido / prohibido por el usuario */
  allowed: boolean;
  /**
   * ★ preferido: manda en el orden de listas y pickers y desempata en el
   * generador local. **Opcional** a propósito: `E()` del catálogo generado y las
   * literales de los tests no lo traen, así que no hay que regenerar `catalog.ts`
   * ni tocar antes (que lo ignora). En memoria `library.normalize()` lo
   * materializa como boolean, y al escribir solo se persiste `=== true`.
   */
  fav?: boolean;
  /**
   * Ocultación suave: solo presentación — fuera de los pickers y de la lista de
   * Ajustes por defecto (queda tras el segmento «Ocultos»). **No** lo leen ni el
   * coach ni el generador: para no proponer un ejercicio sigue estando
   * `allowed: false`. Mismo porqué que `fav` respecto a antes.
   */
  hidden?: boolean;
  custom: boolean;
  bw: boolean;
  tags: string[];
  tips: string;
}

/** Opcionales de `E()`  (el generador los conserva tal cual). */
export interface ExerciseOpts {
  allowed?: boolean;
  bw?: boolean;
  tags?: string[];
  tips?: string;
}

export interface AiSettings {
  shareTrainingHistory?: boolean;
  shareMemory?: boolean;
  apiKey: string;
  model: string;
  thinkingLevel: string;
  includeThoughts: boolean;
  maxTokens: number;
  /**
   * Espera máxima por respuesta en segundos (0 o vacío = automática, según el
   * nivel de pensamiento: 60/120/240 s). Un modelo lento necesita más.
   */
  timeoutSec?: number;
  systemPrompt: string;
  /** Memoria editable del coach IA (markdown). La lógica vive en `features/coach`. */
  memory?: string;
}

export interface Settings {
  name: string;
  level: Level;
  /** ★ llega con `data.js` (GOALS) */
  goal: string;
  daysPerWeek: number;
  /** Cambios por lunes local. Nunca se guarda el motivo de una pausa. */
  consistency?: {
    initialGoal?: number;
    goals?: Record<string, number>;
    pauses?: Record<string, 'pause' | 'after' | 'resume'>;
  };
  theme: Theme;
  accent: string;
  units: Unit;
  restDefault: number;
  autoRest: boolean;
  /** el coach puede proponer superseries (el editor manual siempre puede) */
  supersets: boolean;
  sound: boolean;
  volume: number;
  vibrate: boolean;
  notify: boolean;
  keepAwake: boolean;
  increment: number;
  showRpe: boolean;
  /** Mostrar el consejo breve del ejercicio durante la sesión activa. */
  showExerciseCue: boolean;
  /** Mostrar el descanso configurado para cada ejercicio durante la sesión. */
  showExerciseRest: boolean;
  /** Simplificar la presentación de la sesión activa. */
  simpleWorkoutMode: boolean;
  countdownTick: boolean;
  plates: PlateStock[];
  bars: BarWeights;
  /** modo de carga recordado por ejercicio (clave `__tool__` para la calculadora suelta) */
  plateModes: Record<string, PlateModeKey>;
  lastMount?: { key: string; outer: string[]; inner: string[] };
  ai: AiSettings;
}

/* ---------- sesiones ---------- */

/**
 * Una serie registrada. `weight: null` = sin peso (peso corporal o máquina que no
 * se anota); es distinto de `0`, que es un peso real. En las sesiones guardadas
 * el peso está en la unidad de SU sesión (`Session.unit`), no siempre en kg.
 */
export interface SetLog {
  weight: number | null;
  reps: number;
  done: boolean;
  /** posición original en la prescripción; ausente en sesiones anteriores. */
  setIndex?: number;
  ts?: string;
  /** 1-10, solo si el usuario lo apunta (`settings.showRpe`). */
  rpe?: number | null;
}

/** Un ejercicio dentro de una sesión. */
export interface SessionEntry {
  exId: string;
  /** Las reps se registraron en segundos, incluso si la guía deja de estar disponible. */
  timed?: boolean;
  name?: string;
  /** El grupo se guarda como respaldo por si el ejercicio sale de la biblioteca. */
  group?: string;
  restSec?: number;
  /** Nota personal del usuario durante la sesión (nueva propiedad). */
  personalNote?: string;
  /** Consentimiento explícito para compartir esta nota concreta con el Coach. */
  coachNoteShared?: boolean;
  /** Snapshot de la recomendación inicial y contexto opcional del resultado. */
  adaptation?: {
    recommended: {
      sets: { weight: number | null; reps: number }[];
      fromWeight?: number | null;
      jump?: boolean;
    };
    feedback?: 'time' | 'difficulty';
  };
  /** Notas legacy; las sesiones nuevas ya no las usan para notas personales. */
  notes?: string;
  /** Consejo que acompañó esta entrada; facilita repetir/cerrar ejercicios parciales. */
  cue?: string;
  /** id del par de superserie (ver `domain/supersets`); ausente = ejercicio suelto */
  superset?: string | null;
  sets: SetLog[];
  [key: string]: unknown;
}

/** Una sesión terminada (lo que `T.finish()`  apila en `state.sessions`). */
export interface Session {
  id: string;
  name?: string;
  routineId?: string | null;
  /** ISO local `YYYY-MM-DD` del día del calendario al que pertenece. */
  date: string;
  startedAt: string;
  endedAt?: string;
  /** Unidad en la que se apuntaron los pesos de esta sesión. */
  unit: Unit;
  source?: string;
  entries: SessionEntry[];
  notes?: string;
  /** RPE medio de la sesión. */
  rpe?: number | null;
  /**
   * Copia de la rutina al ARRANCAR la sesión (si arrancó desde rutina). La rutina
   * original es editable después, así que este snapshot es lo único que permite
   * saber qué cambió el usuario en plena sesión (quitar, añadir o sustituir).
   */
  plan?: RoutineItem[];
  /** id de la sesión en curso de la que salió (evita duplicarla al sincronizar) */
  liveId?: string;
  /** se guardó un ejercicio suelto sin cerrar la rutina entera */
  partial?: boolean;
  [key: string]: unknown;
}

/* ---------- sesión en curso ---------- */

/**
 * Una serie MIENTRAS entrenas. Ojo a las diferencias con `SetLog`: el peso y las
 * reps pueden estar VACÍOS (`''`) porque el usuario los está escribiendo, y el
 * vacío es distinto de `0` (`0` es "este ejercicio pesa 0 kg", que es información
 * real en un ejercicio a peso corporal).
 */
export interface ActiveSet {
  weight: number | '';
  reps: number | '';
  done: boolean;
  ts: string | null;
  /**
   * Última vez que se marcó o desmarcó la serie (ISO). `ts` solo fecha las
   * series hechas; `at` fecha también el desmarcado, y es lo que permite fusionar
   * el progreso de dos dispositivos sin que una marca vieja reviva.
   */
  at?: string | null;
  rpe: number | null;
  /** reps objetivo de la prescripción (solo para pintarlas de referencia) */
  target?: number;
  /** el peso lo puso la sugerencia de progresión, no el usuario */
  suggested?: boolean;
}

/** Un ejercicio de la sesión en curso. */
export interface ActiveEntry {
  /** Conserva los montajes originales al repetir una sesión exacta. */
  exactRepeat?: boolean;
  exId: string;
  /** Las reps se registraron en segundos, incluso si la guía deja de estar disponible. */
  timed?: boolean;
  name: string;
  /** grupo muscular del ejercicio: respaldo al cerrar si sale de la biblioteca */
  group?: string;
  /**
   * descanso de la prescripción o la biblioteca, en segundos. `0` = sin descanso
   * (cardio/movilidad); `null`/`undefined` = sin definir (se usa el de ajustes).
   */
  restSec?: number | null;
  repMin: number;
  repMax: number;
  sets: ActiveSet[];
  /** Nota personal del usuario durante la sesión. */
  notes: string;
  /** Consentimiento explícito, ligado a la nota personal de esta entrada. */
  coachNoteShared?: boolean;
  /** Snapshot inmutable de la recomendación con la que comenzó este ejercicio. */
  adaptation?: {
    recommended: {
      sets: { weight: number | null; reps: number }[];
      fromWeight?: number | null;
      jump?: boolean;
    };
    feedback?: 'time' | 'difficulty';
  };
  /** Consejo copiado de la rutina/plan al crear la entrada. */
  cue?: string;
  /** explicación legible de la sugerencia, repetición exacta o peso prescrito */
  basis?: string;
  /**
   * id del par de superserie (`domain/supersets`): dos entradas CONSECUTIVAS con
   * el mismo id se alternan y el descanso llega al cerrar el par. `null`/ausente =
   * ejercicio suelto, con su descanso de siempre.
   */
  superset?: string | null;
}

/**
 * La sesión en curso (`state.active`).
 */
export interface ActiveSession {
  id: string;
  routineId: string | null;
  name: string;
  startedAt: string;
  unit: Unit;
  entries: ActiveEntry[];
  notes: string;
  /** día del calendario al que se apuntará al terminar */
  dayIso: string;
  source: string;
  /**
   * Snapshot de la rutina con la que se arrancó: viaja aquí hasta `finishSession`,
   * que lo persiste en `Session.plan`. Ver el JSDoc de `Session.plan`.
   */
  plan?: RoutineItem[];
  /**
   * `exId` de los ejercicios que ya se cerraron como sesión suelta
   * (`domain/session.finishEntry`). Evita que, al sincronizar, el otro
   * dispositivo los vuelva a meter en la sesión en curso.
   */
  finished?: string[];
  /**
   * Última escritura de la sesión en curso (ISO). Lo sella `state/session.ts` en
   * cada cambio y es lo que decide, al fusionar dos copias, de dónde salen el
   * orden de los ejercicios y las notas: así los dos dispositivos convergen al
   * mismo resultado.
   */
  updatedAt?: string;
}

/**
 * Estado del timer de descanso. `endsAt` es la clave: el tiempo que queda se calcula
 * con `endsAt - Date.now()`, así que sobrevive a que la pestaña se congele o el móvil
 * se bloquee (un contador acumulado se quedaría parado).
 */
export interface RestState {
  /** marca de tiempo (ms) en la que termina el descanso */
  endsAt: number;
  /** segundos del descanso original (para el anillo y el "total") */
  total: number;
  running: boolean;
  /** a qué vas: el propio ejercicio o el siguiente (es el texto del aviso) */
  label: string;
  /** el aviso de fin ya se lanzó (pitido, vibración, notificación) */
  doneFired: boolean;
  doneAt: number;
  /** último segundo para el que ya sonó un tic (el bucle corre cada 500 ms) */
  lastTick: number | null;
}

/* ---------- prescripción (rutinas y planes) ---------- */

/**
 * Un ejercicio prescrito dentro de una rutina. `weight` es opcional (puede venir
 * de un plan del coach); si existe, manda sobre la sugerencia por historial, y
 * las `notes` (p. ej. "SUPERSERIE 1 (1/2)") viajan a la sesión.
 */
export interface RoutineItem {
  exId: string;
  sets?: number;
  repMin?: number;
  repMax?: number;
  rest?: number;
  weight?: number | null;
  notes?: string;
  /** id del par de superserie; dos items consecutivos con el mismo id */
  superset?: string | null;
}

/**
 * Un ejercicio de un plan del día. Puede venir con `name` en vez de `exId` (los
 * planes del coach IA a veces solo traen el nombre), así que hay que resolverlo
 * contra la biblioteca antes de usarlo.
 */
export interface PlanItem {
  exId?: string;
  name?: string;
  sets?: number;
  repMin?: number;
  repMax?: number;
  rest?: number;
  weight?: number | null;
  /** motivo del peso propuesto; si falta y hay peso, se muestra «prescrito» */
  basis?: string;
  /** objetivo de repeticiones por serie elegido por el planificador local. */
  targetReps?: number[];
  /** recomendación exacta de series/cargas, capturada al crear la propuesta. */
  recommendation?: {
    sets: { weight: number | null; reps: number }[];
    fromWeight?: number | null;
    jump?: boolean;
  };
  /** Series guardadas al repetir una sesión; no forma parte de planes normales. */
  repeatSets?: { weight: number | null; reps: number }[];
  /** Unidad en que se registraron las series repetidas. */
  sourceUnit?: Unit;
  /** id del par de superserie que propone el coach (dos seguidos, mismo id) */
  superset?: string | null;
}

/**
 * Estado persistido en `localStorage['pulso.state']` (y en `pulso.state.<id>`
 * para el resto de perfiles). `settings.plates` se guarda en **unidades**
 * (`discs`); `normalizePlates` normaliza las filas al leer y al escribir.
 */
export interface AppState {
  version: number;
  createdAt: string;
  settings: Settings;
  equipment?: unknown;
  exercises?: unknown;
  routines?: unknown;
  sessions?: Session[];
  schedule?: unknown;
  active?: ActiveSession | null;
  chat?: unknown;
  meta?: unknown;
  [key: string]: unknown;
}
