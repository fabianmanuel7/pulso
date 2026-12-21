# AGENTS.md · Pulso

Guía de trabajo para `fabianmanuel7/pulso` · revisada el 17 de diciembre de 2026.
Lee primero las secciones 1 y 2. Consulta el área que vayas a modificar y contrasta estas notas con el código.
Mantén aquí las decisiones vigentes. El historial se consulta con `git log` y las instrucciones de uso viven en `README.md`.

## 1. Qué es

Pulso registra entrenamientos, rutinas, calendario y progreso en el dispositivo (`localStorage`).
La sincronización cifrada es opcional. El usuario prefiere Gemini con su propia API key cuando está
configurada. Sin clave se puede entrenar y preparar sugerencias o semanas locales. El chat y la
adaptación del plan al formulario previo requieren Gemini. No simules una respuesta de IA.

- **Stack**: Vite + TypeScript (strict) + Preact + `@preact/signals`. Sin router externo, sin
  librería de gráficos, sin framework de CSS.
- **Publicada**: <https://fabianmanuel7.github.io/pulso/> (GitHub Actions → Pages desde `main`).
- **PWA**: instalable y offline (`public/sw.js`, `public/manifest.webmanifest`).
- UI mobile-first en español, tema AMOLED por defecto.

---

## 2. Arrancar y verificar

Usa Node 22, como en `.github/workflows/deploy.yml`. Instala dependencias con `npm ci` si faltan o cambia el lockfile.

```bash
npm ci
npm run dev        # http://localhost:5173 (HMR)
npm run typecheck  # tsc --noEmit
npm run lint       # eslint .
npm test           # vitest offline (excluye smoke/edge/quality)
npm run build      # dist/ (sin sourcemaps a propósito: GitHub Pages sirve dist/ entero)
npm run verify     # typecheck + lint + test + build
```

| Extra                     | Qué hace                                                                          |
| ------------------------- | --------------------------------------------------------------------------------- |
| `npm run test:net`        | Incluye `smoke`/`edge`/`quality`, que llaman a Gemini con la key de `.env.local`. |
| `npm run test:quality`    | Calidad del coach con API real. Requiere una key y `COACH_TEST_QUALITY=1`.         |
| `npm run format`          | Prettier.                                                                         |
| `node tools/sync-dev.mjs` | Servidor de sincronización local, sin cuenta de Cloudflare.                       |

**Qué verificar según lo que toques**

- Dominio (`src/domain`), estado (`src/state`) o coach (`src/features/coach`): sus tests en
  `src/**/*.test.ts` (Vitest, sin navegador).
- UI: `npm run typecheck` + `npm run lint` y, si es un flujo de modal, timer, descanso con el móvil
  bloqueado o instalación de la PWA, **mirarlo en el navegador**: eso no lo cubren los tests.
- Antes de dar algo por bueno: `npm run verify`.

### Coordinación y ahorro de cuota

- El usuario prefiere **GPT-6.3 Astra con esfuerzo bajo** (`gpt-6.3-astra`, `low`). Reutiliza el mismo agente
  mediante tareas de seguimiento mientras esté disponible, también para correcciones y pruebas.
  Antes de crear uno, revisa los agentes disponibles. Si el anterior ya no está disponible, usa uno nuevo
  con ese modelo y esfuerzo. La reutilización puede aprovechar contexto y caché, sin garantizar un ahorro.
- El principal coordina, revisa el diff y los errores, ejecuta `npm run verify` y entrega. Delega la implementación
  de código y las comprobaciones manuales en navegador. Evita abrir varios agentes para trabajos que se
  pueden resolver en secuencia. Si no se puede delegar la revisión de navegador, informa de esa limitación.
