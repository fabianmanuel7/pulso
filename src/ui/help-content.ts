/**
 * Contenido del sistema de ayuda (spec `help-ux.md` §3.1 y `help-content.md`).
 *
 * Módulo **puro**: solo importa de `domain/` (`norm` para la búsqueda) — ni DOM,
 * ni signals, ni estado de la app. Así los textos se prueban con Vitest en node
 * y el componente no decide nada: `HELP_IDS` es la fuente del tipo, así que un
 * `help="…"` escrito a mano en cualquier `.tsx` lo comprueba `npm run typecheck`.
 *
 * Convenciones de los textos:
 *
 * - `paras` son párrafos CORTOS (≤ 600 caracteres) que el modal pinta como `<p>`
 *   separados; nunca hay HTML, Preact escapa el texto solo.
 * - `see` son chips «Ver también» que cambian de tema dentro del mismo modal y
 *   siempre apuntan a ids que existen (lo vigila `help-content.test.ts`).
 * - Los discos se explican en términos de **discos**, nunca de pares: el
 *   inventario está pasando a unidades (otro bloque lo tiene en marcha).
 *
 * Las entradas de Ajustes (`opt.*`) están conectadas a `SettingsView`: cada
 * `help="opt.…"` de esa vista apunta aquí y `settings-help.test.ts` vigila que
 * no se quede ninguno sin enganchar.
 */
import { norm } from '@/domain/text';

/** Secciones de la guía, en el orden en que se listan. */
export const HELP_SECTIONS = [
  'app',
  'tabs',
  'hoy',
  'entreno',
  'rutinas',
  'calendario',
  'coach',
  'progreso',
  'ajustes',
  'glosario',
] as const;
export type HelpSection = (typeof HELP_SECTIONS)[number];

/** Título visible de cada sección en el índice de la guía. */
export const SECTION_LABELS: Record<HelpSection, string> = {
  app: 'Cómo usar Pulso',
  tabs: 'Navegación',
  hoy: 'Pestaña Hoy',
  entreno: 'Durante el entreno',
  rutinas: 'Rutinas',
  calendario: 'Calendario',
  coach: 'Coach IA',
  progreso: 'Progreso',
  ajustes: 'Ajustes que no son obvios',
  glosario: 'Glosario',
};

/** Todos los ids de ayuda, en orden de sección. De aquí sale `HelpId`. */
export const HELP_IDS = [
  /* --- cómo usar la app --- */
  'guide',
  'flow.start',
  'flow.finish',
  'flow.repeat',
  'flow.plan',

  /* --- destinos principales y «Más» --- */
  'tab.hoy',
  'tab.rutinas',
  'tab.calendario',
  'tab.coach',
  'tab.progreso',
  'tab.ajustes',

  /* --- Hoy --- */
  'hoy.plan',
  'hoy.lastSessions',
  'hoy.tools',

  /* --- entreno (sesión en curso) --- */
  'entreno.suggested',
  'entreno.drag',
  'entreno.entryRest',
  'entreno.platesBtn',
  'entreno.rest',

  /* --- rutinas --- */
  'rutinas.generate',
  'rutinas.rotate',
  'rutinas.autoVsIa',
  'rutinas.source',
  'rutinas.focus',
  'rutinas.guides',
  'rutinas.schedule',

  /* --- calendario --- */
  'cal.states',
  'cal.kpis',
  'cal.autoplan',
  'cal.planProposal',
  'cal.noKey',

  /* --- coach --- */
  'coach.what',
  'coach.sees',
  'coach.learns',
  'coach.memory',
  'coach.quick',
  'coach.generator',
  'coach.apiKey',
  'coach.footer',

  /* --- progreso --- */
  'prog.subtitle',
  'prog.kpis',
  'prog.e1rm',
  'prog.prs',
  'prog.consistency',
  'prog.stimulus',

  /* --- ajustes (fase 2: los datos están, la conexión no) --- */
  'opt.goal',
  'opt.level',
  'opt.days',
  'opt.units',
  'opt.autoRest',
  'opt.increment',
  'opt.showRpe',
  'opt.keepAwake',
  'opt.notify',
  'opt.lastTicks',
  'opt.material',
  'opt.plates',
  'opt.bars',
  'opt.exercises',
  'opt.model',
  'opt.thinkingLevel',
  'opt.timeoutSec',
  'opt.maxTokens',
  'opt.includeThoughts',
  'opt.systemPrompt',
  'opt.demo',
  'opt.export',
  'opt.wipe',

  /* --- glosario --- */
  'glossary.series',
  'glossary.reps',
  'glossary.volume',
  'glossary.1rm',
  'glossary.rpe',
  'glossary.rest',
  'glossary.streak',
  'glossary.pr',
  'glossary.increment',
  'glossary.equipment',
  'glossary.routine',
  'glossary.localPlan',
] as const;

export type HelpId = (typeof HELP_IDS)[number];

export interface HelpTopic {
  id: HelpId;
  section: HelpSection;
  /** cabecera del modal */
  title: string;
  /** 1..n párrafos cortos; el componente los pinta como `<p>` separados */
  paras: readonly string[];
  /** «Ver también»: chips que cambian de tema dentro del mismo modal */
  see?: readonly HelpId[];
}

