# ApexPoker en Android

Requiere Android 8 o posterior. Descarga el ZIP ApexPoker-debug del workflow
ApexPoker APK, extráelo e instala app-debug.apk. Cada ejecución puede firmar
con una clave de depuración distinta. Desinstalar una versión previa borra sus datos.

1. Abre En vivo, autoriza Mostrar sobre otras aplicaciones y vuelve a ApexPoker.
   Acepta compartir la pantalla completa en vertical. El perfil de referencia es 1080 × 2340.
2. La barra muestra «leyendo…» al arrancar y se oculta sobre los controles
   de ApexPoker. Elige formato, stack y posiciones. Cambia a la mesa. La captura se analiza
   mientras ApexPoker está en segundo plano. Solo llegan al WebView las siete
   zonas de cartas. En Ajustar zonas puedes cambiar sus límites y guardarlos.
3. Si aparece «Toca», vuelve y elige la carta marcada en la baraja.
   Tocar una carta ya puesta permite corregir desde ahí.
   «Línea» pide cerrar la calle anterior con Sigue la mano. Las cartas
   por sí solas no identifican apuestas ni posiciones.
4. Si falla un recorte o se retrasa el WebView, la barra indica «Reintentando…».
   Si Android termina la proyección, vuelve a ApexPoker y concede un nuevo
   permiso. «Copiar registro» copia las últimas 500 líneas locales de diagnóstico,
   sin imágenes ni cartas. «Detener» y «Salir» cancelan los reintentos.

Para compilar con Node 22, JDK 21 y SDK Android 35, ejecuta
`npm ci`, `npm run android:sync` y después `cd android && ./gradlew assembleDebug`.
El paso de sincronización reemplaza dist/ con la exportación validada.