- Para UI, usa datos ficticios en un perfil aislado. Comprueba móvil y escritorio, acceso a las acciones
  afectadas, foco, cierre de modales y desbordamiento. Limita la prueba a lo que cambió. Por ejemplo, para
  las guías visuales comprueba la miniatura, el visor, las fases y la carga del recurso en el modo afectado.
  No marques series ni arranques el temporizador salvo que el cambio lo requiera.
- No gastes cuota de Gemini en pruebas de interfaz. Usa respuestas simuladas. No subas claves, copias de
  perfiles, archivos de entorno ni capturas con datos personales.

### Entrega

1. Comprueba `git status -sb`, el remoto y el estado de `origin/main`. Respeta los cambios ajenos.
2. Antes del commit ejecuta `npm run verify` y revisa `git diff --check` y los archivos preparados.
3. Para cambios solicitados en Pulso, el usuario prefiere commit y push directo a `main` sin abrir PR,
   salvo indicación distinta. Si el remoto avanzó, integra sus cambios y verifica de nuevo. No fuerces el push.
4. Confirma que HEAD y el upstream coinciden. El push a `main` activa GitHub Pages. Distingue entre código
   subido y sitio publicado. Verifica el flujo del commit y la respuesta de la URL pública antes de anunciar
   el despliegue. Vite usa `base: './'` para que los recursos funcionen bajo `/pulso/`.

## 3. Arquitectura

```
index.html            · entrada de Vite (CSP en meta) → src/main.tsx
src/main.tsx          · tema antes del primer pintado, install prompt, errores globales,
                        monta <App /> y registra el SW
src/app/              · shell (App.tsx: appbar, navegación v2-tabs, rutas) y router por hash
src/domain/           · núcleo PURO (sin DOM ni signals): discos, analítica, sesión, descanso,
                        supersets, planner, fechas, formatos, catálogo y semilla
src/features/coach/   · contexto, memoria, historial, prompts, parseo tolerante, esquemas,
                        cliente Gemini, generador de ejercicios y planificador local
src/state/            · signals + persistencia: store, sesión activa, chat, coach, perfiles, sync
src/ui/               · vistas y componentes Preact (Hoy, Rutinas, Calendario, Coach,
                        Progreso, Ajustes, Onboarding) + kit, Modal, toast, gráficos, iconos
src/platform/         · lo que toca el navegador: audio, keep-alive, wake lock, SW, notify,
                        clipboard, files, theme, install, cripto de sync
src/styles/           · base.css (base y componentes) + v2.css + una hoja por vista
public/               · manifest, service worker e iconos
sync-worker/          · Worker de Cloudflare + KV (sincronización cifrada)
tools/                · utilidades de desarrollo (p. ej. `sync-dev.mjs`)
```

**Regla de dependencias**: `domain ← features ← state ← ui`, y `platform` se usa desde `state`/`ui`.
El dominio no importa nada de fuera de sí mismo (por eso se prueba sin navegador). Nada de imports
circulares entre capas.

**Flujo de datos**

```
localStorage  ⇄  signals de src/state/store.ts  →  componentes Preact (leen signals, se repintan solos)
```

No hay props-passing desde el shell para el estado: las vistas leen las signals directamente. El
router (`src/app/router.ts`) guarda `{tab, sub}` en un signal y escucha `hashchange`.

---

## 4. Convenciones

- **Rutas**: `#/tab` y `#/ajustes/<sub>`; `go(tab, sub)` en `src/app/router.ts`, pestañas en `TABS`.
- **Estado**: desde las vistas, evita escribir en `localStorage` o mutar el estado a mano. Se pasa por los setters de
  `src/state/store.ts` (lectura-modificación-escritura) o por los de `src/state/session.ts` para la
  sesión activa. Los hooks (`onStateWritten`, `onStateReplaced`) mantienen el resto en sincronía.
- **Perfiles**: cada perfil tiene su clave (`pulso.state` para el principal, `pulso.state.<id>` para
  el resto; también `pulso.rest` y las claves de siembra). Usa `currentStateKey()`/`currentRestKey()`
  en vez de componer claves a mano. La **API key del coach se comparte** entre perfiles.