export const HELP: Record<HelpId, HelpTopic> = {
  /* ---------- cómo usar la app ---------- */
  guide: {
    id: 'guide',
    section: 'app',
    title: 'Guía de la app',
    paras: [
      'La barra inferior muestra Hoy, Rutinas, Calendario, Progreso y Más. Abre Más para entrar a Coach o Ajustes. También puedes abrir esas vistas desde sus enlaces directos; Más queda marcado mientras estás en una de ellas. La sesión activa se abre en Hoy y, en modo súper simple, la barra se oculta solo durante esa sesión.',
      'Para empezar rápido: la tarjeta de Hoy deja ver el plan antes de empezar y la última sesión tiene un botón para repetirla. Si cambias de pestaña durante un entreno, la barra compacta muestra su tiempo y progreso; «Retomar sesión» vuelve a Hoy sin cerrarlo. «Auto-planificar» llena la semana, tengas o no clave de IA.',
      'Si algo no queda claro, busca el botón ⓘ que hay al lado y tócalo: te explica esa opción. Desde aquí llegas a todas, también al glosario.',
    ],
    see: ['flow.start', 'flow.finish', 'flow.repeat', 'flow.plan'],
  },
  'flow.start': {
    id: 'flow.start',
    section: 'app',
    title: 'Empezar a entrenar',
    paras: [
      'Hoy → tarjeta del día → «Empezar sesión». Si hoy no hay plan, elige «Libre» o abre una rutina desde la pestaña Rutinas.',
      'Marca cada serie con el botón «ok» de su fila; el descanso arranca solo. Al terminar, «Finalizar sesión» guarda el entreno y marca el día como hecho.',
    ],
    see: ['tab.hoy', 'entreno.suggested'],
  },
  'flow.finish': {
    id: 'flow.finish',
    section: 'app',
    title: 'Al terminar una sesión',
    paras: [
      'Al pulsar «Finalizar sesión», verás las series y la duración, además de los récords nuevos si los hubo.',
      '«Ver detalle» despliega el volumen, el RPE, las series de cada ejercicio y tu nota. «Ver progreso» abre las estadísticas; Calendario y Repetir siguen disponibles como acciones secundarias.',
    ],
    see: ['flow.start', 'tab.progreso'],
  },
  'flow.repeat': {
    id: 'flow.repeat',
    section: 'app',
    title: 'Repetir una sesión',
    paras: [
      'En Hoy, usa la tarjeta «Última sesión» o el botón «Repetir» de las últimas sesiones. También puedes abrir una sesión desde Progreso → Historial de sesiones y repetirla desde su detalle.',
      'Se abre el mismo entreno con los pesos de la última vez. Solo cambia el peso si hoy vas más fuerte: las series, los descansos y las notas vienen igual.',
    ],
    see: ['hoy.lastSessions', 'tab.progreso'],
  },
  'flow.plan': {
    id: 'flow.plan',
    section: 'app',
    title: 'Auto-planificar la semana',
    paras: [
      'Calendario → «Auto-planificar». También desde Hoy → «Plan automático». La semana se rellena con tus rutinas, tu material y tu historial.',
      'Con clave la escribe el coach (sello «IA»); sin clave, tu propio dispositivo (sello «local»). En los dos casos verás la propuesta antes de guardarla: la aplicas o la descartas.',
    ],
    see: ['cal.autoplan', 'cal.planProposal'],
  },

  /* ---------- navegación ---------- */
  'tab.hoy': {
    id: 'tab.hoy',
    section: 'tabs',
    title: 'Hoy',
    paras: [
      'Tu día de un vistazo: el saludo, la tarjeta del plan y la tira de la semana. «Ver los N ejercicios» despliega el contenido del plan sin empezar el entreno.',
      'La tarjeta «Última sesión» te deja repetirla con sus pesos anteriores. Más abajo aparecen las sesiones recientes y las herramientas (calculadora de discos y temporizador).',
    ],
    see: ['hoy.plan', 'flow.start'],
  },
  'tab.rutinas': {
    id: 'tab.rutinas',
    section: 'tabs',
    title: 'Rutinas',
    paras: [
      'Tus rutinas guardadas aparecen primero. «Nueva rutina» abre las opciones para empezar desde cero, usar una plantilla local o pedir una propuesta al coach.',
      'Cada tarjeta tiene Empezar, Editar, Agendar, Duplicar y Eliminar (Duplicar/Eliminar como iconos compactos).',
    ],
    see: ['rutinas.autoVsIa', 'rutinas.source', 'rutinas.guides'],
  },
  'tab.calendario': {
    id: 'tab.calendario',
    section: 'tabs',
    title: 'Calendario',
    paras: [
      'La semana muestra siete filas compactas; toca un día para abrir el mismo detalle que en la vista mensual, con estado, rutina, ejercicios y sesiones.',
      '«Limpiar» quita la planificación de ese día sin borrar las sesiones registradas. «Descanso» conserva el plan y permite restaurarlo después.',
      '«Auto-planificar» rellena la semana: con IA si tienes clave, o en tu dispositivo si no.',
    ],
    see: ['cal.states', 'cal.autoplan'],
  },
  'tab.coach': {
    id: 'tab.coach',
    section: 'tabs',
    title: 'Coach',
    paras: [
      'Abre Coach desde Más. Es el chat con IA y el planificador semanal.',
      'El chat con el coach, 6 acciones rápidas y la «Memoria del coach», que puedes editar.',
      'Puede sugerirte un entreno, revisar tu volumen o tu reparto por músculo, atacar un récord y generar ejercicios nuevos. La tarjeta de «Sugerir entreno» conserva su propuesta: puedes empezar esa sesión exacta o guardarla como rutina. Ve tu historial, tu plan y tu material, así que sus propuestas encajan con lo que entrenas.',
      'Necesita una clave de Google AI Studio. Sin ella, la app sigue funcionando con el planificador local.',
    ],
    see: ['coach.what', 'coach.sees', 'coach.apiKey'],
  },
  'tab.progreso': {
    id: 'tab.progreso',
    section: 'tabs',
    title: 'Progreso',
    paras: [
      'Arriba ves las sesiones, series y el volumen de esta semana, además de los últimos récords personales. Busca un ejercicio para consultar su evolución; «Ver estadísticas» despliega los gráficos y sus filtros.',
      'El historial aparece debajo de las estadísticas: abre una fila para ver sus series y marcas, o usa «Ver todo» para consultar la lista completa. Desde el detalle puedes repetir una sesión.',
    ],
    see: ['prog.e1rm', 'prog.prs', 'prog.subtitle'],
  },
  'tab.ajustes': {
    id: 'tab.ajustes',
    section: 'tabs',
    title: 'Ajustes',
    paras: [
      'Abre Ajustes desde Más. Los enlaces directos y las subsecciones siguen disponibles.',
      'Aquí lo configuras todo. Tiene 8 subsecciones: Perfil, Apariencia, Entreno, Equipo, Discos, Ejercicios, Coach AI y Datos.',
    ],
    see: ['opt.goal', 'guide'],
  },

  /* ---------- Hoy ---------- */
  'hoy.plan': {
    id: 'hoy.plan',
    section: 'hoy',
    title: 'Plan de hoy',
    paras: [
      '«Empezar» inicia la sesión que toca hoy: la app mira el Calendario, tus rutinas y tu historial. «Saltar» está en el menú del plan y marca el día como descanso, conservando el plan para poder restaurarlo.',
      'Si no hay nada programado aparece «Sin plan para hoy»: puedes entrenar libre, elegir una de tus rutinas o saltarte el día.',
      '«Ver los N ejercicios» abre o pliega la lista del plan. El sello dice de dónde sale: «IA» si lo escribió el coach con tu clave, «plan» si lo calculó tu dispositivo.',
    ],
    see: ['tab.hoy', 'flow.start'],
  },
  'hoy.lastSessions': {
    id: 'hoy.lastSessions',
    section: 'hoy',
    title: 'Últimas sesiones',
    paras: [
      'La tarjeta «Última sesión» repite rápidamente tu entreno más reciente. La lista de debajo muestra las sesiones recientes con fecha, volumen, duración y grupos musculares; toca una para ver sus series.',
      '«Repetir» monta otra vez esa sesión con los pesos anteriores: solo toca ajustarlos si ese día vas más fuerte.',
    ],
    see: ['flow.repeat', 'glossary.volume'],
  },
  'hoy.tools': {
    id: 'hoy.tools',
    section: 'hoy',
    title: 'Herramientas',
    paras: [
      'Dos atajos que funcionan sin sesión: la calculadora de discos te dice qué discos necesitas para un peso con el material que tienes, y el temporizador es una cuenta atrás libre (descansos, isométricos…) con presets.',
      'El temporizador no afecta a tus sesiones: mientras corre se ve en el recuadro de descanso de arriba.',
    ],
    see: ['opt.plates', 'entreno.platesBtn'],
  },

  /* ---------- entreno ---------- */
  'entreno.suggested': {
    id: 'entreno.suggested',
    section: 'entreno',
    title: 'Peso sugerido',
    paras: [
      'El peso en gris («sugerido») sale de tu última vez y de las repeticiones de hoy. La app calcula tu 1RM estimado y sube un escalón si la última vez te sobró.',
      'Si escribes otro peso, manda el tuyo: esa serie deja de ser una sugerencia.',
    ],
    see: ['glossary.1rm', 'opt.increment', 'entreno.drag'],
  },
  'entreno.drag': {
    id: 'entreno.drag',
    section: 'entreno',
    title: 'El peso se arrastra hacia abajo',
    paras: [
      'Cuando cambias el peso de una serie, ese valor se copia a las series de abajo del mismo ejercicio que estén vacías o sin marcar.',
      'Nunca sube ni toca las series ya marcadas. El RPE no se copia, y un hueco en blanco no es un cero: sigue esperando su dato.',
    ],
    see: ['entreno.suggested', 'glossary.rpe'],
  },
  'entreno.entryRest': {
    id: 'entreno.entryRest',
    section: 'entreno',
    title: 'Descanso de cada ejercicio',
    paras: [
      'El descanso asignado a este ejercicio, en segundos. Puedes cambiarlo desde el menú ⋯ del ejercicio.',
      'Con 0 no se programa descanso; si el valor no está definido, se usa el descanso general. «Descanso por ejercicio» en Ajustes → Entreno solo muestra u oculta este dato durante la sesión; no cambia el temporizador.',
    ],
    see: ['opt.autoRest', 'glossary.rest'],
  },
  'entreno.platesBtn': {
    id: 'entreno.platesBtn',
    section: 'entreno',
    title: 'Qué discos cargan este peso',
    paras: [
      'El botón «discos» abre la calculadora con el peso de ese ejercicio ya puesto. Te dice qué discos poner en cada lado, con el material que tienes.',
      'Si un peso no se puede montar, es que te faltan discos: añádelos en Ajustes → Discos.',
    ],
    see: ['opt.plates', 'opt.material'],
  },
  'entreno.rest': {
    id: 'entreno.rest',
    section: 'entreno',
    title: 'El descanso lo define cada ejercicio',
    paras: [
      'Cada ejercicio trae su propio descanso: más largo en los movimientos pesados y más corto en los aislamientos.',
      'Puedes cambiarlo desde el menú ⋯ del ejercicio, o dejar que lo ajuste el coach cuando prepara la sesión. Un valor 0 significa que no hay descanso; si el valor falta, se usa el descanso general.',
    ],
    see: ['entreno.entryRest', 'opt.autoRest'],
  },

  /* ---------- rutinas ---------- */
  'rutinas.generate': {
    id: 'rutinas.generate',
    section: 'rutinas',
    title: 'Generar rutina automática',
    paras: [
      'Desde «Nueva rutina», elige «Usar plantilla». Pulso toma una plantilla (Full body, Tren superior…) y la rellena con ejercicios que puedes hacer según tu material, con series, repeticiones y descanso según tu objetivo.',
      'Se calcula en tu dispositivo, sin conexión. Verás la propuesta antes de guardarla: si no te gusta, la descartas y no se guarda nada.',
    ],
    see: ['rutinas.autoVsIa', 'rutinas.rotate'],
  },
  'rutinas.rotate': {
    id: 'rutinas.rotate',
    section: 'rutinas',
    title: 'Evitar ejercicios de las últimas sesiones',
    paras: [
      'Con la rotación activada, la app evita proponerte los ejercicios que ya hiciste hace poco, para que cambie el estímulo.',
      '«No rotar» repite siempre los mismos. «3 sesiones» (lo normal) cambia los que salieron en tus tres últimos entrenos.',
    ],
    see: ['rutinas.generate', 'glossary.routine'],
  },
  'rutinas.autoVsIa': {
    id: 'rutinas.autoVsIa',
    section: 'rutinas',
    title: 'Opciones para crear una rutina',
    paras: [
      'Desde «Nueva rutina» puedes empezar desde cero, usar una plantilla que se calcula en tu dispositivo y sin conexión, o pedir una propuesta al coach, que tiene en cuenta tu historial.',
      'Pedir al coach necesita tu clave de Google AI Studio. Si no la has puesto, la app te lleva a Ajustes → Coach AI. Si la petición falla después de iniciar, se conserva el planificador local como alternativa.',
      'Los ejercicios que no están en tu biblioteca se pueden crear o descartar desde la propuesta. Si queda alguno por decidir, la rutina no se guarda hasta que lo resuelvas y vuelvas a pulsar «Aplicar».',
    ],
    see: ['rutinas.generate', 'coach.apiKey'],
  },
  'rutinas.source': {
    id: 'rutinas.source',
    section: 'rutinas',
    title: 'El sello de origen',
    paras: [
      'El sello dice de dónde sale la rutina. «IA»: la escribió el coach con tu clave. «auto»: la generó tu dispositivo. «manual»: es tuya.',
      'Es solo información: no cambia nada de la rutina.',
    ],
    see: ['rutinas.autoVsIa', 'glossary.localPlan'],
  },
  'rutinas.focus': {
    id: 'rutinas.focus',
    section: 'rutinas',
    title: 'Enfoque',
    paras: [
      'Una frase corta para recordar de qué va la rutina, como «tren inferior con abdomen». Sale debajo del nombre en la tarjeta.',
      'Es solo una etiqueta: no cambia los ejercicios ni el plan.',
    ],
    see: ['glossary.routine'],
  },
  'rutinas.guides': {
    id: 'rutinas.guides',
    section: 'rutinas',
    title: 'Guías visuales en el editor',
    paras: [
      'En el editor, toca la miniatura junto a un resultado para revisar su movimiento antes de añadirlo. También puedes abrir la guía desde la fila del ejercicio una vez añadido.',
      'Las guías están disponibles para los ejercicios predeterminados que tienen ilustración; los ejercicios propios y sus variantes no reciben una guía automática.',
    ],
    see: ['tab.rutinas', 'guide'],
  },
  'rutinas.schedule': {
    id: 'rutinas.schedule',
    section: 'rutinas',
    title: 'Agendar rutina',
    paras: [
      'Pone la rutina en un día concreto del calendario. La app te propone el próximo día libre y puedes cambiarlo con el selector de fecha.',
      'Si ese día ya tenía algo planificado, se sustituye por esta rutina. Las sesiones que ya has registrado no se tocan.',
    ],
    see: ['tab.calendario', 'glossary.routine'],
  },

  /* ---------- calendario ---------- */
  'cal.states': {
    id: 'cal.states',
    section: 'calendario',
    title: 'Estados de un día',
    paras: [
      'Cada día tiene un estado: «Planificado» (tiene rutina), «Hecho» (ya entrenaste), «Descanso», «Saltado» (no hiciste lo planeado) y «Libre» (sin nada). En semana y mes, toca el día para abrir el detalle compartido.',
      '«Descanso» y «Saltar» conservan el plan anterior; usa «Restaurar plan» para recuperarlo. «Limpiar» elimina el plan, el tipo, el título y el estado, pero conserva las sesiones.',
      '«Editar ejercicios del día» abre un borrador propio de esa fecha. Solo «Guardar plan del día» escribe en el calendario; cancelar descarta los cambios.',
      'Si un día tiene sesiones registradas se pone «Hecho» aunque no estuviera planeado: manda lo que entrenaste de verdad.',
    ],
    see: ['tab.calendario', 'cal.kpis'],
  },
  'cal.kpis': {
    id: 'cal.kpis',
    section: 'calendario',
    title: 'Resumen de la semana',
    paras: [
      '«Volumen semanal» son los kilos movidos en los días que entrenaste. «Planificados» son los días con plan, incluidos los que ya completaste. «Series» cuenta las series y los minutos de la semana.',
    ],
    see: ['glossary.volume', 'cal.states'],
  },
  'cal.autoplan': {
    id: 'cal.autoplan',
    section: 'calendario',
    title: 'Auto-planificar',
    paras: [
      '«Auto-planificar» rellena la semana con tus rutinas, tu material y tu historial. Con clave lo hace el coach (botón «Con IA»); sin clave, tu dispositivo.',
      'Antes de aplicarla, revisa la vista previa: muestra qué fechas y días cambiarían. Puedes aplicar la propuesta, pedir otra o descartarla; el calendario solo cambia al pulsar «Aplicar al calendario».',
    ],
    see: ['cal.planProposal', 'cal.noKey'],
  },
  'cal.planProposal': {
    id: 'cal.planProposal',
    section: 'calendario',
    title: 'Propuesta de semana',
    paras: [
      'Así quedaría la semana antes de guardarla. El sello dice quién la ha calculado y la vista previa indica las fechas que cambiarían.',
      'Puedes aplicarla, pedir otra o descartarla. Hasta que pulses «Aplicar al calendario», tu plan no cambia.',
    ],
    see: ['cal.autoplan', 'glossary.localPlan'],
  },
  'cal.noKey': {
    id: 'cal.noKey',
    section: 'calendario',
    title: 'Sin API key: plan local',
    paras: [
      'Sin clave de API, la semana la calcula tu propio dispositivo. Funciona igual; lo único que cambia es que no la escribe el coach.',
      'Si quieres usar el coach, añade la clave en Ajustes → Coach AI.',
    ],
    see: ['coach.apiKey', 'cal.autoplan'],
  },

  /* ---------- coach ---------- */
  'coach.what': {
    id: 'coach.what',
    section: 'coach',
    title: 'Qué puede hacer el coach',
    paras: [
      'Es un entrenador con IA que vive en la pestaña Coach. Le hablas en lenguaje normal y puede: montarte la sesión de hoy, sugerir una rutina, revisar tu volumen y tu reparto por músculo, decirte cómo atacar un récord, ajustar el plan de la semana y proponerte ejercicios nuevos para tu biblioteca. Para usarlo necesitas una API key de Google AI Studio.',
      'No solo contesta: lo que propone se puede llevar a la acción. «Sugerir entreno» deja una tarjeta en el chat para empezar ese entreno o guardarlo como rutina; el plan de la semana se aplica al Calendario y los ejercicios nuevos se confirman desde su tarjeta.',
    ],
    see: ['coach.sees', 'coach.quick', 'coach.generator', 'coach.apiKey'],
  },
  'coach.sees': {
    id: 'coach.sees',
    section: 'coach',
    title: 'Lo que el coach sabe de ti',
    paras: [
      'Antes de responder recibe un resumen de tus datos: el historial reciente (qué series, con qué peso y cuándo), el plan de la semana, el volumen por grupo muscular, tu material activo, tus ejercicios ★ y los que tienes prohibidos.',
      'Con eso ajusta lo que propone a lo que de verdad haces: no te manda a la barra si no tienes barra, ni repite el ejercicio de hace dos días. Y si tus datos no dan para justificar algo, te lo dice en vez de inventárselo.',
    ],
    see: ['coach.learns', 'coach.memory', 'opt.material'],
  },
  'coach.learns': {
    id: 'coach.learns',
    section: 'coach',
    title: 'Cómo aprende de ti',
    paras: [
      'Lo que le cuentas en el chat se guarda en la Memoria del coach: lesiones, cuánto llevas entrenando, lo que te gusta o te sienta mal, tus objetivos. La actualiza él solo y tú puedes corregirla o borrarla.',
      'También aprende de lo que haces: los ejercicios que marcas ★ salen primero en buscadores y generadores, y tu historial le sirve para no repetir estímulos y para ver qué te falta. Cuanto más entrenas con Pulso, mejor te conoce.',
    ],
    see: ['coach.memory', 'opt.exercises'],
  },
  'coach.memory': {
    id: 'coach.memory',
    section: 'coach',
    title: 'Memoria del coach',
    paras: [
      'Lo que el coach recuerda entre conversaciones: tus lesiones, cuánto llevas entrenando, lo que prefieres. Puedes escribirlo tú y él lo va actualizando con lo que le cuentas.',
      'Si lo borras, empieza de cero. Tiene un límite de caracteres: cuando se llena, se van quitando las entradas más antiguas.',
    ],
    see: ['coach.learns', 'coach.apiKey', 'tab.coach'],
  },
  'coach.quick': {
    id: 'coach.quick',
    section: 'coach',
    title: 'Acciones rápidas',
    paras: [
      'Son preguntas de un clic. El coach ya conoce tu historial, tu plan y tu volumen, así que solo eliges qué quieres que haga.',
      '«Sugerir entreno» conserva la propuesta en el chat para empezar esa sesión exacta o guardarla como rutina; «Romper un récord» te dice cómo atacar tu mejor marca y «Revisar volumen» mira si entrenas demasiado o muy poco.',
      'Si has escrito algo en la caja de la conversación antes de pulsar, ese texto viaja con la acción como contexto (para concretar más) y la caja se queda vacía. Con la caja vacía el chip manda su pregunta de siempre.',
    ],
    see: ['coach.what', 'coach.sees', 'tab.coach'],
  },
  'coach.generator': {
    id: 'coach.generator',
    section: 'coach',
    title: 'Generador de ejercicios nuevos',
    paras: [
      'Está en Ajustes → Ejercicios, con «Generar con IA». Le describes qué buscas (o entras desde un grupo muscular sin ejercicios) y propone ejercicios que aún no tienes, mirando tu historial y tu material.',
      'Es sincero: si lo que pides ya lo cubres, o no tienes datos para justificarlo, te lo dirá y no rellenará con ejercicios de más. Antes de crear nada ves la previsualización con sus avisos (parecido a otro ejercicio, material que no tienes…): eliges cuáles añadir y solo entonces se guardan.',
    ],
    see: ['opt.exercises', 'coach.sees'],
  },
  'coach.apiKey': {
    id: 'coach.apiKey',
    section: 'coach',
    title: 'API key del coach',
    paras: [
      'Para usar el chat y el plan con IA necesitas una clave gratuita de Google AI Studio. Se guarda solo en este navegador y va directa a Google: no pasa por ningún servidor nuestro.',
      'Sin clave la app funciona entera. La semana y las rutinas las calcula tu dispositivo. Solo se quedan sin usar el chat y las propuestas con sello «IA».',
    ],
    see: ['coach.quick', 'cal.noKey'],
  },
  'coach.footer': {
    id: 'coach.footer',
    section: 'coach',
    title: 'Pie de cada respuesta',
    paras: [
      'El pie de cada respuesta dice con qué modelo contestó, cuánto tardó, cuántos tokens gastó (lo que te cobra Google) y si aprendió algo nuevo.',
      'Si lees «respuesta cortada por maxTokens», sube el máximo de tokens en Ajustes → Coach AI.',
    ],
    see: ['opt.maxTokens', 'opt.model'],
  },

  /* ---------- progreso ---------- */
  'prog.subtitle': {
    id: 'prog.subtitle',
    section: 'progreso',
    title: 'Resumen de esta semana',
    paras: [
      'La tarjeta superior resume esta semana: sesiones completadas, series y volumen movido. El rango semanal usa la semana local actual.',
    ],
    see: ['prog.kpis', 'glossary.volume'],
  },
  'prog.kpis': {
    id: 'prog.kpis',
    section: 'progreso',
    title: 'KPIs de Progreso',
    paras: [
      'En «Ver estadísticas», «Volumen total» es todo el peso que has movido (peso × repeticiones). «Esta semana» es lo mismo solo de estos días. «Tiempo total» son las horas de entreno y «Racha» muestra las semanas en que alcanzaste tu meta. La racha actual y tu mejor marca usan todo el historial, aunque cambies el periodo.',
      'La demostración de Progreso usa una vista temporal; sus sesiones no se mezclan con tus estadísticas reales.',
    ],
    see: ['glossary.volume', 'opt.demo'],
  },
  'prog.e1rm': {
    id: 'prog.e1rm',
    section: 'progreso',
    title: 'Progresión y 1RM estimado',
    paras: [
      'El 1RM es el peso máximo que podrías levantar una sola vez. Como no entrenamos al fallo, se estima con la fórmula de Epley a partir de tu mejor serie.',
      'Sirve para comparar tu progreso aunque cambies de repeticiones. La línea del gráfico sigue ese 1RM estimado y «Récord» es tu mejor marca.',
    ],
    see: ['glossary.1rm', 'prog.prs'],
  },
  'prog.prs': {
    id: 'prog.prs',
    section: 'progreso',
    title: 'Récords personales',
    paras: [
      '«Últimos récords» muestra las marcas que mejoraste más recientemente. Toca una para abrir la evolución de ese ejercicio; «Ver tabla completa» enseña todos tus récords por 1RM estimado.',
      'Un récord nuevo solo aparece cuando superas tu marca anterior, no al repetir el mismo peso.',
    ],
    see: ['glossary.1rm', 'prog.e1rm'],
  },
  'prog.consistency': {
    id: 'prog.consistency',
    section: 'progreso',
    title: 'Consistencia',
    paras: [
      'Cuántos días has entrenado en las últimas semanas. Cuanto más oscuro sale el cuadro, más sesiones hiciste ese día.',
    ],
    see: ['glossary.streak', 'prog.kpis'],
  },
  'prog.stimulus': {
    id: 'prog.stimulus',
    section: 'progreso',
    title: 'Último estímulo',
    paras: [
      'Cuántos días llevas sin entrenar cada zona. Si alguna pasa de muchos días, como 10 en espalda, toca meterle caña pronto.',
    ],
    see: ['tab.progreso', 'glossary.volume'],
  },

  /* ---------- ajustes (fase 2) ---------- */
  'opt.goal': {
    id: 'opt.goal',
    section: 'ajustes',
    title: 'Objetivo principal',
    paras: [
      'De aquí salen las repeticiones, las series y el descanso que propone la app. Fuerza usa pocas repeticiones y descansos largos; hipertrofia, más repeticiones y descanso medio; perder grasa, series cortas y seguidas.',
      'También lo usan el coach y el generador. No cambia las rutinas que ya tengas.',
    ],
    see: ['opt.level', 'glossary.routine'],
  },
  'opt.level': {
    id: 'opt.level',
    section: 'ajustes',
    title: 'Nivel',
    paras: [
      'Tu experiencia (principiante, intermedio o avanzado). Cuanto más alto, más ejercicios y series te propone la app.',
    ],
    see: ['opt.goal'],
  },
  'opt.days': {
    id: 'opt.days',
    section: 'ajustes',
    title: 'Días de entreno por semana',
    paras: [
      'Cuántos días quieres entrenar cada semana. Con eso el planificador reparte tus rutinas y Hoy te dice si vas al día.',
    ],
    see: ['opt.goal', 'tab.hoy'],
  },
  'opt.units': {
    id: 'opt.units',
    section: 'ajustes',
    title: 'Unidades',
    paras: [
      'Kilos o libras. Solo cambia cómo se ven los pesos: por dentro todo se guarda y se calcula en kilos, así que no pierdes nada al cambiarlo.',
    ],
    see: ['glossary.volume'],
  },
  'opt.autoRest': {
    id: 'opt.autoRest',
    section: 'ajustes',
    title: 'Descanso automático al marcar serie',
    paras: [
      'Al marcar una serie arranca sola la cuenta atrás, con el descanso de ese ejercicio (o el general si el ejercicio está a 0).',
      'Si lo apagas, decides tú cuándo descansar. Los botones de +15 s y «Saltar» siguen ahí.',
    ],
    see: ['entreno.rest', 'glossary.rest'],
  },
  'opt.increment': {
    id: 'opt.increment',
    section: 'ajustes',
    title: 'Incremento de progresión',
    paras: [
      'Cuánto sube la sugerencia cuando la app ve que te sobró fuerza. Con 2,5 kg, si la última vez pusiste 60, la próxima te propondrá 62,5 en vez de repetir 60.',
      'La sugerencia nunca sube más de un escalón. Bájalo a 1 o 1,25 kg si prefieres progresar poco a poco.',
    ],
    see: ['glossary.increment', 'entreno.suggested'],
  },
  'opt.showRpe': {
    id: 'opt.showRpe',
    section: 'ajustes',
    title: 'Mostrar RPE',
    paras: [
      'El RPE es cuánto te costó la serie, del 1 al 10: 7 significa que aún podías hacer dos repeticiones y 10 que fuiste al fallo.',
      'En la vista habitual, al activarlo aparece una columna más en cada serie. El Modo súper simple la oculta; para volver a verla, apágalo en Ajustes → Entreno. El RPE se guarda y se promedia, pero no cambia ningún cálculo.',
    ],
    see: ['glossary.rpe', 'entreno.drag'],
  },
  'opt.keepAwake': {
    id: 'opt.keepAwake',
    section: 'ajustes',
    title: 'Mantener la sesión despierta',
    paras: [
      'Mientras entrenas, la pantalla no se apaga sola, así ves el descanso sin tocar el móvil. Desactívalo si te importa la batería.',
    ],
    see: ['opt.notify'],
  },
  'opt.notify': {
    id: 'opt.notify',
    section: 'ajustes',
    title: 'Notificaciones del sistema',
    paras: [
      'Para que te avise con el móvil bloqueado hace falta dar permiso de notificaciones. Sin permiso, la cuenta atrás no puede sonar con la pantalla apagada.',
      'Para comprobar cómo llega, abre Ajustes → Entreno → Avanzado y pulsa «Probar aviso con el móvil bloqueado».',
    ],
    see: ['opt.keepAwake', 'entreno.rest'],
  },
  'opt.lastTicks': {
    id: 'opt.lastTicks',
    section: 'ajustes',
    title: 'Aviso de los últimos 3 s',
    paras: [
      'Tres pitidos suaves justo antes de que acabe el descanso, para colocarte sin mirar el móvil.',
    ],
    see: ['opt.autoRest'],
  },
  'opt.material': {
    id: 'opt.material',
    section: 'ajustes',
    title: 'Tu material',
    paras: [
      'Marca solo lo que tengas. Con esta lista la app descarta los ejercicios que no puedes hacer y calcula qué discos necesitas.',
      'Si usas barra o mancuernas ajustables, marca también los discos. Si solo haces máquinas o peso corporal, no hace falta.',
    ],
    see: ['opt.plates', 'glossary.equipment'],
  },
  'opt.plates': {
    id: 'opt.plates',
    section: 'ajustes',
    title: 'Discos disponibles',
    paras: [
      'Los discos que tienes y de cuánto son. Con esto la calculadora sabe el máximo que puedes cargar en la barra y en cada mancuerna.',
      'Si un peso no se puede montar, o te faltan discos o ese material está apagado.',
    ],
    see: ['opt.material', 'entreno.platesBtn'],
  },
  'opt.bars': {
    id: 'opt.bars',
    section: 'ajustes',
    title: 'Peso de la barra y del mango',
    paras: [
      'Cuánto pesa el material vacío, sin discos. La app lo suma a lo que cargas: si tu barra olímpica pesa 20 kg, ponlo aquí o el cálculo saldrá bajo.',
      'Si es una barra de plástico o un mango de 0 kg, déjalo como está.',
    ],
    see: ['opt.plates'],
  },
  'opt.exercises': {
    id: 'opt.exercises',
    section: 'ajustes',
    title: 'Biblioteca de ejercicios',
    paras: [
      'Tu biblioteca, agrupada por músculo. Arriba eliges qué ver: ★ Favoritos, Catálogo, Propios u Ocultos. El atajo «★ Los de mis récords» marca de golpe los que ya tienen marca, y cada fila dice cuándo lo entrenaste, tu mejor 1RM y cuántas veces lo has hecho.',
      '★ son los que salen primero en los buscadores y generadores. «Oculto» solo lo esconde de esta lista. «Prohibido» es el único que lo quita de las propuestas. Para hacer algo con varias filas a la vez, pulsa «Seleccionar».',
    ],
    see: ['coach.generator', 'opt.material', 'glossary.equipment'],
  },
  'opt.model': {
    id: 'opt.model',
    section: 'ajustes',
    title: 'Modelo',
    paras: [
      'Qué versión de Gemini usa el coach. Se cambia en Ajustes → Coach AI → Avanzado. Hay tres: «Gemini 4 Hydrogen», el más capaz y el que viene marcado; «Gemini 3.8 Flash», respaldo estable; y «Gemini 3.5 Flash-Lite», rápido y económico para el día a día.',
    ],
    see: ['opt.thinkingLevel', 'coach.apiKey'],
  },
  'opt.thinkingLevel': {
    id: 'opt.thinkingLevel',
    section: 'ajustes',
    title: 'Nivel de pensamiento',
    paras: [
      'Cuánto piensa el modelo antes de responder. «Bajo» contesta rápido y es lo normal. Súbelo para rutinas complicadas o análisis: tardará más y gastará más.',
    ],
    see: ['opt.timeoutSec', 'opt.maxTokens'],
  },
  'opt.timeoutSec': {
    id: 'opt.timeoutSec',
    section: 'ajustes',
    title: 'Espera máxima de respuesta',
    paras: [
      'Cuántos segundos espera la app a que Gemini conteste antes de darse por vencida y usar el plan local. En 0 se ajusta sola al nivel de pensamiento: 60 s con bajo, 120 con medio y 240 con alto.',
      'Súbela si usas un modelo lento o pensamiento alto y acabas siempre en el plan local. Durante la espera el aviso dice cuánto lleva y te deja cancelar sin cortar la app.',
    ],
    see: ['opt.thinkingLevel', 'opt.maxTokens'],
  },
  'opt.maxTokens': {
    id: 'opt.maxTokens',
    section: 'ajustes',
    title: 'Máximo de tokens de salida',
    paras: [
      'Cuánto puede escribir el coach de una vez (4096 por defecto). Los tokens de pensamiento cuentan dentro de este tope, así que con pensamiento alto puede quedarse sin sitio: súbelo si una rutina se queda a medias.',
      'Las propuestas de entreno y de plan semanal piden un mínimo más alto por su cuenta, porque un plan de 7 días es un JSON largo.',
    ],
    see: ['coach.footer', 'opt.thinkingLevel'],
  },
  'opt.includeThoughts': {
    id: 'opt.includeThoughts',
    section: 'ajustes',
    title: 'Mostrar razonamiento del modelo',
    paras: [
      'Muestra un resumen de cómo ha pensado el modelo antes de responder. Es para curiosear; apágalo si ensucia el chat.',
    ],
    see: ['opt.thinkingLevel'],
  },
  'opt.systemPrompt': {
    id: 'opt.systemPrompt',
    section: 'ajustes',
    title: 'Instrucciones del sistema',
    paras: [
      'El texto que se manda delante de cada pregunta: cómo responder, en qué idioma y qué priorizar. Es el manual de uso del chat.',
      'Si lo dejas vacío, vuelve el de Pulso en la siguiente pregunta.',
    ],
    see: ['coach.memory', 'opt.model'],
  },
  'opt.demo': {
    id: 'opt.demo',
    section: 'ajustes',
    title: 'Datos de ejemplo',
    paras: [
      '«Ver demostración en Progreso» abre una vista separada con sesiones inventadas para explorar los gráficos.',
      'Los datos son temporales y no cuentan en tu historial, Coach ni sugerencias de peso. Puedes salir desde Progreso o Ajustes → Datos.',
    ],
    see: ['prog.kpis', 'tab.progreso'],
  },
  'opt.export': {
    id: 'opt.export',
    section: 'ajustes',
    title: 'Exportar e importar copia',
    paras: [
      'Exportar descarga un archivo JSON con todo: ajustes, material, rutinas, sesiones y calendario. Sirve como copia o para pasarlo a otro móvil.',
      'Importar sustituye lo que tienes ahora, así que haz una copia antes.',
    ],
    see: ['opt.wipe'],
  },
  'opt.wipe': {
    id: 'opt.wipe',
    section: 'ajustes',
    title: 'Borrar todo',
    paras: [
      'Borra las rutinas, las sesiones, el calendario y los ajustes del perfil activo; los demás perfiles se conservan. Haz una copia antes si no quieres perderlo.',
    ],
    see: ['opt.export'],
  },

  /* ---------- glosario ---------- */
  'glossary.series': {
    id: 'glossary.series',
    section: 'glosario',
    title: 'Serie',
    paras: [
      'Un grupo de repeticiones seguidas con el mismo peso. 4 × 10 son 4 series de 10 repeticiones.',
    ],
    see: ['glossary.reps'],
  },
  'glossary.reps': {
    id: 'glossary.reps',
    section: 'glosario',
    title: 'Repetición',
    paras: ['Subir y bajar el peso una vez. 10 reps son 10 veces.'],
    see: ['glossary.series'],
  },
  'glossary.volume': {
    id: 'glossary.volume',
    section: 'glosario',
    title: 'Volumen (kg movidos)',
    paras: [
      'El trabajo que has hecho: peso × repeticiones de todas tus series marcadas. Se muestra en kilos aunque uses libras.',
    ],
    see: ['glossary.series', 'prog.kpis'],
  },
  'glossary.1rm': {
    id: 'glossary.1rm',
    section: 'glosario',
    title: '1RM',
    paras: [
      'El peso máximo que crees que podrías levantar una sola vez. Aquí se estima con la fórmula de Epley a partir de tus series.',
    ],
    see: ['prog.e1rm', 'prog.prs'],
  },
  'glossary.rpe': {
    id: 'glossary.rpe',
    section: 'glosario',
    title: 'RPE',
    paras: [
      'Cuánto te costó la serie, del 1 al 10. 7 es que aún te quedaban dos repeticiones y 10 que fuiste al fallo. Solo se guarda y se promedia.',
    ],
    see: ['opt.showRpe', 'entreno.drag'],
  },
  'glossary.rest': {
    id: 'glossary.rest',
    section: 'glosario',
    title: 'Descanso',
    paras: [
      'El tiempo entre series. Lo marca cada ejercicio (más en los pesados, menos en los aislamientos) y puedes cambiarlo en plena sesión.',
      'Con el descanso automático activado, arranca solo al marcar una serie.',
    ],
    see: ['opt.autoRest', 'entreno.entryRest'],
  },
  'glossary.streak': {
    id: 'glossary.streak',
    section: 'glosario',
    title: 'Racha semanal',
    paras: [
      'Toca la llama de la cabecera para ver tu constancia. Sumas una semana cuando alcanzas tu meta de días de entrenamiento entre el lunes y el domingo. Varias sesiones el mismo día cuentan como un día.',
      'Cada cuatro semanas cumplidas ganas un protector, hasta guardar tres. Si cierras una semana por debajo de tu meta, se usa uno automáticamente para mantener la racha sin aumentarla. Sin protectores, la racha vuelve a cero.',
      'Puedes pausar la racha por vacaciones o salud. Conservas lo ganado y las semanas en pausa no suman ni gastan protectores. Al reanudar se cuenta la semana en curso.',
    ],
    see: ['prog.consistency'],
  },
  'glossary.pr': {
    id: 'glossary.pr',
    section: 'glosario',
    title: 'Récord personal (PR)',
    paras: [
      'Tu mejor marca en un ejercicio. Se compara por 1RM estimado y no por el peso de una serie suelta: por eso un récord nuevo solo sale cuando superas tu marca anterior.',
    ],
    see: ['prog.prs', 'glossary.1rm'],
  },
  'glossary.increment': {
    id: 'glossary.increment',
    section: 'glosario',
    title: 'Incremento de progresión',
    paras: ['Cuánto sube la sugerencia de peso cuando te sobra fuerza (2,5 kg por defecto).'],
    see: ['opt.increment', 'entreno.suggested'],
  },
  'glossary.equipment': {
    id: 'glossary.equipment',
    section: 'glosario',
    title: 'Material (equipo)',
    paras: [
      'Lo que marcas en Ajustes → Equipo. Decide qué ejercicios te puede proponer la app y qué discos puede calcular.',
    ],
    see: ['opt.material', 'opt.plates'],
  },
  'glossary.routine': {
    id: 'glossary.routine',
    section: 'glosario',
    title: 'Rutina, plantilla y sesión',
    paras: [
      'Rutina es tu lista guardada. Plantilla es el punto de partida de «Usar plantilla» en Nueva rutina. Sesión es lo que entrenas hoy y se guarda en el historial.',
    ],
    see: ['rutinas.generate', 'hoy.plan'],
  },
  'glossary.localPlan': {
    id: 'glossary.localPlan',
    section: 'glosario',
    title: 'Plan local vs. IA',
    paras: [
      'Quién calcula un plan: tu dispositivo, sin clave, o el coach con tu clave. El sello de la propuesta te lo dice.',
    ],
    see: ['cal.planProposal', 'coach.apiKey'],
  },
};

