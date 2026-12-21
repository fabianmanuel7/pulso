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
  hoy: 'Hoy',
  entreno: 'Durante el entreno',
  rutinas: 'Rutinas',
  calendario: 'Calendario',
  coach: 'Coach IA',
  progreso: 'Progreso',
  ajustes: 'Ajustes',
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
      'La barra inferior lleva a Hoy, Rutinas, Calendario, Progreso y Más. En Más están Coach y Ajustes. Toca tu inicial para cambiar de perfil y la llama para consultar tu racha.',
      'En Hoy puedes revisar el plan antes de empezar. Si cambias de pestaña durante un entreno, la barra compacta muestra el progreso; tócala para volver a la sesión.',
      'Los botones ⓘ explican cada opción. Usa «Ver también» para seguir a otros temas o abrir el glosario.',
    ],
    see: ['flow.start', 'flow.finish', 'flow.repeat', 'flow.plan'],
  },
  'flow.start': {
    id: 'flow.start',
    section: 'app',
    title: 'Empezar a entrenar',
    paras: [
      'En Hoy pulsa «Empezar entrenamiento». Si no hay plan, usa «Entrenar libre» o «Elegir rutina».',
      'En «Entrenar libre» busca por nombre o músculo. Toca la miniatura para ver el movimiento o el nombre para elegirlo. En «Tu selección», arrastra cada ejercicio para cambiar el orden o toca la × para quitarlo.',
      'Marca cada serie con «ok». Si el descanso automático está activo, la cuenta atrás empieza cuando queda otra serie o ejercicio. Al terminar, pulsa «Finalizar sesión» para guardar lo hecho.',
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
      'En Hoy abre «Opciones del entrenamiento» y pulsa «Repetir última sesión». También puedes repetir una sesión reciente o buscarla en Progreso → Historial y repetirla desde su detalle.',
      'Se recuperan los ejercicios, pesos, repeticiones, descansos y consejos de esa sesión. Las series quedan sin marcar y tus notas personales y RPE empiezan vacíos.',
    ],
    see: ['hoy.lastSessions', 'tab.progreso'],
  },
  'flow.plan': {
    id: 'flow.plan',
    section: 'app',
    title: 'Auto-planificar la semana',
    paras: [
      'En Calendario, pulsa «Auto-planificar» para preparar la semana con tus rutinas, tu material y tu historial.',
      'Con Gemini conectado, la calcula el coach (sello «IA»); si no, la calcula tu dispositivo (sello «local»). Revisa la propuesta y pulsa «Aplicar al calendario» para guardarla.',
    ],
    see: ['cal.autoplan', 'cal.planProposal'],
  },

  /* ---------- navegación ---------- */
  'tab.hoy': {
    id: 'tab.hoy',
    section: 'tabs',
    title: 'Hoy',
    paras: [
      'Toca el nombre del entrenamiento para ver los ejercicios antes de empezar. En «Ajustar sesión» puedes indicar cómo te sientes y cuánto tiempo tienes.',
      'Abre «Opciones del entrenamiento» para repetir tu última sesión con sus pesos anteriores. Debajo de «Tu semana» encontrarás la calculadora de discos, el temporizador y tus sesiones recientes.',
    ],
    see: ['hoy.plan', 'flow.start'],
  },
  'tab.rutinas': {
    id: 'tab.rutinas',
    section: 'tabs',
    title: 'Rutinas',
    paras: [
      'Tus rutinas guardadas aparecen primero. «Nueva rutina» abre las opciones para empezar desde cero, usar una plantilla local o pedir una propuesta al coach.',
      'Toca la tarjeta para ver los ejercicios, las series, el peso y los descansos. Pulsa «Empezar» para entrenar o abre ⋯ para editar, agendar, duplicar o eliminar la rutina.',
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
      'Toca el engranaje del Coach para acceder a las opciones de Entrenar, Planificar y Analizar, además del perfil del coach y la conexión con Gemini.',
      'Puedes pedir una sesión, revisar el volumen o preparar la semana. La propuesta muestra las series y el peso. Con dos mancuernas, la carga es por mano. Puedes empezar desde el chat o guardar la rutina.',
      'El chat con Gemini necesita una clave de Google AI Studio. Las plantillas y el plan semanal local siguen disponibles sin clave.',
    ],
    see: ['coach.what', 'coach.sees', 'coach.apiKey'],
  },
  'tab.progreso': {
    id: 'tab.progreso',
    section: 'tabs',
    title: 'Progreso',
    paras: [
      'En Resumen ves las sesiones, las series y el volumen de esta semana. Toca una zona del mapa muscular o el total de series para ver el reparto. Abre «Ver estadísticas y récords» para consultar tus marcas y filtrar los gráficos por periodo.',
      'En Ejercicios puedes comparar sesiones. En Historial, busca por ejercicio para ver las series de ese movimiento o por músculo o fecha para encontrar una sesión. Tócala para ver el detalle, repetirla o eliminarla.',
    ],
    see: ['prog.e1rm', 'prog.prs', 'prog.subtitle'],
  },
  'tab.ajustes': {
    id: 'tab.ajustes',
    section: 'tabs',
    title: 'Ajustes',
    paras: [
      'Abre Más → Ajustes para cambiar las preferencias del perfil activo.',
      'Toca tu nombre para gestionar perfiles. En Material y equipamiento encontrarás los discos y la biblioteca de ejercicios.',
    ],
    see: ['opt.goal', 'guide'],
  },

  /* ---------- Hoy ---------- */
  'hoy.plan': {
    id: 'hoy.plan',
    section: 'hoy',
    title: 'Plan de hoy',
    paras: [
      'Pulsa «Empezar entrenamiento» para iniciar el plan de hoy. En «Opciones del entrenamiento», elige «Descansar hoy» para guardar el plan y poder restaurarlo después.',
      'Si aparece «Sin plan para hoy», puedes entrenar libre o elegir una de tus rutinas.',
      'Toca el título de la rutina para desplegar o plegar los ejercicios. El sello «IA» indica que el coach preparó el plan.',
    ],
    see: ['tab.hoy', 'flow.start'],
  },
  'hoy.lastSessions': {
    id: 'hoy.lastSessions',
    section: 'hoy',
    title: 'Últimas sesiones',
    paras: [
      'En las sesiones recientes puedes consultar la fecha, el volumen, la duración y los grupos musculares. Toca una sesión para ver sus series o pulsa «Repetir» para entrenar de nuevo.',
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
    title: 'Peso sugerido y progresión',
    paras: [
      'Pulso usa el peso de cada serie de tu última sesión. Tras 14 días sin hacer ese ejercicio, propone retomar sin subir. Si llegaste al máximo de reps en todas las series con el mismo peso y sin esfuerzo alto, busca el siguiente peso que puedas montar. Si aún te faltan reps, puede sugerir una más en la serie más corta.',
      'Sin lastre, Pulso puede proponer una repetición más en una sola serie. Para isométricos, puede añadir hasta 5 segundos. En el Coach, compara «Última vez» y «Objetivo» si coinciden las series y la carga.',
      'Tras dos intentos completos por debajo del mínimo y con esfuerzo alto, puede bajar un escalón. Un salto que resulte difícil puede consolidar la carga anterior. La sugerencia no cambia la rutina; puedes editarla para esta sesión.',
    ],
    see: ['glossary.1rm', 'opt.increment', 'entreno.drag'],
  },
  'entreno.drag': {
    id: 'entreno.drag',
    section: 'entreno',
    title: 'Copiar un peso a las series siguientes',
    paras: [
      'Al editar el peso, las repeticiones o los segundos, el cambio se copia a las series siguientes que tenían el mismo valor o estaban vacías. Se detiene al encontrar un valor distinto o una serie hecha.',
      'Para igualar los pesos, abre ⋯ y elige «Aplicar a pendientes». Se copia el peso de la primera serie pendiente a las demás sin tocar las completadas. El RPE nunca se copia.',
    ],
    see: ['entreno.suggested', 'glossary.rpe'],
  },
  'entreno.entryRest': {
    id: 'entreno.entryRest',
    section: 'entreno',
    title: 'Ver o cambiar el descanso del ejercicio',
    paras: [
      'El descanso asignado a este ejercicio, en segundos. Puedes cambiarlo desde el menú ⋯ del ejercicio.',
      'En Plancha y otros isométricos puedes ajustar el peso y los segundos. Al crear un ejercicio propio, elige «Segundos» para usar este reloj. Toca «Iniciar» para contar el tiempo. Puedes cambiar de pestaña en Pulso y volver al reloj. Marca la serie al terminar. Para quitar una serie, pulsa la × de su fila y confirma.',
      'Con 0 no se programa descanso; si el valor no está definido, se usa el descanso general. «Descanso por ejercicio» en Ajustes → Entrenamiento solo muestra u oculta este dato durante la sesión; no cambia el temporizador.',
    ],
    see: ['opt.autoRest', 'glossary.rest'],
  },
  'entreno.platesBtn': {
    id: 'entreno.platesBtn',
    section: 'entreno',
    title: 'Cómo montar los discos',
    paras: [
      'Con dos mancuernas, indica lo que levantas en cada mano. El dibujo repite la carga en los cuatro extremos. Para una barra, indica el peso total.',
      'Las flechas de la serie muestran los pesos que puedes montar. Puedes escribir otro peso a mano. En «Discos», Pulso busca la combinación más cercana con tus discos de kg y lb. «Usar» cambia la primera serie pendiente. En una superserie del Coach con ambos ejercicios pendientes cambia todas las series que faltan de ese ejercicio.',
      'En «Barra», elige «Automático» para ver dónde van los discos según el ejercicio y la carga. Los interiores van junto al conector y los exteriores junto a los cierres. Puedes fijar el reparto para ese ejercicio.',
    ],
    see: ['opt.plates', 'opt.material'],
  },
  'entreno.rest': {
    id: 'entreno.rest',
    section: 'entreno',
    title: 'Cuánto descanso queda',
    paras: [
      'Al marcar una serie, la cuenta empieza si queda trabajo por hacer: otra serie del ejercicio o el siguiente ejercicio. Desmarcar la serie cancela la cuenta. El tiempo restante aparece en el recuadro de descanso; al cambiar de pestaña, en la barra compacta.',
      'La duración sale del descanso de ese ejercicio; si no está definido, se usa el descanso general. Con 0 no se programa descanso. «Descanso automático» en Ajustes permite activar o desactivar el inicio automático.',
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
      'Pedir al coach necesita tu clave de Google AI Studio. Si no la has puesto, la app te lleva a Ajustes → Coach e inteligencia artificial. Si la petición falla después de iniciar, se conserva el planificador local como alternativa.',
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
      'Una frase corta para recordar de qué va la rutina, como «tren inferior con abdomen». Toca la tarjeta para verla.',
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
      'Si quieres usar el coach, añade la clave en Ajustes → Coach e inteligencia artificial.',
    ],
    see: ['coach.apiKey', 'cal.autoplan'],
  },

  /* ---------- coach ---------- */
  'coach.what': {
    id: 'coach.what',
    section: 'coach',
    title: 'Qué puede hacer el coach',
    paras: [
      'En Coach puedes conversar con Gemini para adaptar una sesión, revisar tu volumen o preparar la semana. También puedes pedir ideas para un récord o ejercicios nuevos. Para usar Gemini, conecta una clave de Google AI Studio.',
      'Las propuestas incluyen acciones: puedes empezar una sesión, guardarla como rutina o aplicar un plan semanal al Calendario. Revisa cada propuesta antes de aplicarla.',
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
      'Gemini puede proponer que se guarden tus preferencias u objetivos en la memoria del coach. Tú decides qué recuerdos confirmar.',
      'Los ejercicios ★ aparecen primero en buscadores y generadores. El historial ayuda a contextualizar las propuestas, pero no implica que el coach aprenda automáticamente preferencias nuevas.',
    ],
    see: ['coach.memory', 'opt.exercises'],
  },
  'coach.memory': {
    id: 'coach.memory',
    section: 'coach',
    title: 'Memoria del coach',
    paras: [
      'En Coach → Opciones → Mi perfil puedes revisar y editar lo que el coach recuerda entre conversaciones, como tu experiencia y tus preferencias.',
      'Si lo borras, empieza de cero. Tiene un límite de caracteres: cuando se llena, se van quitando las entradas más antiguas.',
    ],
    see: ['coach.learns', 'coach.apiKey', 'tab.coach'],
  },
  'coach.quick': {
    id: 'coach.quick',
    section: 'coach',
    title: 'Acciones rápidas',
    paras: [
      'Al empezar una conversación puedes elegir «Sugerir entreno» o «Plan semanal». Para ver todas las acciones, abre «Opciones» y elige Entrenar, Planificar o Analizar.',
      '«Sugerir entreno» conserva la propuesta en el chat para empezar esa sesión exacta o guardarla como rutina; «Romper un récord» te dice cómo atacar tu mejor marca y «Revisar volumen» mira si entrenas demasiado o muy poco.',
      'Activa «Superseries» en Ajustes → Entrenamiento para alternar dos ejercicios sin cambiar discos entre ellos. Por ejemplo, puedes hacer remo con barra y plancha. Pulso busca cómo repartir los discos entre los dos ejercicios. Si faltan discos o mangos, los separa. Si tienes un mango de hierro extra, actívalo en Material y equipamiento → Discos → Montajes.',
      'Si has escrito algo en la caja de la conversación antes de pulsar, ese texto viaja con la acción como contexto (para concretar más) y la caja se queda vacía. Con la caja vacía el chip manda su pregunta de siempre.',
    ],
    see: ['coach.what', 'coach.sees', 'tab.coach'],
  },
  'coach.generator': {
    id: 'coach.generator',
    section: 'coach',
    title: 'Generador de ejercicios nuevos',
    paras: [
      'Está en Ajustes → Material y equipamiento → Ejercicios, con «Generar con IA». Le describes qué buscas (o entras desde un grupo muscular sin ejercicios) y propone ejercicios que aún no tienes, mirando tu historial y tu material.',
      'Es sincero: si lo que pides ya lo cubres, o no tienes datos para justificarlo, te lo dirá y no rellenará con ejercicios de más. Antes de crear nada ves la previsualización con sus avisos (parecido a otro ejercicio, material que no tienes…): eliges cuáles añadir y solo entonces se guardan.',
    ],
    see: ['opt.exercises', 'coach.sees'],
  },
  'coach.apiKey': {
    id: 'coach.apiKey',
    section: 'coach',
    title: 'Conectar Gemini',
    paras: [
      'Ve a Más → Ajustes → Coach e inteligencia artificial. Pega tu clave de Google AI Studio en «API key de Gemini» y pulsa «Probar conexión». La clave se guarda en este navegador y se envía directamente a Google.',
      'Sin clave puedes usar la app y sus planes locales. El chat y las propuestas con sello «IA» requieren conexión con Gemini.',
    ],
    see: ['coach.quick', 'cal.noKey'],
  },
  'coach.footer': {
    id: 'coach.footer',
    section: 'coach',
    title: 'Pie de cada respuesta',
    paras: [
      'El pie de cada respuesta dice con qué modelo contestó, cuánto tardó, cuántos tokens gastó (lo que te cobra Google) y si aprendió algo nuevo.',
      'Si lees «respuesta cortada por maxTokens», sube el máximo de tokens en Ajustes → Coach e inteligencia artificial.',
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
    title: 'Tus estadísticas',
    paras: [
      'En «Ver estadísticas y récords», «Volumen total» es todo el peso que has movido (peso × repeticiones). «Esta semana» es lo mismo solo de estos días. «Tiempo total» son las horas de entreno y «Racha» muestra las semanas en que alcanzaste tu meta. La racha actual y tu mejor marca usan todo el historial, aunque cambies el periodo.',
    ],
    see: ['glossary.volume', 'prog.subtitle'],
  },
  'prog.e1rm': {
    id: 'prog.e1rm',
    section: 'progreso',
    title: 'Progresión y 1RM estimado',
    paras: [
      'El 1RM es el peso máximo que podrías levantar una sola vez. Como no entrenamos al fallo, se estima con la fórmula de Epley a partir de tu mejor serie.',
      'En ejercicios por tiempo como Plancha, el gráfico muestra los segundos de tu mejor serie en cada sesión. Si haces tres series de 35 s y antes hacías tres de 30 s, la mejora total es de 15 s.',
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
    title: 'Tamaño del salto de peso',
    paras: [
      'Define cuánto intenta subir la carga cuando completas todas las series al máximo de repeticiones, con el mismo peso y sin esfuerzo alto. Con discos, Pulso evita cambios de apenas unos gramos y saltos de más del 25 %.',
      'Tras intentos difíciles o incompletos, Pulso puede mantener o bajar la carga y volver a intentar más adelante. Este ajuste cambia el tamaño del salto, no garantiza que suba en cada sesión.',
    ],
    see: ['glossary.increment', 'entreno.suggested'],
  },
  'opt.showRpe': {
    id: 'opt.showRpe',
    section: 'ajustes',
    title: 'Mostrar RPE',
    paras: [
      'El RPE es cuánto te costó la serie, del 1 al 10: 7 significa que aún podías hacer dos repeticiones y 10 que fuiste al fallo.',
      'En la vista habitual, al activarlo aparece una columna más en cada serie. El Modo súper simple la oculta; para volver a verla, apágalo en Ajustes → Entrenamiento. El RPE se guarda y se promedia, pero no cambia ningún cálculo.',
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
      'Para comprobar cómo llega, abre Ajustes → Apariencia y notificaciones y pulsa «Probar aviso con el móvil bloqueado».',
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
      'Busca el material por nombre o abre una categoría para cambiar tu selección. El Coach usa esa lista para elegir ejercicios que puedas hacer.',
      'Si usas barra o mancuernas ajustables, marca también los discos. Si solo haces máquinas o peso corporal, no hace falta.',
    ],
    see: ['opt.plates', 'glossary.equipment'],
  },
  'opt.plates': {
    id: 'opt.plates',
    section: 'ajustes',
    title: 'Inventario y capacidad de los mangos',
    paras: [
      'Usa − y + para contar discos sueltos. Toca una medida para editar el peso, cambiar la unidad o desactivarla. La barra y las mancuernas comparten el inventario.',
      'En «Montajes», indica cuántos discos caben en cada extremo dejando sitio para el cierre. El grosor varía según el disco. Comprueba el montaje y respeta el límite de carga del equipo.',
    ],
    see: ['opt.bars', 'entreno.platesBtn'],
  },
  'opt.bars': {
    id: 'opt.bars',
    section: 'ajustes',
    title: 'Peso del equipo vacío',
    paras: [
      'Introduce el peso de cada mango sin discos. Si usas dos mancuernas, el peso que registras por mano ya incluye un mango.',
      'La barra conectada suma dos mangos y el conector. Puedes dejarlos en 0 kg si no cuentas su peso. Para la mancuerna de hierro, indica el peso de su propio mango.',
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
      'En Ajustes → Coach e inteligencia artificial → Avanzado → Modelo puedes elegir Gemini Helium, Gemini 4 Hydrogen, Gemini 3.8 Flash o Gemini 3.5 Flash-Lite. Los perfiles nuevos usan Helium. Cada perfil conserva su selección.',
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
    title: 'Racha de entrenamiento',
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
    title: 'Salto de carga',
    paras: ['Tamaño del aumento que se intenta cuando completas todas las series al máximo de repeticiones y con esfuerzo razonable. Con discos, se busca un aumento que puedas montar y que evite cambios de apenas unos gramos.'],
    see: ['opt.increment', 'entreno.suggested'],
  },
  'glossary.equipment': {
    id: 'glossary.equipment',
    section: 'glosario',
    title: 'Material (equipo)',
    paras: [
      'Lo que marcas en Ajustes → Material y equipamiento. Decide qué ejercicios te puede proponer la app y qué discos puede calcular.',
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
 * Búsqueda tolerante a preguntas naturales. Ignora palabras de pregunta,
 * agrupa sinónimos frecuentes y ordena primero los temas cuyo título coincide.
 * `guide` es un índice, no un resultado de búsqueda.
 */
const SEARCH_STOP_WORDS = new Set([
  'a', 'al', 'algo', 'como', 'con', 'cuanto', 'cuantos', 'cuantas', 'de', 'del', 'donde', 'el', 'en', 'es',
  'esta', 'este', 'hay', 'la', 'las', 'lo', 'los', 'mi', 'mis', 'para', 'quedan',
  'por', 'que', 'se', 'si', 'su', 'sus', 'un', 'una', 'unas', 'uno', 'unos',
  'y', 'yo',
]);

const SEARCH_SYNONYMS: readonly (readonly string[])[] = [
  ['repetir', 'repite', 'repeticion', 'volver', 'otra vez'],
  ['ultima', 'ultimo', 'reciente', 'anterior'],
  ['conectar', 'conecta', 'configurar', 'configura', 'conexion'],
  ['api', 'key', 'clave', 'claves'],
  ['subir', 'sube', 'aumentar', 'aumento', 'incremento', 'incrementar', 'salto', 'progresion'],
  ['peso', 'carga', 'kg', 'kilos'],
  ['racha', 'constancia'],
  ['descanso', 'descansar', 'pausa', 'reposo', 'timer', 'temporizador'],
  ['queda', 'quedan', 'restante', 'restan', 'falta', 'faltan'],
  ['sesion', 'entreno', 'entrenamiento'],
];

function searchGroup(term: string): readonly string[] {
  return SEARCH_SYNONYMS.find((group) => group.includes(term)) ?? [term];
}

function hasWords(words: readonly string[], phrase: string, allowPrefix = false): boolean {
  const wanted = phrase.split(' ');
  return words.some((_, index) => wanted.every((target, offset) => {
    const candidate = words[index + offset];
    return candidate === target || (allowPrefix && offset === wanted.length - 1 && target.length >= 3 && candidate?.startsWith(target));
  }));
}

export function searchHelp(q: string): HelpTopic[] {
  const needle = norm(q);
  if (!needle) return [];
  const terms = [...new Set(needle.split(' ').filter((term) => term && !SEARCH_STOP_WORDS.has(term)))];
  if (!terms.length) return [];
  const groups = terms.map(searchGroup);
  const phrase = norm(terms.join(' '));
  return HELP_IDS.filter((id) => id !== 'guide')
    .map((id) => {
      const t = HELP[id];
      const titleWords = norm(t.title).split(' ');
      const bodyWords = norm(`${t.id} ${t.paras.join(' ')}`).split(' ');
      const allWords = [...titleWords, ...bodyWords];
      if (!groups.every((group, index) => group.some((word) => hasWords(allWords, word, word === terms[index])))) return null;
      const exactTitleHits = terms.filter((term) => hasWords(titleWords, term)).length;
      const titleHits = groups.filter((group, index) => group.some((word) => hasWords(titleWords, word, word === terms[index]))).length;
      const phraseHit = hasWords(titleWords, phrase) ? 1 : 0;
      return { topic: t, exactTitleHits, titleHits, phraseHit };
    })
    .filter((result): result is { topic: HelpTopic; exactTitleHits: number; titleHits: number; phraseHit: number } => result !== null)
    .sort((a, b) => b.exactTitleHits - a.exactTitleHits || b.titleHits - a.titleHits || b.phraseHit - a.phraseHit || HELP_IDS.indexOf(a.topic.id) - HELP_IDS.indexOf(b.topic.id))
    .map((result) => result.topic);
}
