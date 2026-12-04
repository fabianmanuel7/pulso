# Entreno: cinco iteraciones sobre el modo súper simple

| Iteración | Hipótesis y cambio | Comprobación |
| --- | --- | --- |
| 1. Ajustar reps sin teclado | Una diferencia de una repetición no debería requerir seleccionar y reescribir el número. Los botones **−1 / +1** ajustan la serie visible con el mismo arrastre hacia abajo que la edición manual; no la marcan. El input sigue disponible para cambios grandes. | Campo vacío +1 → 1; no baja de 1 ni supera 99; a 320 y 360 px no desborda y los botones tienen 44 px de alto. Probados +1, −1 y el contador todavía a 0. |
| 2. Corregir el último registro | Si la interfaz avanza al marcar por error, **Deshacer** tiene que indicar qué serie quitará. El recibo muestra serie y ejercicio, conserva reps/peso y permite volver incluso tras registrar la última serie, antes de finalizar. | Al deshacer B1, se cancela su descanso y vuelve B1; al deshacer A1 se conservan las 9 reps. Tras una nueva escritura, otra serie, recarga o sincronización, el recibo previo ya no permite actuar. No se cambia el formato guardado. |
| 3. Descansar al cerrar una ronda | A1 → B1 no lleva pausa, pero B1 → A2 sí: antes no empezaba el descanso mientras quedara *cualquier* serie pendiente del compañero. El motor y la pantalla usan el mismo orden de rondas. | En los modos enfocado **y normal**, después de B1 el aviso sí nombra A2, y desmarcar B1 cancela su pausa. Pruebas adicionales para tres miembros, ejercicios con series desiguales, huecos de registros manuales y última serie sin descanso fantasma. |
| 4. Indicar lo que realmente sigue | El nombre del siguiente *ejercicio diferente* no anticipaba la siguiente acción si aún quedaban series iguales. «Después de esta serie» dice el ejercicio **y el número de serie**, o «Finalizar sesión» cuando corresponde. | Verificadas otra serie del mismo ejercicio, alternancia de superserie, vuelta de B1 a A2 y cierre. El texto de la última serie no finaliza nada automáticamente. |
| 5. Conservar el control al cambiar de paso | El botón fijo cambia de significado en el mismo punto. Un doble toque o una tecla retenida no debe registrar otra serie ni finalizar por accidente. Tras registrar o deshacer con teclado se enfoca el nuevo encabezado; al saltar descanso con teclado, el botón de registrar. | Doble toque físico simulado en las mismas coordenadas: solo 1/4. Enter en «Saltar descanso» deja 2/4, con foco en registrar. Evento repetido cancelado. El recibo tiene una región de estado montada antes de recibir texto. |

**Demo manual, unos 60 segundos**

1. En una copia de prueba, activa *Ajustes → Entreno → Modo súper simple* y el descanso automático. Inicia una rutina de dos ejercicios unidos en superserie, dos series cada uno y un descanso mayor que cero.
2. Sube una repetición con **+1** y pulsa **Registrar**. Verás el otro ejercicio, el recibo y la próxima serie. Pulsa **Deshacer**: vuelve la primera serie con las reps que escribiste.
3. Registra ambos ejercicios de la primera ronda. El descanso debe empezar solo después del segundo y mencionar al primero. **Saltar descanso** no registra nada. Al registrar la cuarta serie, todavía puedes deshacerla o finalizar expresamente.

**Pruebas y límites.** Ejecuta `npx vitest run src/ui/workout-focus.test.ts src/domain/session.test.ts src/domain/supersets.test.ts`. Se probó la app real con datos sintéticos en un perfil aislado de Chromium headless 147 (320 y 360 px, sin errores de JavaScript). También se comprobó que al recargar sigue el progreso correcto sin revivir el recibo. No se ha verificado VoiceOver/TalkBack, Firefox ni un Android o iPhone físico. No cambió el almacenamiento, la sincronización ni el mecanismo de aviso con móvil bloqueado.

## Tanda adicional: foco al saltar desde la barra superior

**6. Saltar con teclado sin perder el ejercicio.** En 320 px, Enter en el botón superior «Saltar» cerraba la barra de descanso y dejaba el foco en el documento. Ahora al activarlo por teclado o tecnología de asistencia se enfoca el encabezado del ejercicio visible antes de cerrar la barra; un toque no enfoca el formulario ni cambia el desplazamiento. Se probaron Enter, Space y la siguiente tabulación sin registrar otra serie. El vencimiento automático no roba el foco del campo RPE.

En el mismo build se validaron el título largo a 320 px, RPE 7,5 en una única serie, RPE vacío, recarga del descanso con el mismo instante de fin, y una superserie desigual de dos y tres series en modo simple y normal.
