# Pulso Next · fiabilidad sin conexión

Se trabajó sobre el servicio real de Pulso: el precache del shell ya existía. Ninguna de estas pruebas usó una cuenta, datos de entrenamiento reales ni Gemini.

| Iteración | Hipótesis y cambio | Comprobación y resultado |
|---|---|---|
| F1 · Actualizar sin cortar una sesión | La activación forzada podía retirar la versión y el descanso que aún usaban otras ventanas. La versión nueva precarga con integridad, espera el cierre de las ventanas anteriores y solo después reclama clientes/limpia su shell. | Chromium 147, dos pestañas bajo un subdirectorio: la primera instalación controló la página sin recargar; una actualización esperó mientras quedó una de las dos pestañas; tras cerrar la última apareció el HTML de la versión nueva. Una descarga fallida se cubrió en el test de eventos. |
| F2 · Guía con red averiada | Una respuesta 503 o un portal cautivo HTML 200 podía ocultar o reemplazar una imagen útil. Se conservan solo respuestas de imagen correctas; ante una avería se devuelve la última válida. Un 404 explícito se respeta sin borrar la copia para uso offline. | Prueba de red con errores 503 y HTML más recarga realmente offline: las dos fases ya vistas conservaron sus imágenes. Tests adicionales: 408, 429, 404 y copia HTML heredada. |
| F3 · Caché opcional | Un fallo al abrir Cache Storage echaba a perder incluso una guía disponible por red. El almacenamiento de guías no bloquea una respuesta de imagen válida. Solo se manejan GET de imágenes WebP en los directorios de guías y demos, sin rangos parciales. | Caché denegada y respuesta online válida: se entrega la imagen; un fallo offline sin copia válida da 504. Rutas ajenas sin interceptar. |
| F4 · Un descanso no borra otro | Cancelar o reemplazar un descanso mientras el worker consultaba ventanas podía mostrar un aviso obsoleto y soltar el nuevo antes de tiempo. Ahora cada espera pertenece a su descanso y se comprueba su identidad al emitir. | Reloj controlado: cancelar durante la consulta no emitió avisos. Reemplazarla no liberó la segunda espera; se recibió exactamente el aviso nuevo. No se modificaron el pitido, el wake lock ni el respaldo de página. |
| F5 · Alcance de avisos | Otras apps del mismo dominio podían suprimir el aviso por tener una pestaña visible o recibir el foco al tocarlo. Solo las ventanas dentro del alcance de esta instalación de Pulso cuentan para suprimirlo o recibir el foco. | Una ventana visible de otra app no suprimió el aviso; una de Pulso sí evitó duplicarlo. |
| F6 · Preparar una guía antes de entrenar | Antes había que abrir cada fase con señal. «Guardar guía sin conexión» comprueba y guarda únicamente los archivos distintos del movimiento. No descarga el catálogo. Solo confirma cuando todas sus imágenes están disponibles en este dispositivo. Un fallo parcial permite reintentar sin repetir fases válidas. | En Chromium, 390 × 844: forzar error en la segunda imagen produjo aviso parcial. Reintentar con red guardó ambas; al recargar offline se abrió **por primera vez** la fase Final sin perder la serie. Una postura estática fue reconocida con su único archivo; sin worker preparado no se anuncia disponibilidad. |

## Reproducir el caso más visible

1. Usa un build de producción en HTTPS o localhost, abre una guía de **dos imágenes distintas**, por ejemplo Sentadilla Copa. En un perfil sin caché, no abras «Final».
2. Pulsa **Guardar guía sin conexión**. Espera la confirmación. Para comprobar el error parcial, bloquea la imagen de la fase final antes de guardar, luego desbloquéala y reintenta.
3. Desconecta la red y recarga la aplicación. Vuelve al movimiento y selecciona **Final**. La imagen debe abrirse aunque nunca la hayas mostrado anteriormente. «Plancha» no ofrece una segunda fase ficticia.

El almacenamiento pertenece al navegador: borrar datos de la app o perder cuota puede retirar las copias. El estado se vuelve a comprobar al abrir el visor. El aviso del sistema con el móvil físicamente bloqueado no se validó en un teléfono real.

## Verificación nocturna adicional

- Chromium reabrió Pulso en frío con la red cortada y sin ventanas abiertas: la sesión activa conservó sus reps y el instante de fin del descanso. Al quitar sólo la caché de imágenes se informó que faltaba la guía; al volver la red, se pudieron guardar las fases desde el mismo visor. Denegar simuladamente el acceso a Cache Storage no ocultó las imágenes que sí estaban disponibles online.
- Firefox, dos ventanas ocultas y una actualización en espera: se observó que el service worker anterior llegó al plazo y llamó una sola vez al API de notificaciones para ese descanso, con el timestamp original. El motor sin interfaz no mostró la notificación del sistema, así que esto valida la solicitud de aviso, no su entrega física con el teléfono bloqueado.

- **F7 · Recuperar la fase visible tras una conexión intermitente.** En Rutinas → Editar, un 503 que ocultaba la fase Final dejaba su aviso atascado aunque un reintento posterior ya hubiera guardado la guía. Un guardado completo confirmado por el service worker invalida el fallo recordado de ese visor, sin cambiar la fase elegida; el guardado parcial mantiene su aviso. En Chromium, el reintento hizo reaparecer Final sin cerrar el visor, no volvió a descargar Inicio y una respuesta tardía tras navegar no se cruzó con la guía de otro ejercicio.
