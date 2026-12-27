# ApexPoker en Android

Requiere Android 8 o posterior. Descarga el ZIP ApexPoker-debug del workflow
ApexPoker APK, extráelo e instala app-debug.apk. Cada ejecución puede firmar
con una clave de depuración distinta. Desinstalar una versión previa borra sus datos.

1. Abre En vivo, autoriza Mostrar sobre otras aplicaciones y vuelve a ApexPoker.
   Acepta compartir la pantalla completa en vertical. El perfil de referencia es 1080 × 2340.
2. Cambia a la mesa. La barra superior, protegida con FLAG_SECURE, se oculta
   sobre los controles de ApexPoker. El lector busca dos lecturas coincidentes
   de ciegas y stack y carga la tabla de BB más cercana. En torneo distingue
   la ciega pequeña, la grande y el ante. El ante se muestra como dato del nivel.
   La barra no recibe toques. El recuadro negro en una captura de pantalla
   indica que Android ocultó la barra. Los mensajes que empiezan por «ApexPoker →»
   piden volver a En vivo. Si falta la ciega grande, escríbela. En «Mis fichas»
   introduce el stack sin separador de miles y pulsa la tabla sugerida en
   Torneo o Cash. Con 3,92 y ciega grande 0,05 salen 78,4 BB y la tabla cash
   más cercana es 100 BB. También puedes elegir directamente una tabla.
   La tabla se vuelve a detectar al cambiar de mano. La ciega manual prevalece
   hasta que la borres. Usa «Cambiar» para corregir la tabla o volver al modo automático.
3. «Ajustar zonas» guarda los 47 recortes por diseño. Automático distingue
   el anillo habitual de los tres rivales de una mesa de cuatro. Elige «Torneo
   compacto» solo si el globo está al 29 % de la altura en vez del 36 %.
   El primer lote incluye todos los recortes. Después se reutilizan los que
   no cambian, con un máximo de 8 lotes por segundo y uno en curso.
   La franja de acciones distingue los botones activos de la preselección gris.
   Se busca el botón de reparto y se cuentan los asientos ocupados en sentido
   horario desde tu izquierda. Los huecos C/D y F/G corresponden a diseños
   alternativos. Cuando se detectan varios rivales después del flop, la barra
   indica la mano, los rivales visibles y el coste de seguir. El análisis
   estratégico es contra un solo rival. Para simular ese caso elige uno
   en «Corregir» e indica las rondas pendientes.
4. Con el flop visible y en tu turno se leen bote total, pago, stack propio y stacks rivales.
   El globo puede excluir apuestas pendientes y no sustituye a «Total».
   «Indica el bote» y «Indica A pagar» señalan campos distintos. Vuelve a
   ApexPoker, pulsa «Corregir», rellena el dato y pulsa «Aplicar». La flecha de pasar
   equivale a cero. Si el botón está vacío o es ilegible, se pide confirmación.
   Los importes se escriben sin separador de miles. Las correcciones duran hasta
   la próxima mano, salvo la ciega de la mesa. Vaciar un campo devuelve el
   control al lector. La barra muestra el importe de «Igualar» en unidades de
   la mesa y añade BB cuando expresa tamaños en ciegas grandes. «Retirarse»
   significa abandonar esa mano. «Pasar» permite seguir sin poner más fichas.
   Antes del flop, comprueba que la condición de la sugerencia se cumple.
   «Igualar es all-in» describe el coste de igualar. «Sin veredicto» indica
   que la app carece de una recomendación para esa situación.
5. La primera decisión supone que aún no aportaste fichas en esa calle. Ante
   una subida sobre tu apuesta, indica tu aporte en «Mi apuesta previa en esta calle».
   «¿Cómo acabó el flop?» pide indicar las apuestas de esa ronda en ApexPoker.
   El lector puede reconocer que ambos pasaron o que pagaste una apuesta
   si dos lecturas por ronda confirman los importes y cuadran los dos stacks,
   el bote y las posiciones. Si faltan datos o hay varias resubidas, hay que
   completar la secuencia a mano. «Corrige carta» señala una carta en la baraja.
6. Si falla un recorte o se retrasa el WebView, la barra indica «Reintentando…».
   Si Android termina la proyección, vuelve a ApexPoker y concede un nuevo
   permiso. «Copiar registro» copia las últimas 500 líneas locales de diagnóstico,
   sin imágenes ni cartas. Incluye cambios de configuración, la tabla que
   se carga y los mensajes de la barra. «Comprobando datos…» sustituye
   la jugada anterior mientras se confirma si hace falta una corrección.
   Cada importe rechazado incluye el motivo, la caja
   x,y,ancho,alto en coordenadas de referencia y el texto OCR (∅ si no hay glifos).
   «Detener» y «Salir» cancelan los reintentos.

Para compilar con Node 22, JDK 21 y SDK Android 35, ejecuta
`npm ci`, `npm run android:sync` y después `cd android && ./gradlew assembleDebug`.
El paso de sincronización reemplaza dist/ con la exportación validada.

[Medición de los importes y reproducción local](../research/bcpoker/live-amounts.md).
