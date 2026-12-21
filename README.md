# Pulso · entrenamiento, progreso y coach AI

App de entrenamiento personal hecha con **Vite + TypeScript + Preact**. Todos los datos viven en
tu dispositivo (`localStorage`). Puedes entrenar y planificar la semana sin clave. El chat y la adaptación
de la sesión según cómo te sientes usan **tu propia API key de Gemini**.

**Web**: <https://fabianmanuel7.github.io/pulso/> (publicada por Actions desde `main`).

> Las convenciones, la arquitectura y el flujo de entrega están en [AGENTS.md](AGENTS.md).

En móvil, la barra inferior incluye Hoy, Rutinas, Calendario, Progreso y **Más**. En Más encontrarás
Coach, Ajustes y la Guía de la app. Arriba, toca tu inicial para cambiar de perfil o la llama para ver
tu racha e insignias.

### Encontrar ayuda

Abre **Más → Guía de la app**. Puedes buscar «repetir sesión», elegir un acceso rápido o explorar
los temas por área. **Volver** recupera la lista que estabas consultando. Si ya estás en una pantalla
y tienes dudas sobre una opción, toca el icono ⓘ para leer su explicación directamente.

---

## Cómo abrirla

```bash
npm install          # una vez
npm run dev          # http://localhost:5173 — desarrollo con HMR
npm run build        # build de producción en dist/
npm run preview      # sirve el build
```

Verificación completa: `npm run verify` (typecheck + lint + tests + build).

En el móvil: despliega `dist/` en cualquier hosting estático (funciona desde un subdirectorio) o
sírvelo desde tu ordenador y abre su IP; puedes **añadirlo a la pantalla de inicio** (PWA: abre a
pantalla completa y funciona offline).

> Los tests de red del coach (`smoke`/`edge`/`quality`) leen la key de `.env.local` (gitignored) y
> hacen llamadas a Gemini. `npm run test` los excluye (pasada offline); para ejecutarlos:
> `npm run test:net` (o `npm run test:quality` solo el de calidad).
>
> `quality.test.ts` necesita `COACH_TEST_QUALITY=1` además de la key. En PowerShell, la prueba
> adaptativa puntual (una tarea `chat`, sin rondas de consulta) se ejecuta con:
>
> ```powershell
> $env:COACH_TEST_QUALITY='1'; npm run test:quality -- -t '5 · chat de una consulta'
> ```
>
> La batería completa de calidad usa **6 llamadas lógicas a `generate`**; los reintentos internos
> pueden aumentar el número de peticiones HTTP reales. La prueba local del fixture no requiere
> key ni red: `npm run test:quality -- -t 'fixture adaptativo sintético'`.

---

## Qué incluye

### Perfiles

- **Varios perfiles en el mismo dispositivo** (hasta 6) con un chip en la barra superior: un toque
  abre la hoja, otro cambia. Cada perfil tiene sus ajustes, equipo, sesiones, rutinas, calendario y
  chat; la **API key del coach se comparte** entre todos.
- Cambiar de perfil con una sesión activa la **guarda en ese perfil** (y avisa); al volver, la
  retomas donde estaba, con su descanso.
- **Gestión** en _Ajustes → Mi perfil_: crear, usar, renombrar y borrar. El perfil principal usa
  `pulso.state`; los demás, `pulso.state.<id>`, así que los datos existentes no se migran.
- **Backups**: por perfil (formato de siempre) o un archivo con **todos los perfiles**. La key se
  incluye solo si marcas la opción.
- **Sincronización móvil ↔ PC sin cuentas** (_Ajustes → Datos y sincronización_): un **código de pareja** vincula los
  dispositivos y los datos viajan **cifrados con AES-GCM** (el servidor solo ve un hash y un texto
  cifrado). Las sesiones y rutinas se **suman** (nunca se pisan), los ajustes van por «último cambio
  gana» y, si los dos cambiaron lo mismo, la app **pregunta** antes de decidir. La sesión en curso se
  puede **retomar en el otro dispositivo**. La API key del coach nunca sale del navegador.
  El servidor es un Worker de Cloudflare + KV (`sync-worker/`); para probar sin cuenta,
  `node tools/sync-dev.mjs`.

### Constancia y descanso

- La llama muestra las semanas en las que alcanzaste tu meta de días de entrenamiento. La semana
  va de lunes a domingo. Dos sesiones el mismo día cuentan como un día. Un día de descanso
  no corta la racha y la semana en curso puede seguir abierta hasta el domingo.
- Cada cuatro semanas cumplidas ganas un protector, con un máximo de tres. Al cerrar una semana
  en la que faltaron días, Pulso usa uno automáticamente si hay una racha que proteger. La semana
  protegida conserva la racha sin incrementarla.
- Toca la llama para ver tu récord o pausar la racha hasta que decidas reanudarla. Las semanas
  en pausa no consumen protectores. No hace falta indicar el motivo de la pausa.
- La meta anterior se conserva para las semanas cerradas. Si ya cumpliste la de esta semana,
  los cambios empiezan el lunes siguiente. Para los registros anteriores al primer cambio de
  meta, Pulso usa la frecuencia que tenías configurada.