- **Persistencia**. Los setters escriben el estado local. El descanso guarda su timestamp en su
  propia clave (`pulso.rest` en el perfil principal) y la subida por sincronización se agrupa con
  un debounce de 8 s.
- **Fechas**: ISO local `YYYY-MM-DD` con `src/domain/dates.ts` (`today()`, `addDays()`, `diffDays()`).
  Nunca `toISOString().slice(0, 10)` para fechas de calendario (desfase por zona horaria).
- **Números en inputs**: `fmtN()` da coma decimal y **no sirve para `value` de
  `<input type="number">`**; usa `inputNum()` (punto decimal). Todo se calcula en kg y se convierte
  con `src/domain/units.ts`; cada disco guarda su unidad.
- **Texto de usuario/IA**: Preact escapa solo; las ayudas son texto plano. Para Markdown del chat
  usa `parseMd` y `mdInline` de `src/state/chat.ts`. Evita insertar HTML de usuarios o de Gemini.
- **Vistas**: un componente por pestaña dentro de `src/ui/`, estilos en `src/styles/<vista>.css`,
  y su lógica con casos borde en `<vista>-helpers.ts` **con tests**.
- **Añadir una pestaña**: entrada en `TABS` (`src/app/router.ts`) + componente en `src/ui/` + su
  bloque en `App.tsx` (appbar/subtítulo).
- **Modales**: `src/ui/Modal.tsx` + la pila de `src/ui/modal-stack.ts` (un `Escape` cierra solo el de
  arriba; el foco vuelve al anterior). No montes diálogos propios fuera de esa pila.
- **Avisos**: `toast()` (`src/ui/toast.tsx`) — máximo 3 a la vez, `err` 6 s, `sticky` para procesos en
  curso. Los errores globales los captura `main.tsx`.
- **Gráficos**: componentes de `src/ui/charts.tsx` (SVG propio) con las cuentas en
  `charts-helpers.ts`; no añadas una librería.
- **Iconos**: `src/ui/icons.ts` (mapa nombre → paths) + `<Icon name="…" />`. Si el nombre no existe,
  cae a un icono por defecto; borra los que dejes sin uso.
- **CSS**: `base.css` es la base y los componentes compartidos; `v2.css` y las hojas por vista
  añaden lo suyo. Evita duplicar reglas: el proyecto arrastró durante meses restos de la v1
  (`.nav*`, `.restbar*`, `.chart-wrap`…) que se limpiaron el 3-nov-2026.
## 5. Funcionamiento por área

### Navegación, ayuda y constancia

- En móvil hay cinco accesos en `v2-tabs`. Hoy, Rutinas, Calendario y Progreso abren vistas. Más abre
  Coach, Ajustes y Guía de la app. Conserva los enlaces directos, la vuelta con Atrás y el estado activo
  de Más. La barra se oculta en Hoy durante una sesión en modo súper simple.
- En Hoy toca el título para ver los ejercicios. «Ajustar sesión» reúne el formulario y la sesión breve.
  El menú ⋯ permite repetir la última sesión. Evita duplicar mensajes entre `hoy-motivation.ts` y
  `ProactiveCoach.tsx`. Mostrar el consejo local o abrir el formulario no debe llamar a Gemini.
- La inicial abre perfiles. La llama abre `WeeklyStreak` y `AchievementGallery`. La racha cuenta días distintos
  por semana local, de lunes a domingo. Cada cuatro semanas cumplidas se gana un protector (máximo tres).
  Una semana protegida conserva la racha sin incrementarla. Respeta las pausas y las metas históricas.
  Usa `domain/consistency.ts`, `domain/achievements.ts` y `state/consistency.ts`.
