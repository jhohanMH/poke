# ApexPoker en Android

Requiere Android 8 o posterior. Descarga el ZIP ApexPoker-debug del workflow
ApexPoker APK, extráelo e instala app-debug.apk. Cada ejecución puede firmar
con una clave de depuración distinta. Desinstalar una versión previa borra sus datos.

1. Abre En vivo, autoriza Mostrar sobre otras aplicaciones y vuelve a ApexPoker.
   Acepta compartir la pantalla completa en vertical. El perfil de referencia es 1080 × 2340.
2. La barra muestra «leyendo…» al arrancar y se oculta sobre los controles
   de ApexPoker. Elige formato y stack. En «Posición manual · Ciega grande»
   indica cuánto vale una ciega grande en las unidades de la mesa. Por ejemplo,
   en $0,02/$0,05 escribe 0,05. Si todo está en BB, escribe 1. Actualízala al
   cambiar el nivel. Antes del flop se utilizan las tablas del formato elegido.
3. Cambia a la mesa. En segundo plano llegan al WebView 38 recortes ajustables
   desde «Ajustar zonas». Se conservan las siete calibraciones de cartas previas.
   Se busca el botón de reparto y se cuentan los asientos ocupados en sentido
   horario desde tu izquierda. Los huecos C/D y F/G corresponden a diseños
   alternativos. Si hay varios rivales o falta posición, selecciona un rival
   y corrige los puestos. El análisis es contra un solo rival.
4. Con el flop visible se leen bote total, pago, stack propio y stacks rivales.
   «falta bote» pide tocar para corregir el bote o el pago. La flecha de pasar
   equivale a cero. Si el botón está vacío o es ilegible, se pide confirmación.
   Los importes se escriben sin separador de miles. Las correcciones duran hasta
   la próxima mano, salvo la ciega de la mesa. Vaciar un campo devuelve el
   control al lector. El veredicto expresa los tamaños en BB.
5. La primera decisión supone que aún no aportaste fichas en esa calle. Ante
   una subida sobre tu apuesta, indica tu aporte en «Mi apuesta previa en esta calle».
   «Línea» pide confirmar el cierre de la calle anterior. «Toca» con un número
   pide corregir una carta en la baraja. El lector no reconstruye por sí solo
   una secuencia de varias resubidas.
6. Si falla un recorte o se retrasa el WebView, la barra indica «Reintentando…».
   Si Android termina la proyección, vuelve a ApexPoker y concede un nuevo
   permiso. «Copiar registro» copia las últimas 500 líneas locales de diagnóstico,
   sin imágenes ni cartas. Cada lote indica los campos rechazados y el motivo. «Detener» y «Salir» cancelan los reintentos.

Para compilar con Node 22, JDK 21 y SDK Android 35, ejecuta
`npm ci`, `npm run android:sync` y después `cd android && ./gradlew assembleDebug`.
El paso de sincronización reemplaza dist/ con la exportación validada.

[Medición de los importes y reproducción local](../research/bcpoker/live-amounts.md).
