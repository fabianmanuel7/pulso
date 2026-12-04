# Pulso Next

La prioridad es que Pulso sirva durante el entreno: abrir la app, saber qué serie toca, registrarla y volver a la sesión aunque falle la conexión. El modo habitual sigue disponible para quien quiera ver y editar todo el plan.

## Criterios para iterar

- En el móvil, las acciones frecuentes se hacen sin abrir un menú ni el teclado. Las acciones reversibles no obligan a navegar al historial.
- En Progreso, se distingue la sesión anterior de la referencia comparable. Un cambio de carga no se presenta como un cambio de rendimiento a igual carga.
- Las sesiones, el inventario y las rutinas existentes se conservan. El registro y la revisión del progreso no requieren cuenta, conexión ni Gemini.
- Se prueba con un perfil temporal. La rama de trabajo no cambia la versión de GitHub Pages.

## Probar esta rama

```sh
git clone --branch mejoras/pulso-next https://github.com/fabianmanuel7/pulso.git
cd pulso
npm ci
npm run verify
npm run preview -- --host 127.0.0.1
```

Usa Node.js 22, igual que en GitHub Actions. Abre la URL local que indique Vite. Usa un perfil temporal del navegador para no mezclar datos de prueba. El preview sirve el build de producción, necesario para probar el service worker.

- **Entreno:** activa el modo súper simple. Registra series en dos ejercicios, corrige una serie recién marcada y comprueba que el formulario conserva las cargas y las reps. Repite con la última serie y comprueba que no se finalice sola.
- **Progreso:** registra el mismo ejercicio en tres sesiones con cargas A → B → A. Comprueba que se pueda distinguir la sesión anterior (B) de la comparación a igual carga (A).
- **Sin conexión:** abre la guía de Sentadilla Copa y toca **Guardar guía sin conexión** sin pasar aún a la fase Final. Después de la confirmación, corta la red, recarga y vuelve a esa guía: deben verse Inicio y Final. Los avisos de descanso con el móvil bloqueado se prueban por separado en el teléfono que usas para entrenar.

## Registro y selección de iteraciones

Cada candidato registra una hipótesis, un cambio específico, la prueba que podría refutarlo, el resultado observado y la decisión de conservarlo o descartarlo. Ejecutar otra vez la misma prueba no cuenta como una iteración.

Para elegir las tres demostraciones se valora, en orden: utilidad durante el entreno, facilidad para entender la interacción y evidencia de que la mejora no introduce regresiones. Los cambios de infraestructura compiten si producen una diferencia visible o fácil de comprobar. Se usan datos sintéticos, sin una cuenta de Gemini ni una copia del historial real.

- [Entreno](pulso-entreno-iteraciones.md)
- [Progreso y plan local](pulso-progreso-iteraciones.md)
- [Fiabilidad sin conexión](pulso-fiabilidad-iteraciones.md)

## Punto de control inicial

- Base `18a7dae`: 1.275 pruebas.
- Primera integración: 1.310 pruebas en 64 archivos, más tipos, lint y build de producción con Node 22. La prueba se repitió en una copia exacta del commit, separada de las ediciones en curso.
- QA cruzado en Chromium móvil simulado: ajustes de reps, registro y deshacer, comparación 12→14→12 kg, actualización con dos pestañas y recarga de la app y una guía sin conexión.
- Aún no equivale a una prueba en Android/iOS físico con la pantalla bloqueada.

## Finalistas para la demo

1. **Registrar y corregir una serie.** Es la interacción más repetida. El registro sigue siendo explícito; se pueden ajustar las reps y revertir la última marca en su sitio. La validación más importante es que un doble toque, una pausa o la última serie no añadan ni cierren nada sin querer.
2. **Comparar al volver a la misma carga.** A diferencia de alternar gráficos o filtros, responde una pregunta concreta que el historial anterior no resolvía: «¿hice más reps al volver al mismo peso?». La comparación inmediata sigue disponible y conserva la fecha.
3. **Preparar una guía sin conexión.** Un toque antes de salir guarda las dos posturas de ese ejercicio, con confirmación solo si ambas quedaron disponibles. Se puede demostrar sin conexión real en el navegador, sin depender de la cuenta o del modelo de IA.

Las correcciones de calendario, descanso entre rondas y actualización del service worker se conservan por seguridad y fiabilidad aunque no sean por sí solas las tres demos principales.

## Dos variantes para el arranque

- **R1, cargar Coach y Ajustes al abrirlos.** En el build previo se descargaban también en Hoy. En siete pares con Chromium móvil simulado y red/CPU limitadas, la vista de inicio estuvo lista en una mediana de 1,162 s frente a 1,306 s, sin añadir peticiones iniciales. El JavaScript inicial pasó de 171,61 a 148,50 kB gzip en el build de referencia. La primera apertura en frío de Coach y Ajustes tardó respectivamente 111 ms y 265 ms más (tres repeticiones por ruta). La navegación normal y los enlaces directos siguen disponibles offline después de que termina de instalarse el service worker. Se mantiene un mensaje de recuperación si falla la descarga de una vista.
- **R2, dividir también las vistas principales.** El prototipo redujo más el chunk de entrada, pero duplicó las peticiones iniciales de CSS/JS y añadió espera al moverse entre pestañas principales. Se descartó. El tamaño de un único chunk no bastaba como criterio.

Son mediciones locales bajo una configuración reproducible, no tiempos prometidos en un teléfono real.

En la segunda integración se verificaron 1.328 pruebas automáticas. Además de Chromium a 320, 360 y 390 px, se probó en Firefox (Gecko) a 360×800 la instalación, el guardado parcial, el reintento, la recarga desconectada y el cambio seguro de versión con dos ventanas. Eso no sustituye una prueba del aviso de descanso con el teléfono real bloqueado.