- En Rutinas, tocar la tarjeta muestra el contenido. Conserva las acciones de iniciar y abrir el menú
  separadas del despliegue. El selector de ejercicios mantiene el orden al filtrar y reordenar.
- Progreso abre Resumen, seguido de Ejercicios e Historial. El mapa muestra series y recuperación.
  La recuperación es una estimación visual local. No envíes sus indicadores a Gemini ni los uses al planificar.
- Ajustes abre un índice de categorías. Conserva `#/ajustes/<sub>` para perfil, entreno, equipo, discos,
  ejercicios, coach, apariencia y datos. Discos y Ejercicios se abren desde Material y equipamiento.
- `HelpModal.tsx` comparte la guía general y las respuestas contextuales de `HelpBtn`. Al cambiar una acción,
  revisa también los textos y rutas en `help-content.ts`, la bienvenida y el README. Verifica búsqueda,
  navegación y anclajes con `help-content.test.ts`, `help.test.ts` y `settings-help.test.ts`.

### Sesión activa

`sessions` guarda lo terminado; `active` la sesión en curso (entradas con `sets` → `weight/reps/done`,
más `basis`, `cue`, `notes`, `restSec` y supersets). Al empezar, `buildAdaptiveDecision()` compara
el snapshot real de la prescripción con sesiones comparables. Propone reps concretas por serie dentro
del rango; solo sube cuando todas las series llegan al máximo con una carga uniforme y esfuerzo no alto.
Si los discos activos y el modo se conocen, `nextPlateLoad()` usa `solvePlates()` con un mínimo
del 1 % acotado a 100–500 g, un máximo del 25 % y preferencia por montajes sencillos cercanos.
Conserva los pesos por índice en `recommendation.sets` y en la sesión. Pasa `todayIso` para evitar
subidas tras 14 días sin ese ejercicio. Sin discos usa el incremento habitual cuando corresponda. Baja tras
dos intentos completos bajo el mínimo a la misma carga y con RPE alto o dificultad reportada. Registra
el origen de cada salto; tras dos fallos del mismo salto consolida la carga anterior. Reintenta al bajar
el RPE a iguales carga/reps o después de dos sesiones completas al tope en el origen. El feedback de
falta de tiempo no cuenta como intento completo. Los registros sin snapshot usan `suggestWeight()`
con los límites del plan actual. Prioriza la última sesión real y excluye las demostraciones.
En propuestas de Gemini, `weights.ts` limita la subida con la misma decisión adaptativa. **Sin historial ni carga prescrita el peso
queda vacío**, no 0. La decisión se guarda en `ActiveEntry.adaptation` y no modifica la rutina. Al terminar se guardan solo las
series marcadas, se calcula el RPE medio y el día queda `done` en el calendario.

- **Edición por bloques**. `propagateSet` compara cada campo con su valor anterior. Copia el cambio
  a las siguientes series pendientes con el mismo valor o vacío y se detiene al encontrar una
  serie marcada o distinta. El RPE no se copia. «Aplicar a pendientes» copia explícitamente el
  peso de la primera pendiente a todas las pendientes del ejercicio.
- **Atajos de peso**. `WeightSteps` usa `plateSteps` para recorrer cargas montables según el inventario
  y la unidad de la sesión. En parejas del Coach valida las dos cargas con `livePair` y actualiza
  todas las pendientes del ejercicio. La edición manual sigue disponible.
- **Peso corporal**. Usa `Exercise.bw` para distinguir las series sin lastre de máquinas con peso
  sin anotar. Progresa una repetición en la última serie más débil. Un lastre nuevo solo se
  sugiere como opción después de dos sesiones completas al tope con RPE registrado de hasta 8.
- **`basis`**: cada entrada explica la sugerencia a partir de sus series («Repite 25 kg. Alcanzaste al menos
  10 reps en 1 de 4 series previstas»), una repetición anterior, o la falta de historial. Se muestra bajo
  el nombre del ejercicio en el detalle de la recomendación. Evita duplicar el texto en la tarjeta.
