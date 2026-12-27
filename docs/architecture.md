# Decisión de plataforma

| Alternativa | A favor | En contra |
| --- | --- | --- |
| **PWA (elegida)** | Un solo código, sin tienda, WebCodecs decodifica con hardware, funciona sin conexión | La cámara y WebCodecs dependen del navegador |
| Android nativo | MediaCodec directo, mejor control térmico | Segundo código; sin mejora necesaria demostrada |
| Híbrida (WebView) | Reutiliza la web | WebCodecs varía según el WebView; añade una capa sin resolver nada hoy |

- **Grabaciones:** se procesan en local, dentro del worker, leyendo el archivo por partes.
- **Captura de pantalla en vivo:** descartada. Sería asistencia en tiempo real, que las reseñas consultadas dan por prohibida en BCPoker.
- **Reconsiderar Android nativo** si, medido en el móvil, analizar un video tarda más que su duración o calienta el dispositivo. En un Galaxy A56, la demostración tarda la cuarta parte.

## PWA instalada frente a APK

Chrome para Android convierte la PWA en una aplicación con icono propio, pantalla completa y uso sin conexión, sin firmar ni instalar un archivo externo. Un APK con WebView usaría el mismo motor de Chromium, así que no sería más rápido. Uno nativo solo compensa si la prueba en el móvil muestra que la decodificación o la temperatura no son aceptables.

## Independencia

```
archivo de video ─→ vision.worker ─→ manos y acciones ─┐             ┌─→ engine.worker ───→ equity y EV
                                                       ├─→ interfaz ─┤
selección táctil ──────────────────────────────────────┘             └─→ strategy.worker ─→ jugada razonada
```

La visión no conoce el motor ni al revés. `RecordingAnalyzer` recibe píxeles y no sabe de dónde vienen, así que el navegador y las pruebas ejecutan el mismo código.

## Medir en Android real

La sección Diagnóstico mide el motor, lo que tarda en saberse la jugada en flop, turn y river, la cifra de un turn, lo rápido que va cada worker, el video de demostración (H.264, 1080x2340, 60 FPS, como graba Android), la respuesta táctil y la cámara, y repite el motor después del video para detectar calentamiento. No mide batería, y el video de demostración pesa mucho menos por segundo que una grabación real.

**Samsung Galaxy A56 5G** (SM-A566E, 8 GB), Android 17, Chrome 158, en el navegador y sin instalar. Dos pruebas el 26-12-2026; entre una y otra se cambió la lectura de video.

| | Primera (`1e04fb2`) | Segunda (`aa6bb4a`) | Límite |
| --- | --- | --- | --- |
| Qué jugada es mejor en el flop, turn y river | 0,93, 0,36 y 0,46 s | 0,75, 0,34 y 0,43 s | 1,5 s |
| La cifra de un turn | 8,0 s | 7,3 s | 15 s |
| 10.000 simulaciones contra 8 rivales (p95), antes y después del video | 12,5 y 14,4 ms | 9,9 y 12,9 ms | 40 ms |
| Flop exacto (p95), antes y después del video | 18,5 y 19,7 ms | 14,6 y 18,5 ms | 100 ms |
| Calculadora, del toque a la decisión | sin medir | 48 ms, una sola medida | 100 ms |
| Demostración | 22 de 22 cartas, 11 de 11 acciones, ningún error | igual | todas |
| Analizar el video | 0,72 veces el tiempo real | **3,85** | 1 |
| Leer y analizar un fotograma, mediana y p95 | 103 y 147 ms | 13 y **24 ms** | 15 ms |

- **El solver da en el móvil lo mismo que aquí, bit a bit:** el error de la solución de ese turn es 0,00012494691715570134 en los dos sitios, en ARM y en x86, con uno y con cuatro workers.
- **Ninguno de los cuatro workers cae en un núcleo lento:** el peor va a 0,89 veces lo que el mejor.
- **Pantalla:** 384x832 puntos.
- **Después del video el motor va hasta un 28 % más lento** y sigue lejos de sus límites.
- **Fuera de límite:** la mitad de los fotogramas se lee en 13 ms o menos, pero uno de cada veinte pasa de 24, y el límite es 15. No se nota al analizar una grabación, y a 15 fotogramas por segundo cada uno dispondría de 67 ms.

### Por qué iba lento el video y qué se cambió

Un fotograma leído costaba 127 ms de mediana y ahora cuesta 21. Según lo que ha bajado cada tramo, el ahorro se reparte así:

- **El 80 %, pedir los píxeles con WebGL** (`gl-reader.ts`). Componer los mosaicos en un lienzo y traer sus píxeles cuesta 92 ms por fotograma en ese móvil, con el worker parado; con WebGL, 12. Además se recogen cuatro fotogramas después, cuando ya están.
- **El 14 %, no copiar lo que no se usa** (`decode.ts`). En Chrome para Android, un fotograma que espera sin dibujar mientras el decodificador se vacía pierde su imagen ([mediabunny#573](https://github.com/Vanilagy/mediabunny/issues/573)), y la biblioteca de video lo evita copiando entero cada fotograma, los sesenta de cada segundo. Aquí se usan diez. Ahora se decodifica directamente y se dibuja, en el instante en que sale, solo el que hace falta. Si un archivo no se deja, se sigue con la biblioteca desde donde iba.
- **El 7 %, no releer lo que no ha cambiado** (`memo.ts`). En las grabaciones reales será más: nueve de cada diez zonas de cartas son idénticas, byte a byte, a las del fotograma anterior; en la demostración, dos de cada tres.

Además, **no se da por buena una lectura vacía.** Al cambiar de app, Android puede quitarle al navegador la GPU o el decodificador. Un lienzo devuelve entonces negro sin avisar, y se leería como una mesa sin cartas. Se detecta y se retoma en el fotograma perdido.

Lo leído no cambia: `research/bcpoker/recordings.md`. Falta medir en el móvil una grabación real, que pesa mucho más por segundo que la demostración.

Referencia en un servidor, Chromium sin aceleración, 4 núcleos, app compilada: 33 s de demostración en 13 s (33 antes de esos cambios), con 22 de 22 cartas y 11 de 11 acciones; por fotograma leído, 7 ms de espera al decodificador, 29 de lectura y 3 de análisis. La jugada se sabe en 0,6-0,7 s en el flop y 0,2-0,3 en turn y river, con el cruce que más pide; la cifra de ese turn, en 5 a 8 s.
