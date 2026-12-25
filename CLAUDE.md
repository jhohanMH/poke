@AGENTS.md

# ApexPoker Vision

PWA móvil para estudiar y entrenar poker: lee cartas con la cámara y calcula equity, EV y consulta de rangos preflop. Todo ocurre en el dispositivo.

Stack: Next.js 16 (App Router, exportación estática), React 19 con React Compiler, TypeScript estricto, Tailwind CSS 4, Web Workers, Vercel.

## Comandos

- `npm run dev`: desarrollo (la cámara exige HTTPS o `localhost`; para probar en el móvil, `npm run dev -- --experimental-https`)
- `npm run build`: genera `out/`
- `npm run typecheck`, `npm run lint`, `npm test`: deben pasar antes de cada commit

## Reglas estrictas

1. **Cero llamadas externas en ejecución.** Ni APIs de IA, ni analítica, ni fuentes o scripts remotos. `output: "export"` elimina el servidor y la CSP de `vercel.json` (`connect-src 'self'`) bloquea el resto. No relajar ninguna de las dos.
2. **Visión por zonas.** 7 zonas calibrables: 2 Hero, 3 Flop, 1 Turn, 1 River. Solo se procesa la esquina superior izquierda (rango y palo) a 15 FPS: umbral adaptativo, coincidencia de plantillas y color (baraja de 2 o 4 colores).
3. **Fallback táctil instantáneo.** Cada carta es un botón grande que abre un selector: 1 toque para rango, 1 para palo. Una carta fijada a mano manda sobre la visión hasta que el usuario la libere.
4. **Matemática en worker.** Evaluador, equity, pot odds, SPR y rangos corren en `engine.worker.ts`. Nunca en el hilo principal.
5. **El hilo principal solo pinta.** Prohibido `getImageData` fuera de un worker.
6. **Uso como entrenador.** No añadir funciones para ocultar la app ni para usarla a escondidas en partidas reales.

## Decisiones de arquitectura

- **Dos workers** (`vision` y `engine`): un fotograma lento no retrasa un cálculo ni al revés.
- **Captura:** `requestVideoFrameCallback` → `createImageBitmap` → transferencia sin copia → `OffscreenCanvas` en el worker. Como máximo un fotograma en vuelo; si el worker está ocupado, se descarta el nuevo.
- **Coordenadas:** las zonas se guardan normalizadas (0..1) respecto al fotograma, no a la pantalla.
- **Estabilidad:** una detección se publica tras varios fotogramas coincidentes. Dos zonas nunca pueden mostrar la misma carta.
- **Equity:** enumeración exacta cuando el espacio cabe en el presupuesto (river y turn contra un rival); si no, Monte Carlo con al menos 10.000 iteraciones. Siempre se informa el error estándar.
- **Obsolescencia:** cada petición lleva un `id` creciente y la UI ignora respuestas antiguas.
- **Cartas:** enteros 0..51 (`rango * 4 + palo`), definidos en `src/shared/cards.ts`.
- **Bucles críticos:** arrays tipados preasignados, sin crear objetos por iteración.

- **BCPoker:** solo se analizan grabaciones de manos terminadas, nunca la cámara en vivo. Evidencia y decisiones en `research/bcpoker/`, empezando por `recording_spec.md`.

## Presupuestos (medir en un móvil real, no suponer)

| Tramo | Límite |
| --- | --- |
| Visión, 7 zonas por fotograma | 15 ms |
| Equity, 10.000 iteraciones | 40 ms |
| Toque manual → decisión en pantalla | 100 ms |
| Vista de cámara | 60 FPS |

La detección por cámara suma además los fotogramas de votación: a 15 FPS, cada uno añade unos 67 ms.

## Honestidad de los resultados

- Los rangos preflop deben citar su fuente en `preflop-ranges.ts`. No inventar frecuencias ni llamarlas GTO sin un solver detrás.
- Postflop se muestra EV frente a un rango supuesto. Eso no es GTO y la UI no debe decir que lo es.

## Árbol de archivos

```
src/
├── app/
│   ├── layout.tsx            metadatos y viewport
│   ├── page.tsx              monta PokerVisionApp
│   ├── manifest.ts           manifiesto PWA
│   ├── icon.svg, apple-icon.png
│   └── globals.css           Tailwind y tokens de color
├── shared/
│   └── cards.ts              codificación de cartas y zonas
├── worker/
│   ├── engine.worker.ts      entrada del worker matemático
│   ├── protocol.ts           mensajes tipados
│   ├── client.ts             instancia el worker
│   ├── evaluator.ts          evaluador de 7 cartas
│   ├── equity.ts             exacta o Monte Carlo
│   └── odds.ts               pot odds, SPR, EV
├── vision/
│   ├── vision.worker.ts      entrada del worker de visión
│   ├── protocol.ts           mensajes tipados
│   ├── client.ts             instancia el worker
│   ├── camera.ts             captura y contrapresión
│   ├── roi.ts                zonas y calibración
│   ├── binarize.ts           umbral adaptativo
│   ├── template-match.ts     rango y palo
│   ├── color.ts              2 o 4 colores
│   └── stabilizer.ts         votación temporal
├── gto/
│   ├── hand-index.ts         169 manos iniciales
│   ├── preflop-ranges.ts     rangos con fuente
│   └── decision.ts           recomendación final
└── components/
    ├── PokerVisionApp.tsx    raíz cliente y workers
    ├── CameraStage.tsx       video
    ├── RoiOverlay.tsx        zonas calibrables
    ├── CardSlot.tsx          botón de carta
    ├── CardPicker.tsx        selector de 2 toques
    ├── TableInputs.tsx       bote, apuesta, stack, rivales
    └── DecisionPanel.tsx     resultado
```

## Fases

1. Esqueleto (hecho)
2. Motor: evaluador, equity, odds, rangos, con tests
3. Visión: captura, zonas, reconocimiento
4. Interfaz completa
5. Service worker para uso sin conexión y despliegue en Vercel

Los archivos marcados `Pendiente (fase N)` aún no tienen lógica.
