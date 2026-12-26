# Decisión de plataforma

| Alternativa | A favor | En contra |
| --- | --- | --- |
| **PWA (elegida)** | Un solo código, sin tienda, WebCodecs decodifica con hardware, funciona sin conexión | La cámara y WebCodecs dependen del navegador |
| Android nativo | MediaCodec directo, mejor control térmico | Segundo código; sin mejora necesaria demostrada |
| Híbrida (WebView) | Reutiliza la web | WebCodecs varía según el WebView; añade una capa sin resolver nada hoy |

- **Grabaciones:** se procesan en local, dentro del worker, leyendo el archivo por partes.
- **Captura de pantalla en vivo:** descartada. Sería asistencia en tiempo real, que las reseñas consultadas dan por prohibida en BCPoker.
- **Reconsiderar Android nativo** si, medido en el móvil, analizar un video tarda más que su duración o calienta el dispositivo.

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

**Primera prueba, 26-12-2026: Samsung Galaxy A56 5G** (SM-A566E, 8 GB), Android 17, Chrome 158, en el navegador y sin instalar. Compilación `1e04fb2`.

| | Medido | Límite |
| --- | --- | --- |
| Qué jugada es mejor en el flop, turn y river | 0,93, 0,36 y 0,46 s, con todas las vueltas | 1,5 s |
| La cifra de un turn | 8,0 s | 15 s |
| 10.000 simulaciones contra 8 rivales (p95) | 12,5 ms; 14,4 después del video | 40 ms |
| Flop exacto (p95) | 18,5 ms; 19,7 después del video | 100 ms |
| Demostración | 22 de 22 cartas, 11 de 11 acciones, ningún error | |
| Analizar el video | **0,72 veces el tiempo real** | 1 |
| Leer y analizar un fotograma (p95) | **147 ms** | 15 ms |

- **El solver da en el móvil lo mismo que aquí, bit a bit:** el error de la solución de ese turn es 0,00012494691715570134 en los dos sitios, en ARM y en x86, con uno y con cuatro workers.
- **Ninguno de los cuatro workers cae en un núcleo lento:** sus velocidades son 1, 1, 0,92 y 0,96.
- **Pantalla:** 384x832 puntos.
- **El video va lento por esperar a la GPU, no por calcular:** traer los píxeles cuesta 90 ms por fotograma; analizarlos, 12. Por CPU serían 272.

### Qué se ha cambiado por esa prueba

- **No copiar lo que no se usa** (`decode.ts`). Es la causa más probable: medida aquí, deja la velocidad en la mitad. En Chrome para Android, un fotograma que espera sin dibujar mientras el decodificador se vacía pierde su imagen ([mediabunny#573](https://github.com/Vanilagy/mediabunny/issues/573)), y la biblioteca de video lo evita copiando entero cada fotograma, los sesenta de cada segundo. Aquí se usan diez. Ahora se decodifica directamente y se dibuja, en el instante en que sale, solo el que hace falta. Si un archivo no se deja, se sigue con la biblioteca desde donde iba.
- **Pedir los píxeles sin pararse a esperarlos** (`gl-reader.ts`). Con un lienzo, el worker se queda parado en cada fotograma hasta que la GPU contesta. Con WebGL el fotograma se sube una vez, los dos mosaicos se componen de golpe y los píxeles se recogen cuatro fotogramas después, cuando ya están.
- **No releer lo que no ha cambiado** (`memo.ts`). En las grabaciones reales, nueve de cada diez zonas de cartas son idénticas, byte a byte, a las del fotograma anterior.
- **No dar por buena una lectura vacía.** Al cambiar de app, Android puede quitarle al navegador la GPU o el decodificador. Un lienzo devuelve entonces negro sin avisar, y se leería como una mesa sin cartas. Se detecta y se retoma en el fotograma perdido.

La demostración en Chromium, en un servidor y diciendo ser Android, pasa de 1,03 a 2,28 veces el tiempo real. Lo leído no cambia: `research/bcpoker/recordings.md`. **Cuánto gana el A56 está sin medir:** hay que repetir allí la prueba completa. Si el video siguiera por debajo del tiempo real, tocaría reconsiderar Android nativo.

Referencia en un servidor, Chromium sin aceleración, 4 núcleos, app compilada: 33 s de demostración en 13 s (33 antes de esos cambios), con 22 de 22 cartas y 11 de 11 acciones; por fotograma leído, 7 ms de espera al decodificador, 29 de lectura y 3 de análisis. La jugada se sabe en 0,6-0,7 s en el flop y 0,2-0,3 en turn y river, con el cruce que más pide; la cifra de ese turn, en 5 a 8 s.