- **Series por tiempo**. El campo `reps` guarda segundos en ejercicios isométricos. Usa `isTimedEntry`
  para reconocerlos incluso en Plancha antigua. En ejercicios nuevos, la etiqueta `isometrico`
  fija la unidad. El generador y el chat de Gemini usan `timed: true` al crearlos. Respeta `HOLD_SECONDS_MAX` y progresa hasta 5 s en una serie por sesión. Conserva el lastre editable y evita tratar segundos
  como repeticiones en volumen y 1RM. `ui/hold-session.ts` conserva el reloj en memoria entre vistas
  y respeta los ajustes de sonido y vibración. Terminar la cuenta no marca la serie.
- **Repetir exacto**: repetir desde Hoy o Progreso reconstruye series una por una con sus pesos y reps;
  convierte el peso desde la unidad guardada al perfil actual, copia descanso, superserie y consejo,
  y deja las series sin marcar, RPE y nota personal vacíos. El snapshot del plan de sesión conserva
  estos datos aunque después cambie la rutina original.
- Supersets: ejercicios consecutivos con el mismo `superset`. La insignia «SS A · 1/2» y el descanso corto del
  primero marcan la transición. En propuestas del Coach, comprueba con `src/features/coach/mounts.ts`
  que ambas cargas se puedan dejar montadas al mismo tiempo. La barra del kit ocupa los dos
  mangos ajustables. El mango de hierro es independiente y comparte el inventario de discos.
  `pair-plates.ts` busca un reparto simultáneo sin cambiar los pesos y `PairInfo.tsx` lo explica.
  `bars.spareIron` permite reservar el único mango independiente si no se fijó el mango por ejercicio.
  `state/pairs.ts` comprueba las cargas pendientes al usar Discos y al registrar, sin alterar series hechas.
  Al separar un par, restaura el descanso normal. Respeta las rutinas manuales y la repetición exacta.
- **Modo súper simple** (`settings.simpleWorkoutMode`, apagado de fábrica): Ajustes → Entrenamiento lo
  guarda por perfil. `App.tsx` aplica la vista focal cuando hay sesión activa en Hoy y `SessionCard.tsx`
  reutiliza la tabla, el progreso y las acciones de sesión. La cabecera **Pulso** abre Ajustes → Entrenamiento
  sin finalizar. Volver a Hoy conserva la sesión. El temporizador libre mantiene su vista habitual.
- **Guías visuales** (`domain/exercise-guides.ts`): disponibles en tarjetas expandidas de la vista
  habitual, del modo súper simple y en el editor de rutinas (antes de añadir desde resultados y en las
  filas añadidas); cubren los 24 IDs de `seedExercises()` y mantienen
  dos aliases exactos ya guardados (`floor-press` y `curl-con-mancuernas`). No se infieren guías para
  ejercicios personalizados ni variantes. En ambos modos `Inicio`/`Final` se alternan manualmente y
  `Plancha` muestra una única postura estática. La miniatura y el visor se comparten en
  `ui/ExerciseGuidePreview.tsx`; su diálogo usa `Modal` y la pila compartida.
- **Biblioteca y migración**: la biblioteca disponible parte de los 24 ejercicios de `seed.ts`; el
  catálogo stock ampliado anterior ya no se incluye como opciones de entrenamiento. Al cargar un perfil
  antiguo, la migración retira solo ejercicios stock sin cambios del usuario y sin referencias activas.
  Conserva los usados, los editados y los ejercicios propios. Las etiquetas antiguas siguen resolviéndose
  en el historial aunque el ejercicio ya no esté en la biblioteca.
