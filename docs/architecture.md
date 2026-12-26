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

La sección Diagnóstico mide el motor, una decisión razonada de river y otra de turn, el video de demostración (H.264, 1080x2340, 60 FPS, como graba Android), la respuesta táctil y la cámara, y repite el motor después del video para detectar calentamiento. No mide batería, y el video de demostración pesa mucho menos por segundo que una grabación real.

Referencia en Chromium sin aceleración, 4 núcleos: 33 s de demostración en 33 s, con 22 de 22 cartas y 11 de 11 acciones; por fotograma leído, 54 ms de espera al decodificador, 46 ms de lectura (34 antes de leer los asientos) y 5 ms de análisis. Una decisión de river razonada tarda 0,1 s y una de turn, 2,8 s.