- Al tocar la **llama** puedes consultar siete insignias, sus requisitos y cuánto te falta para cada una.
  Las rachas y los logros se recalculan con los entrenamientos guardados del perfil. Corregir o
  eliminar registros puede modificar los resultados.

### Hoy / Entrenar

- En **Entrenar libre**, busca por ejercicio o músculo. Toca la miniatura para ver la guía y el nombre para añadirlo. Los números indican el orden elegido. Arrastra una fila en **Tu selección** para moverla o usa las flechas del teclado. Toca la × para quitarla.
- Con un plan, abre **Ajustar sesión**. **Hoy tengo poca energía** ofrece una sesión breve según el tiempo y las ganas que tengas.
  Puedes consultar a Gemini, elegir la alternativa local o descansar. Solo se comparte tu
  elección al pedir la propuesta de Gemini. Comprueba los ejercicios antes de empezar.
- Los mensajes de constancia en **Hoy** usan tus registros y tu meta semanal. No generan
  peticiones automáticas al Coach.

- La bienvenida permite elegir objetivo, días, unidades y material y previsualizar una primera rutina.
  Si Hoy ya tiene un plan propio o un descanso, la propuesta se guarda en Rutinas.
- Tocar el título de la rutina despliega los ejercicios antes de iniciar la sesión. La duración estimada
  usa los segundos previstos en isométricos, 40 segundos por serie en los demás ejercicios y las pausas previstas.
- Pulsa **Empezar entrenamiento** para registrar las series. **Descansar hoy** en el menú conserva
  el plan y permite restaurarlo desde Hoy o Calendario. Toca una fecha de la semana para abrir su detalle.
- **Modo gimnasio** activa el modo súper simple del perfil. En sus opciones puedes volver a la
  sesión completa. En **Sustituir ejercicio** puedes elegir manualmente o indicar el motivo
  y pedir una alternativa a Gemini. Revisa la propuesta antes de confirmar. La carga del
  ejercicio anterior no se traslada al nuevo.
- En **Opciones del entrenamiento** puedes **Repetir última sesión** con los pesos anteriores. También puedes
  repetir desde las últimas sesiones de Hoy o desde el historial de Progreso.
- Si cambias a otra pestaña con una sesión activa, la barra compacta mantiene el tiempo y el progreso;
  **Retomar sesión** vuelve a Hoy sin cerrar ni finalizarla.
- Sesión activa con **marcado de series** (peso × reps × check), añadir/quitar series y ejercicios,
  reordenar y ver el cronómetro de la sesión. Puedes plegar cada ejercicio para ver solo su avance.
- Al pulsar **Finalizar sesión**, el resumen confirma series, duración y récords nuevos. **Ver detalle**
  despliega volumen, RPE, series por ejercicio y nota; **Listo** cierra la hoja y **Ver progreso** abre
  las estadísticas. Calendario y Repetir quedan como accesos secundarios.
- **Modo súper simple** (_Ajustes → Entrenamiento_). Destaca la serie que toca, deja peso, repeticiones y el
  botón de registro a mano y mantiene visible el progreso. **Ver rutina** abre la vista completa sin
  perder lo registrado ni cambiar el ajuste. El modo se guarda por perfil y viene apagado de fábrica.
- **Ajustar el peso**. Las flechas muestran las cargas que puedes montar con tus discos, por mano si
  usas dos mancuernas. En una superserie del Coach tienen en cuenta el otro montaje. También puedes
  escribir el peso a mano.
- **Editar series**. Al cambiar un valor, las series siguientes lo heredan hasta encontrar otra cifra
  o una serie ya hecha. Usa **⋯ → Aplicar a pendientes** para copiar el peso de la primera serie
  pendiente a todas las que faltan de ese ejercicio.
- **Peso corporal**. Si completas las series dentro del rango sin dificultad, Pulso puede añadir una
  repetición en la serie más débil. El Coach muestra la última sesión y el objetivo por serie cuando
  la carga y el número de series coinciden. Gemini también puede crear ejercicios por tiempo.
- **Series por tiempo**. Al crear un ejercicio personalizado, elige **Segundos (isométrico)** para medirlo como Plancha.
  Puedes registrar hasta 3600 segundos y editar el lastre. Pulso puede sugerir hasta 5 segundos más en
  una serie sin aumentar el lastre. El reloj de la serie
  sigue activo al cambiar de pestaña dentro de Pulso. Al terminar avisa según tus ajustes de sonido y
  vibración. Marca la serie para guardarla e iniciar el descanso. Cambiar los segundos o recargar la
  página reinicia la cuenta. En la tabla, la × permite eliminar una serie con confirmación cuando hay varias.