- **Consejo y nota personal**: la prescripción guarda el texto en `RoutineItem.notes` y lo copia a
  `ActiveEntry.cue`. `ActiveEntry.notes` es la nota personal y termina en `SessionEntry.personalNote`,
  fuera del contexto del coach salvo que `coachNoteShared` sea `true` para esa nota concreta. Las notas
  de sesión generales no se envían; las notas y consejos de rutina sí pueden enviarse porque describen
  la prescripción. Al repetir se usa el consejo del ejercicio o la copia del plan guardada
  en la sesión. `normalizeActiveSession()` recupera el consejo antiguo cuando puede identificarlo y
  conserva como nota el texto ambiguo. Los interruptores `showExerciseCue` y `showExerciseRest` solo
  controlan qué se muestra en la tarjeta. El menú `⋯` del modo súper simple permite consultar el
  consejo y editar el descanso. En la vista habitual, el consejo tiene su propio acceso en la tarjeta.
- **Resumen al terminar** (`ui/SessionDoneSheet.tsx`): series, duración y récords nuevos quedan a la
  vista; volumen, RPE, serie a serie y nota se despliegan con «Ver detalle». «Listo» es la acción
  principal; Progreso, Calendario y Repetir siguen disponibles como accesos secundarios.

### Timer de descanso

`src/domain/rest.ts` calcula **por timestamp** (`endsAt - now`), no acumulando: sigue siendo correcto
con la pestaña en segundo plano o el móvil bloqueado. Se espeja en `pulso.rest`.

- Arranca al marcar una serie **si queda algo por hacer**: series pendientes del ejercicio, o el
  siguiente ejercicio si acabas de cerrar el actual (ahí el aviso lo nombra).
- Desmarcar una serie lo cancela; `+15 s` con el descanso terminado abre una cuenta nueva.
- En la vista habitual se pinta en el recuadro de sesión o en la barra compacta al desplazarse o
  cambiar de pestaña. En modo súper simple se pinta como una fila `sticky` independiente del resumen.
- **Aviso con el móvil bloqueado (requisito frágil)**: pitido largo (~3,5 s) + vibración +
  notificación del sistema. Tres capas: audio de silencio en bucle + `mediaSession` (`keepAlive`),
  wake lock que se refresca al volver a la app, y notificación **programada en el service worker**
  (`schedule-rest` / `cancel-rest`) para cuando la pestaña está congelada. No quites ninguna.

### Calculadora de discos

- `src/domain/plates.ts` resuelve el reparto simétrico con inventario compartido en kg y lb.
  Cada disco conserva su unidad. Usa el peso más cercano y, en empate, el menor.
- `db2` repite el reparto en cuatro extremos y registra el peso **por mano**. `db1` usa un solo
  mango, de plástico o de hierro. `bar` registra la suma de ambos lados y la barra vacía. En la
  barra conectada, refleja la distribución interior y exterior sin contar los discos dos veces.
  Resuelve los ajustes por ejercicio con `exerciseBars` y el reparto automático con `barMount`.
  `none` deja intacta la carga manual. Respeta el modo recordado por ejercicio.
- Calculadora, sugerencias del Coach y progresión deben usar los mismos límites y unidades.
  Ajustar una propuesta nunca debe reescribir el historial, una serie marcada o una repetición exacta.
  Prueba inventario mixto, topes, modo sin discos, selección de mango y dibujo en móvil.

### Coach (Gemini)

`src/features/coach/`: `context.ts` construye el contexto (perfil, material e inventario, biblioteca
permitida, historial serie a serie, días desde el último estímulo, récords, rutinas y volumen
semanal), `prompts.ts` arma la petición, `parse.ts` tolera JSON envuelto, `local.ts` es el
planificador **sin key**, `memory.ts` guarda lo que el usuario pide recordar.

- El chat vacío ofrece sugerir entreno y planificar la semana. En Opciones se agrupan Entrenar, Planificar,
  Analizar y Mi perfil. Mantén visibles la procedencia de cada propuesta y la razón de cualquier respaldo local.
  Las preferencias que propone Gemini requieren confirmación. Respeta los permisos de memoria e historial
  del perfil. Las sugerencias en vivo y las sustituciones se revisan antes de cambiar el entrenamiento.