/** El tema de un id (el tipo lo garantiza; `HELP_IDS` lo comprueba en test). */
export function topic(id: HelpId): HelpTopic {
  return HELP[id];
}

/** Un enlace «ver también» resuelto para pintarlo, con su destino. */
export interface SeeLink {
  id: HelpId;
  title: string;
  /** Sección del tema de destino (para etiquetar el salto). */
  section: HelpSection;
  /** `true` si el destino sigue en la MISMA sección que el tema de origen. */
  same: boolean;
}

/**
 * Los «ver también» de un tema, ya resueltos. `same` deja que la UI distinga,
 * antes de pulsar, si un chip se queda en el mismo apartado o salta a otro
 * (típicamente al glosario): sin esto el usuario no sabe qué le espera.
 */
export function seeLinks(from: HelpId): SeeLink[] {
  const base = HELP[from];
  return (base.see ?? []).map((id) => {
    const t = HELP[id];
    return { id, title: t.title, section: t.section, same: t.section === base.section };
  });
}

/** Todos los temas agrupados por sección, en el orden de `HELP_SECTIONS`. */
export function topicsBySection(): { section: HelpSection; topics: HelpTopic[] }[] {
  const bySection = new Map<HelpSection, HelpTopic[]>();
  for (const id of HELP_IDS) {
    const t = HELP[id];
    const bucket = bySection.get(t.section);
    if (bucket) bucket.push(t);
    else bySection.set(t.section, [t]);
  }
  return HELP_SECTIONS.filter((section) => bySection.has(section)).map((section) => ({
    section,
    topics: bySection.get(section) ?? [],
  }));
}

/**
 * Búsqueda insensible a acentos, mayúsculas y signos (reutiliza `norm` de
 * `domain/text`). Todos los términos tienen que coincidir; sin nada que
 * buscar devuelve `[]` (no el catálogo entero).
 */
export function searchHelp(q: string): HelpTopic[] {
  const needle = norm(q);
  if (!needle) return [];
  const terms = needle.split(' ').filter(Boolean);
  return HELP_IDS.map((id) => HELP[id]).filter((t) => {
    const hay = norm(`${t.id} ${t.title} ${t.paras.join(' ')}`);
    return terms.every((term) => hay.includes(term));
  });
}