- **Guías visuales**. En la vista habitual y en modo súper simple, expande cualquiera de los **24
  ejercicios** de la biblioteca predeterminada y toca su miniatura para ver las posturas de inicio y
  final, que se alternan manualmente. **Plancha** muestra una sola postura estática. La sesión y el
  descanso siguen mientras miras la guía.
  En el editor de rutinas, puedes abrir la miniatura de un resultado antes de añadirlo y volver a
  consultar la guía desde la fila del ejercicio añadido. No se infieren guías para ejercicios propios
  ni variantes.
  Las imágenes se sirven con la app. Además de las ilustraciones de Pulso, se usan recursos de
  [Open Exercise Illustrations](https://github.com/hitmanrepo/open-exercise-illustrations/tree/2786aefa4b36a08faeca8114e0d1eb0af3ef6732)
  (CC0) y fotos de [Free Exercise DB](https://github.com/yuhonas/free-exercise-db/tree/f00c92c7dcf1216a928a52c3706c7ce8e2f71ed5)
  (Unlicense) para los curls de muñeca a un brazo.
- **Consejo del ejercicio y nota personal**. Abre **Ver consejo** para consultar la indicación de la
  rutina o de la biblioteca. En modo súper simple está en `⋯`, junto a **Nota personal**, donde puedes
  guardar cómo te sentiste. En _Ajustes → Entrenamiento_ puedes dejar visibles el consejo y el descanso
  configurado para cada ejercicio.
- **Temporizador de descanso**. En la vista habitual, **Resumen / Descanso** alterna entre el progreso
  y la cuenta atrás, con `−15 s`, `+15 s` y **Saltar**. En el modo súper simple, el progreso sigue
  visible y el descanso ocupa una fila compacta. Puedes seguir viendo la cuenta
  al desplazarte o cambiar de pestaña. El temporizador calcula el tiempo restante a partir de la hora
  de fin, incluso al volver del segundo plano o desbloquear el móvil.
- **El descanso solo arranca cuando tiene sentido**: no salta al marcar la **última** serie de un
  ejercicio (no hay nada entre medias), pero **sí** al terminarlo si te queda otro por hacer —y entonces
  el aviso nombra el **siguiente ejercicio**, que es cuando de verdad cambias de máquina—. En la última
  serie de la sesión no arranca nada, desmarcar una serie lo cancela, `+15 s` con el descanso ya
  terminado arranca una cuenta nueva y los últimos 3 segundos suenan con ticks suaves (Ajustes →
  Apariencia y notificaciones).
- **Editar una serie se aplica hacia abajo**: cambiar el peso (o las reps) de la serie 2 lo copia a las
  siguientes de ese ejercicio; nunca a las de arriba ni a las ya marcadas (esas ya se hicieron). Así no
  repites el mismo peso cuatro veces.
- **Descanso editable**. Puedes cambiarlo en `⋯` durante la sesión, en el editor de rutinas y al
  crear o editar ejercicios propios. Un valor de `0` desactiva el descanso de ese ejercicio. Si no
  tiene un tiempo asignado, se usa el descanso general.
- **Aviso de fin aunque no estés mirando la app**: al terminar suena el pitido, vibra y lanza una
  **notificación del sistema**; con la app en segundo plano la lanza el _service worker_
  (`public/sw.js`), y con el
  móvil bloqueado la recibes si instalas la app como PWA (Añadir a pantalla de inicio; en iOS es
  requisito, 16.4+). El aviso es un **pitido largo (~3,5 s) + vibración + notificación**: el aviso queda
  **programado en el service worker** desde que empieza el descanso, de modo que salta aunque la app
  quede congelada o cerrada. Como último recurso (iOS o navegadores sin service worker), el audio en
  silencio se activa **solo durante el descanso**, para no atenuar otras apps, y se apaga al terminar.
  Durante la sesión la pantalla se mantiene encendida (Wake Lock) y se recupera al volver a la app.
- **Autollenado progresivo**: la sugerencia considera las series de la última sesión, las reps y series
  prescritas, el RPE apuntado y tu incremento configurado. Solo sube si se completan las series previstas
  con las reps objetivo y un esfuerzo razonable; si no, mantiene la carga. Los pesos se comparan en kg,
  aunque cada sesión conserve su unidad. La explicación aparece bajo el ejercicio. Sin historial, el campo
  queda **vacío**. Si usaste cargas distintas, recuerda el peso de cada serie por separado.
- **RPE por serie opcional** (_Ajustes → Entrenamiento_). Añade una columna en la vista habitual para
  apuntar el esfuerzo de cada serie (1-10). Se guarda con la sesión y aparece en el detalle.
- **Calculadora de discos** en Hoy → Herramientas o desde un ejercicio. En «2 mancuernas»
  introduce el peso **por mano**. El dibujo repite el mismo montaje en los cuatro extremos.
  En «1 mancuerna» se usa un solo mango y en «Barra» se indica la carga total.
  En la barra conectada, **Automático** elige dónde colocar los discos según el ejercicio
  y el espacio disponible. Si no caben fuera, reparte la carga entre el interior y el exterior.
  En press, remo y ejercicios cuyo nombre incluye «agarre», deja el máximo espacio libre
  por dentro. En los demás reparte el número de discos entre ambas zonas.
  Desde un ejercicio puedes fijar el reparto o el mango sin cambiar los demás ejercicios.
- Los discos en **kg y lb** comparten inventario. Cada medida conserva su unidad original.
  Pulso busca la combinación simétrica más cercana al objetivo. En caso de empate elige la
  más ligera. Los botones − y + recorren los montajes disponibles. Al aplicar una carga se
  actualiza la primera serie pendiente. Si ambos ejercicios de una superserie del Coach siguen
  pendientes, se actualizan todas las series pendientes del ejercicio elegido. Las series terminadas
  se conservan. Con un montaje anterior compatible, verás qué quitar o añadir en cada extremo.
- Configura en **Ajustes → Material y equipamiento → Discos** el peso de cada mango vacío y
  la capacidad por extremo. El número de discos es una estimación del espacio disponible.
  Comprueba el grosor, el espacio para los cierres y el límite de carga del fabricante.
- **Repetir cualquier sesión anterior** recupera serie por serie los pesos y repeticiones registrados,
  además del descanso y las indicaciones del ejercicio. Las series nuevas quedan sin marcar, sin RPE ni nota
  personal; la nota original se conserva solo en el historial. También puedes entrenar libre o iniciar el plan del día.
- En **Tu semana** puedes consultar tu meta y abrir el detalle de cada día.

### Rutinas

- Busca por nombre, enfoque o ejercicio y activa **Con mi equipo** para ver solo rutinas compatibles.

- Toca una tarjeta para consultar los ejercicios, el orden, las superseries, las cargas y los descansos.
  **Empezar** inicia la sesión. En el menú ⋯ puedes editar, agendar, duplicar o eliminar la rutina.
- Las rutinas guardadas aparecen primero; **Nueva rutina** abre opciones para empezar desde cero,
  usar una plantilla local o pedir una propuesta al coach.
- Editor con series, rango de repeticiones y descanso por ejercicio. Si cambias de pestaña, al volver
  encuentras el borrador en memoria. Guarda la rutina antes de recargar o cerrar Pulso.
- Al editar desde Calendario, el editor trabaja sobre un borrador de ese día. **Guardar plan del día** escribe
  los cambios solo en esa fecha; cancelar descarta el borrador y no crea una rutina ni modifica una compartida.
- **7 plantillas** (Full body A/B, empuje, tirón, pierna, torso completo y pierna + core) que se
  materializan usando solo ejercicios permitidos y disponibles con tu equipamiento.
- Generador automático (rotando ejercicios que ya hiciste recientemente) y generador con IA.

### Plan (calendario)

- Vista semanal en siete filas compactas; al seleccionar un día se abre el mismo detalle que en la vista mensual.
  Incluye estados (planificado / hecho / descanso / saltado) y navegación entre semanas. Toca una sesión
  registrada para abrir su detalle sin salir de Calendario.
- Asignar cualquier rutina a un día, o guardar un plan de ejercicios concreto para ese día.
- **Descanso** conserva el plan previo para restaurarlo. **Limpiar** elimina rutina, ejercicios del plan, tipo,
  título, estado, foco y copia de restauración, pero mantiene las sesiones registradas. **Editar ejercicios del día**
  crea un borrador propio de esa fecha: cancelar no guarda ni crea rutinas y Guardar solo cambia ese día.
- **Auto-planificación semanal**: heurística local o plan con IA, con al menos 48 h entre grupos
  musculares, días de descanso activo y pesos sugeridos desde tu historial.
- Antes de guardar, una vista previa muestra qué fechas y días del calendario cambiarían. Puedes
  aplicar la propuesta, pedir otra o descartarla; el calendario no se modifica hasta **Aplicar al
  calendario**. Sin clave se usa el planificador local; con clave puedes pedir al coach.
- Vista mensual con heatmap de adherencia y resumen semanal (volumen por grupo, planificadas vs hechas).

### Coach AI (Gemini)

Con una clave configurada, Gemini diseña la sesión y la semana a partir del contexto. Pulso valida
los ejercicios y las cargas antes de aplicar el resultado. Ajusta las cargas propuestas al montaje disponible más cercano,
respetando los límites de progresión del historial. Omite pesos sin referencia suficiente y saltos excesivos. Los objetivos por
serie de una sesión confirmada se conservan para compararlos con lo que se hizo.

- Las propuestas de entrenamiento muestran las series y la carga de cada ejercicio. Con dos
  mancuernas se indica el peso por mano y con barra se indica el peso total. Puedes abrir la guía
  de los ejercicios que tienen miniatura y leer la explicación antes de empezar o guardar la rutina.
- **Superseries** en Ajustes → Entrenamiento permite al Coach agrupar dos ejercicios
  que puedas dejar preparados de antemano. Por ejemplo, puedes alternar remo con barra
  y plancha. Si la barra usa los dos mangos del kit, no quedan libres para un curl con
  dos mancuernas. Una mancuerna de hierro independiente sí puede acompañar a la barra
  si quedan suficientes discos de cada medida. Para que Pulso pueda elegir ese mango, activa
  **Mango de hierro extra para superseries** en Ajustes → Material y equipamiento → Discos → Montajes.
  También puedes fijar el mango de un ejercicio desde su calculadora.
  Pulso busca un reparto conjunto y alterna las tarjetas al marcar cada serie. Si cambias el peso,
  revisa el montaje. Cuando no encaja, puedes corregir la carga o separar los ejercicios y
  recuperar el descanso normal. Los pares manuales y las repeticiones exactas se respetan.
- **Progresión**. La última sesión real tiene prioridad sobre marcas antiguas. Al completar todas las
  series al tope del rango con la misma carga y sin esfuerzo alto, Pulso busca el siguiente peso
  que puedas montar. Con discos, el aumento mínimo es el 1 % de la carga, acotado entre 100 y 500 g.
  Entre opciones cercanas favorece la de menos discos y evita saltos de más del 25 %. Antes de subir
  el peso puede sugerir una repetición más en la serie más corta. Tras 14 días sin ese ejercicio,
  recomienda retomar sin aumentar la exigencia. Puedes ajustar la carga en la sesión.
- **En Hoy**, Pulso busca señales en los registros del perfil. Por ejemplo, tres sesiones
  comparables sin cambios, dos bajadas seguidas de rendimiento o una pausa de dos semanas.
  Puedes ocultar el aviso durante el día o pedirle a Gemini que valore qué hacer. Los datos
  describen el entrenamiento registrado y por sí solos no permiten diagnosticar fatiga.
- Antes de empezar puedes indicar cómo te sientes y cuánto tiempo tienes, revisar la propuesta,
  editarla o pedir otra. Pulso puede reutilizar propuestas idénticas durante 15 minutos en memoria.
- **Entre series**, una caída de repeticiones o un esfuerzo alto pueden activar una consulta
  opcional sobre la siguiente serie. Puedes mantener lo previsto, ajustar la propuesta o aceptarla.
  El cambio se limita a la serie pendiente y, si procede, al descanso en curso. Se conservan
  las series completadas y la rutina original.
- Abrir Hoy o registrar una serie no envía estos datos a Gemini. Para pedir consejo en estos dos
  casos necesitas una clave configurada y permiso para compartir el historial deportivo.
- Al terminar puedes pedir un análisis. En el Coach también puedes revisar la semana o el mes.
  Estas consultas se hacen a petición del usuario.
- Los recuerdos propuestos por Gemini requieren confirmación para incorporarse a la memoria del perfil.
- En **Coach → Opciones → Mi perfil** puedes revisar patrones de los últimos 90 días. Pulso recalcula las
  observaciones con los registros disponibles y muestra en qué datos se basan y con qué confianza.
  El intervalo entre dos series incluye la ejecución de la segunda. Los patrones se comparten
  con Gemini solo cuando permites compartir el historial deportivo.
- Desde el chat puedes pedir cambios como «Mueve mi entrenamiento del jueves al viernes»,
  «Cambia el press con barra por press con mancuernas en mi rutina de empuje» o «Prioriza
  hombros durante seis semanas». Revisa los cambios propuestos antes de confirmarlos.

- Al abrir un chat vacío puedes elegir **Sugerir entreno** o **Plan semanal**. En **Opciones**
  encontrarás **Entrenar**, **Planificar** y **Analizar**. En **Mi perfil** puedes revisar la memoria
  y los patrones de entrenamiento o configurar Gemini.
- Chat con contexto real: perfil, objetivo, equipamiento, inventario de discos, ejercicios permitidos y
  prohibidos, historial reciente, días desde el último estímulo por grupo, récords y plan de la semana.
- Acciones rápidas: sugerir un entreno, plan de la semana, análisis de progreso, revisión de volumen,
  plan para romper un récord.
- **Sugerir entreno** deja la propuesta como tarjeta en el chat. **Empezar este entreno** inicia esa
  prescripción desde los ejercicios disponibles, sin guardar una rutina; **Guardar como rutina** es
  independiente. Si hay ejercicios nuevos, primero puedes crearlos o descartarlos y luego reintentar.
  Una sesión activa nunca se reemplaza. El historial del chat conserva un resumen corto del orden,
  las series, repeticiones, peso y descanso de las tarjetas, para que el siguiente turno pueda
  modificarlas sin reenviar todo el JSON.
- Propone el **descanso por ejercicio** (compuestos 180-240 s, auxiliares 90-120 s, aislamientos
  60-75 s), que puedes ajustar a mano durante la sesión, en la rutina o en tus ejercicios.
- En Ajustes → Coach e inteligencia artificial quedan a la vista la **API key**, su estado y la prueba de conexión. En
  **Avanzado** se configuran el modelo (`gemini-helium` por defecto en perfiles nuevos, `gemini-4-hydrogen`,
  `gemini-3.8-flash` o `gemini-3.5-flash-lite`), el **thinking level** (`auto|minimal|low|medium|high|xhigh`),
  el resumen de razonamiento (`includeThoughts`), el máximo de tokens, la espera y el system prompt.
  No hay `temperature` ni `thinkingBudget`: Gemini 3 las ignora o no las usa. Hydrogen convierte
  `minimal` en `low` porque rechaza ese nivel.
- **Espera máxima de respuesta**. Se calcula según el nivel de pensamiento o se puede fijar en
  segundos. Mientras espera, la app muestra cuánto tiempo ha pasado y permite cancelar.
- Botón de prueba de conexión con diagnóstico de errores.
- **Todo funciona sin IA**: el planificador local cubre sugerencias y plan semanal sin key. Las propuestas locales
  se identifican como generadas en el dispositivo y pueden aplicarse sin conectar el coach.
- La progresión local usa el snapshot de la prescripción y sesiones comparables para decidir carga y reps
  por serie. Si conoce el modo y hay discos activos, calcula saltos montables; si no, conserva el incremento
  habitual. Tras dos fallos completos del mismo salto consolida la carga de origen y reintenta con RPE menor
  a iguales reps/carga o después de dos sesiones completas al tope en el origen. El feedback de falta de
  tiempo no cuenta como fallo.

### Progreso (estadísticas)

- En **Resumen**, toca una zona del mapa muscular o el total de series para consultar ejercicios
  y series completadas. Cada serie cuenta para el grupo principal del ejercicio.
- En **Mapa muscular → Recuperación**, el color resume el tiempo desde el último entrenamiento
  directo, las series y el esfuerzo registrado. Toca un grupo para ver los datos. Es una estimación
  visual que se calcula en el dispositivo. Los colores y estados de recuperación no se envían
  a Gemini ni intervienen en la planificación.
- El resumen final compara volumen con una sesión anterior de la misma rutina o con los mismos
  ejercicios. La meta semanal cuenta días distintos de entrenamiento.
- KPIs: volumen total y semanal (con % vs semana previa), sesiones, series, tiempo, racha actual y mejor racha.
- **Ejercicios** abre la comparación de las dos últimas sesiones, con fechas, repeticiones por
  serie y la curva de 1RM estimado. Las diferencias se calculan por posición y carga. Si solo coinciden
  algunas series, verás una comparación parcial sin sumar totales de sesiones distintas.
  En ejercicios por tiempo o con peso corporal, la evolución compara la misma carga adicional.
  En Plancha se muestran los segundos. El lastre
  queda registrado y los segundos se excluyen del cálculo del volumen y del 1RM.
- **Resumen** reúne sesiones, series y volumen de la semana.
  **Ver estadísticas y récords** muestra las marcas recientes, la tabla completa y los gráficos con sus filtros.
- **Historial** busca por nombre, ejercicio, músculo o fecha en todas tus sesiones. Al buscar un ejercicio se ven las series coincidentes en cada resultado. Toca una fila para ver el detalle, repetir o eliminar con confirmación.
- Gráficos SVG propios (sin librerías): volumen por semana, sesiones, series, minutos, donut de reparto
  por grupo muscular, barras por grupo, frecuencia por día de la semana, heatmap de consistencia.
- Progresión por ejercicio: 1RM estimado en el tiempo, récord, volumen acumulado, comparativa vs primera sesión.
- Tabla de récords personales con sparkline por ejercicio.
- Historial completo de sesiones con detalle (PRs detectados, series, duración, notas), repetir o borrar.
- Rangos: 4 / 8 / 12 semanas / 6 meses / todo.

### PWA (instalable y sin conexión)

- **Se instala como app** (Añadir a pantalla de inicio / icono de instalar del navegador) y abre a pantalla
  completa, sin barra del navegador. Desde _Ajustes → Datos y sincronización → Instalar como aplicación_ hay un botón que usa el
  diálogo nativo si está disponible y, si no (p. ej. Safari en iOS), explica los pasos.
- **Funciona sin conexión** después de una primera visita en línea: el build incluye en el _service worker_
  (`public/sw.js`) la lista y los hashes del HTML, CSS, JS e iconos. Si falta algún archivo de una
  actualización, conserva la versión anterior hasta que la nueva se descargue y verifique.
  Cierra las pestañas de Pulso y vuelve a abrir la app para usar la nueva versión. Las pantallas
  secundarias se cargan al abrirlas y quedan disponibles sin conexión una vez instalada la caché.
  Las imágenes de las guías se guardan al abrirlas, no en la primera visita; la IA y la sincronización requieren red.
- Las notificaciones de fin de descanso siguen funcionando con la app en segundo plano o el móvil bloqueado
  (requiere servirla por `http/https` y, en iOS, tenerla instalada).

### Ajustes

- Toca tu nombre para abrir **Mi perfil** y gestionar tus perfiles. Aquí puedes cambiar
  tu nombre, nivel, objetivo, días por semana y unidades (kg o lb).
- **Apariencia y notificaciones** permite elegir el tema **AMOLED (negro puro #000)**, oscuro o claro
  y uno de diez colores de acento. También puedes ajustar el sonido, el volumen, la vibración y los avisos
  o mantener la pantalla encendida durante la sesión. Aquí puedes probar el aviso con el móvil bloqueado.
- **Entrenamiento** reúne objetivo, nivel, meta semanal, descanso automático, incremento de progresión, RPE, visibilidad del consejo y del
  descanso por ejercicio, y modo súper simple.
- **Material y equipamiento** muestra tu selección. Abre una categoría o usa la búsqueda
  para cambiar el equipo disponible. **Conjuntos rápidos** reemplaza la selección completa.
  Desde aquí también accedes a **Discos** y **Ejercicios**.
- En **Discos**, ajusta la cantidad de cada medida con − y +. Cuenta discos individuales.
  Toca una medida para editar el peso y la unidad o desactivarla sin borrarla. El máximo en barra
  indica el peso total y el de dos mancuernas indica el peso por mano. Los dos cálculos
  usan el mismo inventario y respetan la capacidad por extremo que definas en **Montajes**.
- **Ejercicios**: biblioteca por defecto de **24 ejercicios** con buscador y cuatro segmentos
  (★ Favoritos, Catálogo, Propios, Ocultos), además de acordeones por grupo muscular. Permite
  **permitir/prohibir** y marcar como favorito u oculto, individualmente o en bloque, y crear/editar/borrar
  ejercicios propios. El catálogo stock ampliado de versiones anteriores ya no aparece como opciones.
  Al actualizar un perfil antiguo se retiran solo los ejercicios stock que sigan intactos y no estén
  referenciados; se conservan los usados, los editados por el usuario y los propios. El historial sigue
  mostrando el nombre de los ejercicios retirados.
- **Coach e inteligencia artificial** permite configurar Gemini, memoria y permisos.
- **Datos y sincronización** permite vincular dispositivos, exportar o importar una copia JSON,
  ver el espacio usado y borrar los datos.

---

## Privacidad y datos

- Los datos se guardan en `localStorage`. Si vinculas otro dispositivo, Pulso sincroniza una copia
  cifrada mediante el Worker. La API key se excluye de la sincronización.
- Cuando usas el coach en línea, Pulso envía el contexto descrito abajo a Gemini con tu API key.
  Las notas personales de sesión quedan fuera salvo que marques **Compartir con el Coach** para esa nota.
  Se envían las notas de rutina y las indicaciones de prescripción porque forman parte del plan de
  entrenamiento; las notas generales de la sesión no se envían.
- Exporta una copia desde _Ajustes → Datos y sincronización_ de vez en cuando: borrar los datos del navegador borra la app.

## Modelos y thinking

- Endpoint: `POST https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent`
  (la key va en la cabecera `x-goog-api-key`, nunca en la URL).
- Los perfiles conservan su modelo compatible. Se admiten `gemini-helium`, `gemini-4-hydrogen`, `gemini-3.8-flash` y `gemini-3.5-flash-lite`
  (respaldo). No hay descubrimiento remoto de modelos ni soporte para los 2.5 (usaban `thinkingBudget`).
- `generationConfig.thinkingConfig.thinkingLevel`: `auto | minimal | low | medium | high | xhigh`.
  Hydrogen no acepta `minimal` (HTTP 400): se envía `low` en su lugar.
- `thinkingConfig.includeThoughts: true` devuelve el resumen de razonamiento (se muestra plegable en el chat).
- No se envía `temperature` (Gemini 3 la ignora) ni `thinkingBudget` (es de los modelos 2.5).

### Qué recibe exactamente el coach (transparencia del contexto)

Cada petición a Gemini lleva, como `systemInstruction`, el contexto generado por `buildContext()` en
`src/features/coach/context.ts`. Se envía **en todas las funciones del coach** (chat, sesión de hoy,
plan semanal y análisis):

1. Toca tu nombre para abrir **Mi perfil** y gestionar tus perfiles. Puedes cambiar nombre, nivel, objetivo, días/semana, unidades, incremento, descanso base y rangos objetivo
   (series/reps/descanso derivados del objetivo).
2. **Equipamiento** activo e **inventario de discos en kg** (con el original en lb entre paréntesis), barra
   principal y máximo cargable.
3. **Biblioteca de ejercicios permitidos** agrupada por músculo (nombres exactos, los únicos que puede
   proponer), más la lista de **prohibidos** y de **no disponibles** por falta de material.
4. **Historial global con datos REALES**: hasta las últimas 16 sesiones con cada serie registrada
   (peso × reps, una a una). Si la sesión salió de una rutina guardada, incluye el **objetivo de la
   plantilla** y el **cumplimiento** (p. ej. «40x8, 40x7, 40x6, 40x6 [objetivo plantilla: 4x10-12 · cumple
   0/4]»): el modelo ve lo que hiciste de verdad, no lo que decía la plantilla.
5. **Estado actual**: días desde el último estímulo por grupo muscular, series y volumen de los últimos
   7 días, y récords (1RM estimado) con fecha.
6. **Rutinas guardadas** (biblioteca, hasta 12): nombre, origen (manual/generador/IA), última vez usada y
   su receta de ejercicios con series/reps/descanso. Va etiquetada como **prescripción**, claramente
   separada de lo realizado, para que el modelo no la confunda con tus marcas reales.
7. **Volumen por semana (últimas 8)**: kg, sesiones, series y minutos por semana.
8. **Plan semanal día a día** de la semana en curso con su estado (hecho/descanso/saltado) y los
   ejercicios ya realizados cada día.
9. **Evolución por ejercicio y variante** con resultados recientes, esfuerzo registrado, pausas y
   comparación de los objetivos con lo realizado. Distingue la dificultad de la falta de tiempo.
10. **Memoria confirmada** y observaciones de progreso identificadas por separado. En chat y análisis
    Gemini puede consultar el historial mediante una herramienta de solo lectura con resultados limitados.

En Ajustes → Coach e inteligencia artificial puedes excluir el historial deportivo y la conversación previa, o la memoria
guardada, por separado. El perfil, las plantillas, el material y lo que incluyas en la consulta
actual siguen formando parte de la petición.

Con eso el modelo sabe qué entrenaste —y qué no— tanto en tu semana en curso como a nivel global, y de ahí
sale la recomendación de la próxima rutina. La petición sale solo hacia la API de Gemini con tu key; nada
se guarda en servidores propios.

---

## Estructura del proyecto

```
index.html              · entrada de Vite (carga src/main.tsx)
src/main.tsx            · monta <App /> en #app e importa los estilos
src/app/                · shell de la app (App.tsx) y router de pestañas
src/domain/             · NÚCLEO PURO (sin DOM ni estado): discos, analítica, sesión,
                          descanso, planner local, taxonomía, semilla de ejercicios y formatos
src/state/              · estado + persistencia (store, sesión activa, coach, chat)
src/features/coach/     · cerebro del coach: contexto, memoria, historial, prompts,
                          parseo, cliente Gemini y planificador local
src/ui/                 · componentes y vistas Preact (Hoy, Rutinas,
                          Calendario, Coach, Progreso, Ajustes, Onboarding)
src/platform/           · lo que toca el navegador (audio, keep-alive, SW, notify, theme)
src/styles/             · base.css (hoja base) + v2.css y estilos por vista
public/                 · manifest, service worker e iconos de la PWA
```

Regla de dependencias: `domain ← features ← state ← ui`. El dominio no importa nada de
fuera de sí mismo, así que se prueba sin navegador.

---

## Herramientas de desarrollo

| Comando             | Qué hace                                                                |
| ------------------- | ----------------------------------------------------------------------- |
| `npm run dev`       | Servidor de desarrollo con HMR en http://localhost:5173.                |
| `npm run typecheck` | `tsc --noEmit` con `strict`.                                            |
| `npm run lint`      | ESLint con reglas tipadas.                                              |
| `npm run test`      | Vitest offline para dominio, estado y UI.                               |
| `npm run verify`    | typecheck + lint + test + build: la puerta antes de dar algo por bueno. |
| `npm run format`    | Prettier sobre el proyecto.                                             |

---

## Notas de desarrollo

- **Entrega**. Ejecuta `npm run verify`, crea el commit y haz push a la rama remota correspondiente.
  GitHub Actions despliega Pages con los pushes a `main`.
- **Tests**: viven en `src/**/*.test.ts` (Vitest), sin navegador; los flujos de modal y timer
  que no se pueden probar así se verifican con Playwright.
- **Datos base e iconos**: `src/domain/catalog.ts` contiene grupos, material y opciones del coach;
  los ejercicios iniciales están en `src/domain/seed.ts`. Ambos ficheros y `src/ui/icons.ts` se editan
  a mano con cuidado; las comprobaciones de dominio están en `src/domain/data.test.ts`.
- **Añadir un ejercicio**: a la semilla (`src/domain/seed.ts`) o desde _Ajustes → Material y equipamiento → Ejercicios_ (los propios
  se fusionan con la semilla al recargar, conservando tus flags de permitido/prohibido).
- **Añadir una pestaña**: amplía `TABS` en `src/app/router.ts` y añade la vista en `src/ui/`.
- **Estado**: todo pasa por los setters de `src/state/store.ts` (lectura-modificación-escritura),
  nunca se escribe el estado a mano.

---

## Sugerencias y siguientes pasos

Mejoras que encajan de forma natural si quieres seguir:

1. **Wearables / salud**: importar pasos, sueño y pulso (Apple Health / Google Fit) para correlacionar
   volumen, recuperación y ritmo cardíaco.
2. **Series de aproximación y RIR** con plantillas por ejercicio (calentamiento automático al 40/60/80 %).
3. **Métricas corporales**: peso, medidas y fotos, con gráficos sobre las mismas líneas temporales.
4. **Stack**: si más adelante quieres migrar, el código está separado por responsabilidades (store, planner,
   charts, vistas), así que portar a React/Svelte/Vue o a React Native/Expo sería directo manteniendo el modelo de datos.
5. **i18n**: los textos están en español dentro de los módulos; extraerlos a un diccionario es sencillo.
6. **Más estadísticas**: volumen efectivo por serie, distribución de RPE, tiempo bajo tensión y comparativas
   entre bloques de 4 semanas (mesociclos).

## Limitaciones conocidas

- El almacenamiento es por navegador y dispositivo: sin el código de pareja no se sincroniza nada entre dispositivos.
- El 1RM es **estimado** (Epley); sirve para ver tendencias, no es un test real.
- Si cambias de unidad (`kg`/`lb`) los pesos del historial se convierten al mostrarse, pero el inventario
  de discos se interpreta en la unidad activa (avisa la app al cambiarla).
- El pitido de fin de descanso y el aviso con el móvil bloqueado dependen del navegador: en iOS el sonido
  con la app cerrada puede no llegar (ahí la notificación es lo fiable), y si la app se recargó sin que
  tocaras la pantalla el audio en segundo plano puede quedar bloqueado hasta el primer toque.
- La app no sustituye a un profesional sanitario: las sugerencias son orientativas.