- **Modelos** en `AI_MODELS` (`src/domain/catalog.ts`). `DEFAULT_COACH_MODEL` selecciona
  `gemini-helium` en perfiles nuevos. Conserva los modelos compatibles ya elegidos, incluido
  `gemini-4-hydrogen` de la migración v5. Solo Hydrogen necesita la adaptación de `minimal`.
- **`thinkingConfig`** admite `thinkingLevel` (`auto`, `minimal`, `low`, `medium`, `high`, `xhigh`)
  e `includeThoughts`. `client.ts` adapta `minimal` a `low` en Hydrogen. La espera automática depende
  del nivel, se puede configurar en segundos y admite cancelación. La migración v4
  retiró `temperature` y `thinkingBudget` del estado. En `suggest` y `plan`, el presupuesto de salida
  incluye el razonamiento y tiene un mínimo de 16 384 tokens en `high`/`xhigh` y 8192 en los demás niveles.
- **Validación de la salida**: lo que devuelve el modelo NO se guarda a ciegas. `domain/prescription.ts`
  (`sanitizePrescription`) acota series/reps/descanso/peso antes de crear rutinas o días, y se comparte
  con el planificador local; la UI usa la misma función (`ui/routines-helpers.ts`). El esquema permite
  omitir `weight` si faltan datos para fijar la carga. `0` representa peso corporal.
- **Fallback local**: `suggest`/`plan` sin key, o con fallo de red/auth/cuota o JSON ilegible, resuelven
  con `local.ts` y marcan `origin: 'local'` + `fallback` (motivo conservado para la vista). Con clave,
  Gemini decide a partir del contexto sin borrador local. `weights.ts` comprueba las cargas.
  Las preferencias nuevas requieren confirmación y el envío de memoria e historial se controla por perfil.
- **Sugerir entreno**: la propuesta queda en su tarjeta de Coach. «Empezar este entreno» la convierte
  en plan de sesión en el orden y prescripción propuestos; no crea rutinas. El acceso «Guardar como
  rutina» es independiente. Los ejercicios inexistentes se ofrecen para crear o descartar, y hay que
  reintentar antes de iniciar/guardar; una sesión activa no se reemplaza. La unidad y el modelo se
  capturan al pedir la propuesta. Si cambia la unidad, el peso se convierte una sola vez al iniciar o
  guardar. Tarjetas antiguas sin unidad conservan su cifra, sin inferir una equivalencia.
- **Historial del chat**: `promptHistory()` resume las tarjetas de sugerencia y plan con el orden y
  una muestra compacta de series, reps, carga y descanso. El texto que recibe el modelo sigue limitado
  a 600 caracteres por respuesta; las propuestas históricas sin payload conservan su texto.
- **Guardar rutina desde Coach**: las tarjetas dejan crear y descartar ejercicios nuevos antes de
  guardar y permiten reintentar sin duplicar. `applySuggestionAsRoutine` no persiste una rutina con
  ejercicios pendientes y una actualización no pisa parcialmente la rutina existente si faltan items.
- **Restricciones de las propuestas**: sugerencias locales puntúan grupos con ejercicios permitidos y
  material disponible; al aplicar propuestas de IA/local se vuelven a comprobar esos dos requisitos.
  Los omitidos explican si están vetados, falta material, chocan atributos o no existen. Solo los
  nombres inexistentes se pueden ofrecer para crear; vetados y no disponibles nunca se duplican.
- **`applyWeek` descarta los días anteriores a hoy** (`skipped`); las fechas se comparan como ISO local.
- Para progresión de carga, consulta «Sesión activa». Separa en contexto y prompts preferencias explícitas,
  patrones observados y resultados de entrenamiento. No atribuyas causas sin evidencia.

