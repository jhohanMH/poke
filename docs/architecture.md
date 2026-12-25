# Decisión de plataforma

| Alternativa | A favor | En contra |
| --- | --- | --- |
| **PWA (elegida)** | Un solo código, sin tienda, WebCodecs decodifica con hardware, funciona sin conexión | La cámara y WebCodecs dependen del navegador |
| Android nativo | MediaCodec directo, mejor control térmico | Segundo código; sin mejora necesaria demostrada |
| Híbrida (WebView) | Reutiliza la web | WebCodecs varía según el WebView; añade una capa sin resolver nada hoy |

- **Grabaciones:** se procesan en local, dentro del worker, leyendo el archivo por partes.
- **Captura de pantalla en vivo:** descartada. Sería asistencia en tiempo real, que las reseñas consultadas dan por prohibida en BCPoker.
- **Reconsiderar Android nativo** si, medido en el móvil, analizar un video tarda más que su duración o calienta el dispositivo.

## Independencia

```
archivo de video ─→ vision.worker ─→ manos ─┐
                                            ├─→ interfaz ─→ engine.worker ─→ equity y EV
selección táctil ───────────────────────────┘
```

La visión no conoce el motor ni al revés. `RecordingAnalyzer` recibe píxeles y no sabe de dónde vienen, así que el navegador y las pruebas ejecutan el mismo código.

## Pendiente de medir en Android real

Velocidad de análisis, consumo de batería, temperatura, memoria del decodificador y latencia táctil. En Chromium de escritorio sin aceleración, 152 s de video (VP8, 15 FPS) tardaron 94 s, casi todo en decodificar.