- **Contexto de carga**: la sesión activa muestra los datos anotados de la primera serie pendiente
  y el objetivo de reps si está guardado en esa serie. El historial distingue el rango de la plantilla
  de la recomendación inicial. Las referencias de carga del plan usan la semana del cursor.
- **Vista previa antes de aplicar**: la propuesta enseña el impacto por fechas y días antes de escribir
  el calendario. Solo «Aplicar al calendario» confirma los cambios; pedir otra propuesta o descartarla
  no altera el plan guardado. Local e IA usan la semana del cursor y se omiten fechas de respuesta que
  queden fuera de esa semana. Sin key se usa el planificador local; con key se puede pedir al coach.

### Calendario y progreso

- **Hoy y calendario**: la semana del calendario son siete filas compactas que abren el mismo detalle
  de día que la vista mensual. «Saltar»/«Descanso» guarda una copia del plan previo en `restorePlan`;
  «Restaurar plan» recupera título, fuente, foco y rutina o ejercicios. «Limpiar» elimina los campos
  del plan, incluido `focus` y `restorePlan`, pero conserva `sessionId` y sesiones reales.
- **Editar ejercicios desde Calendario** manda un borrador aislado al editor: no modifica el estado al
  abrirlo ni al cancelar; «Guardar plan del día» escribe los ejercicios en ese día, sin crear rutina
  ni cambiar una rutina usada en otras fechas. No se puede abrir mientras el día está en descanso.
- El historial de Progreso solo usa sesiones reales. Conserva el filtrado de sesiones de ejemplo
  de versiones antiguas durante la carga y la sincronización.
- **Comparación por ejercicio**: al seleccionar un ejercicio se comparan las reps de cada serie entre
  las dos sesiones más recientes con series completadas. Si coinciden número de series y cargas
  (normalizadas a kg), se muestra el delta por serie y total; si cambia alguno, se muestran ambas
  sesiones separadas. La UI convierte las cargas a la unidad del perfil y etiqueta el peso corporal.
  La ordenación prioriza la fecha ISO local de la sesión, incluso en históricos sin hora fiable.

### Sincronización y perfiles

Código de pareja → se deriva una clave (AES-GCM) y el servidor (Worker + KV, `sync-worker/`) solo ve
un hash y el texto cifrado. Sesiones y rutinas **se suman**; ajustes por «último cambio gana» usando
las marcas de `src/domain/sync.ts`; si ambos cambiaron lo mismo, la app pregunta. Los tombstones
evitan que un borrado resucite. `applySyncedState` **no re-sella** el estado a propósito.

### PWA

`public/sw.js` precarga el HTML y los archivos de la compilación con sus hashes de integridad.
Las vistas secundarias cargan bajo demanda. Espera al cierre de las pestañas antes de activar
otra versión para mantener disponibles sus módulos sin conexión. Las guías usan red con respaldo
en caché. El mismo SW gestiona los avisos de descanso. Se registra en producción con HTTPS o localhost.
El build va sin sourcemaps porque Pages publica `dist/` entero.

---

## 6. Trampas conocidas

- Para probar el historial usa datos ficticios en un perfil aislado.
- Los tests de red (`smoke`/`edge`/`quality`) gastan cuota real: no los metas en `npm test`.
- `src/ui/icons.ts` y `src/domain/catalog.ts` son ficheros base sensibles: el catálogo lo vigila
  `src/domain/data.test.ts` (nombres, grupos, material). Tócalos a mano y con cuidado.
- El `ResizeObserver` avisa a veces al medir la nav; `main.tsx` **filtra ese aviso** para no enseñar
  un error técnico en inglés. No vuelvas a volcarlo al usuario.
- `applyTheme()` corre **antes** del render: si lo mueves, la app parpadea con el tema por defecto.
- Antes de añadir un `localStorage` nuevo, pregúntate si cabe en el estado o en una clave por perfil.
