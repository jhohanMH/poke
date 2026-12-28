@AGENTS.md

# ApexPoker Vision

PWA móvil para entrenar decisiones, revisar grabaciones terminadas y calcular equity y EV. Todo ocurre en el dispositivo.

Stack: Next.js 16 (App Router, exportación estática), React 19 con React Compiler, TypeScript estricto, Tailwind CSS 4, Web Workers, motor en Rust compilado a WebAssembly, Vercel.

## Comandos

- `npm run dev`: desarrollo (la cámara exige HTTPS o `localhost`; para probar en el móvil, `npm run dev -- --experimental-https`)
- `npm run build`: exige el EV validado y genera `out/`. **Falla si una sola cifra se aparta más de un 2 % del bote.** Si el motor, los menús, los límites o las situaciones han cambiado desde `validation/report.json`, repite el examen (unos 25 minutos con 4 núcleos; en Vercel no cabría en su límite de 45). Para compilar sin validar mientras se trabaja: `npx next build && node scripts/precache.mjs`
- `npm run validate -- --write`: pasa el arnés entero y guarda el informe con su huella. **Obligatorio antes de subir un cambio en `src/solver/` o `engine/`.** Con nombres de situaciones, solo esas
- `npm run engine`: recompila `engine/` y actualiza `src/solver/engine-binary.ts`. Necesita Rust
- `npm run typecheck`, `npm run lint`, `npm test`: deben pasar antes de cada commit
- `npm run test:browser`: integración en Chromium; necesita `npm run build` antes y FFmpeg
- `npm run bench`: rendimiento del motor
- `npx tsx scripts/make-preflop.mts [id]`: rehace las tablas preflop (más de una hora todas). Necesita `cargo build --release` en `engine/`
- Evaluar grabaciones y regenerar plantillas: ver `research/bcpoker/recordings.md`

## Reglas estrictas

1. **Cero llamadas externas en ejecución.** Ni APIs de IA, ni analítica, ni fuentes o scripts remotos. `output: "export"` elimina el servidor y la CSP de `vercel.json` (`connect-src 'self'`) bloquea el resto. No relajar ninguna de las dos.
2. **Visión por zonas.** En Android, 47 zonas calibrables por diseño a un máximo de 8 FPS. Las siete cartas se complementan con doce importes, diez botones de reparto y nueve dorsos. Además hay globo, ciegas, acciones y dos asientos laterales alternativos de cuatro plazas. La configuración automática usa ciegas y stack. Bote y pago se leen desde el flop. Por debajo del 90 % en bote o pago se retira el veredicto hasta tener una lectura válida o una corrección.
3. **Fallback táctil instantáneo.** Cada carta es un botón grande que abre un selector: 1 toque para rango, 1 para palo. Una carta fijada a mano manda sobre la visión hasta que el usuario la libere.
4. **Matemática en worker.** Evaluador, equity, pot odds, SPR y rangos corren en `engine.worker.ts`; tendencias y explicaciones, en `strategy.worker.ts`, que reparte el solver entre varios `solver.worker.ts`. Nunca en el hilo principal.
5. **El hilo principal solo pinta.** Prohibido `getImageData` fuera de un worker.
6. **El EV sale de una solución o no sale.** Prohibido rellenar un hueco con una estimación: si `src/solver/verdict.ts` niega la cifra, se dice por qué y se razona con rangos, mesa y bloqueadores. La redacción (`voice.ts`) nunca calcula.
7. **Sin arnés en verde no hay versión.** No subir la tolerancia ni quitar una situación porque falle. Quien cambie motor, menús o límites añade situaciones nuevas sin `tuned` y las examina.

## Decisiones de arquitectura

- **Workers:** `vision`, `engine` y `strategy` son independientes: un fotograma lento no retrasa un cálculo ni al revés. `strategy` abre hasta cuatro `solver`, que se reparten las cartas según lo rápido que va cada uno y suman resultados en cada media vuelta. Para cancelar un análisis se apaga su worker.
- **Grabaciones:** WebCodecs dentro del worker → mosaico de 896x224 con las 7 cartas, el bote y el stack, a 10 lecturas por segundo, y otro de 342x981 con los asientos, a 5.
- **Acciones de la mesa:** salen de lo que baja cada montón, no del texto de las etiquetas. Los «pasar» se deducen del orden de turnos. Si algo no cuadra se anota en `problems` y no se ofrece analizar esa mano.
- **Dos respuestas:** primero la jugada, sin cifra, en menos de 1,5 s; después la cuenta completa en el mismo sitio. La primera agrupa las manos que se juegan igual (`solver/thin.ts`) y deja la mía aparte; nunca da cifras. Si otra jugada vale lo mismo no se cambia lo dicho; si gana, se avisa.
- **Tablas preflop:** resueltas aquí, con el reparto de cada bote medido por el solver postflop en una muestra de flops. Método, supuestos y ruido en `docs/preflop.md`. Dan los rangos con los que empieza una jugada y el EV de cada decisión preflop.
- **Fugas** (`src/leaks/`): cada decisión juzgada guarda su tipo y el EV que costó; sin cifra no suma. Solo en `localStorage`: no entra en el diagnóstico y solo sale si el usuario exporta su registro. La demostración no se anota.
- **Error u opción** (`leaks/second.ts`): una jugada que cuesta menos del 3 % del bote es una segunda opción; más, un error. Es la única definición: la usan Entrenar, el registro y Fugas. Sin cifra fiable no se compara. El modo en vivo no enseña la segunda opción.
- **Sesiones** (`src/sessions/`): avisos a los 90 y 150 minutos, tope de 3 horas y propuesta de parar a las 2 entradas perdidas, contados desde la hora de inicio. Lo jugado y lo recomendado se guardan al revisar la grabación, que se une a su sesión por la hora del archivo. Detalle en `docs/sessions.md`.
- **Confianza por carta:** parte de los fotogramas en los que se leyó esa carta, con la regla de Laplace. Por debajo del 90 % se marca, y la mano no se analiza hasta que el usuario la confirme. Una carta tapada no es un hueco vacío.
- **Estrategia:** la cifra sale de la solución. Lo visto del rival no mueve ningún EV: dice con qué probabilidad ya pasó del umbral en el que otra jugada es mejor. Supuestos en `src/strategy/assumptions.ts`. Detalle en `docs/strategy.md`.
- **Solver:** CFR con descuento en Rust, todas las líneas de river a la vez por carriles SIMD, y temblor que se apaga para elegir el equilibrio robusto. Validación en `docs/validation.md`.
- **La misma cuenta en todas partes:** el resultado es idéntico, bit a bit, con cualquier número de workers y cualquier reparto. Lo garantiza que cada carta aporte enteros (`Solver::open`). No meter nada que lo rompa, como instrucciones SIMD relajadas o sumas en coma flotante entre workers: el arnés dejaría de examinar lo que calcula el móvil.
- **Explicaciones:** cada frase sale de un número del análisis. Primera persona, sin tono de manual ni relleno; `tests/voice.test.ts` lo vigila.
- **Lo que no se integra** se anota con su motivo en `docs/proposals.md`.
- **Cámara (pendiente):** `requestVideoFrameCallback` → `createImageBitmap` → transferencia al worker. Como máximo un fotograma en vuelo.
- **Coordenadas:** las zonas se guardan normalizadas (0..1) respecto al fotograma, no a la pantalla.
- **Estabilidad:** una detección se publica tras varios fotogramas coincidentes. Dos zonas nunca pueden mostrar la misma carta.
- **Equity:** enumeración exacta cuando el espacio cabe en el presupuesto (river y turn contra un rival); si no, Monte Carlo con al menos 10.000 iteraciones. Siempre se informa el error estándar.
- **Obsolescencia:** cada petición lleva un `id` creciente y la UI ignora respuestas antiguas.
- **Cartas:** enteros 0..51 (`rango * 4 + palo`), definidos en `src/shared/cards.ts`.
- **Bucles críticos:** arrays tipados preasignados, sin crear objetos por iteración.
- **BCPoker.** La antigua regla 6 que prohibía la ayuda en vivo queda revocada. El APK lee recortes de la pantalla con MediaProjection y muestra el veredicto en una barra flotante nativa. También se pueden analizar grabaciones de manos terminadas. Ver `docs/android.md`, `docs/proposals.md` y `research/bcpoker/`.
- **Lectura dudosa = rechazo.** Es mejor no leer que leer otra carta u otro importe. El palo se lee dos veces y ambas deben coincidir.
- **Equity en TypeScript, solver en WebAssembly:** datos en `docs/engine.md`. La CSP añade `'wasm-unsafe-eval'`, que solo permite compilar WebAssembly. Plataforma en `docs/architecture.md`.
- **Decodificación directa** (`decode.ts`): mediabunny abre el archivo, pero en Android su decodificador copia enteros los sesenta fotogramas de cada segundo. Aquí cada uno se dibuja **dentro del aviso en que sale** o se suelta: guardarlo para después trae de vuelta un fallo de Chrome que cambia su imagen. La biblioteca queda de reserva para archivos raros.
- **Lectura de píxeles por tres vías** (WebGL sin pararse a esperar, lienzo en la GPU y lienzo en memoria): en un Galaxy A56, WebGL tarda 12 ms por fotograma y el lienzo, 92. `recording.ts` las compara con los tres primeros fotogramas y elige la mejor del dispositivo, siempre que dé los colores de la CPU: antes acertar que correr. Si el navegador quita la GPU o el decodificador, se retoma en el fotograma perdido.
- **Lo que no cambia no se relee** (`memo.ts`): los mismos píxeles dan la misma lectura. Quien lea una zona nueva debe declarar entera la parte del mosaico que mira.
- **Diagnóstico** (`src/diagnostics/`): el JSON exportado no lleva cartas, importes, nombres de archivo ni direcciones. `sanitise` quita dominios y parámetros, porque la URL de Vercel puede incluir un permiso de acceso.
- **Demostración:** `src/demo/scenario.ts` es la verdad y `scripts/make-demo.mts` la dibuja. Tras cambiar una, regenerar la otra. No usa grabaciones reales.
- **Android:** PWA instalable desde Chrome, no APK. Motivos en `docs/architecture.md`.
- **Service worker:** guarda la versión completa generada por `scripts/precache.mjs`. Debe devolver respuestas nuevas, porque los workers leen parámetros de su URL.

## Datos

- Los videos, mosaicos y recortes no se suben nunca. Tampoco nombres de jugadores ni saldos, ni las decisiones guardadas del usuario.
- Las manos con `"split": "val"` en `evidence/recordings.json` no se usan para ajustar plantillas ni umbrales.
- Las mesas de `tests/synthetic.ts` detectan regresiones; no miden precisión real.

## Presupuestos (medir en un móvil real, no suponer)

| Tramo | Límite |
| --- | --- |
| Lectura de un fotograma (cartas, importes y, uno de cada dos, asientos) | 15 ms |
| Equity, 10.000 iteraciones | 40 ms |
| Qué jugada es mejor, en flop, turn o river, desde el toque | 1,5 s; si se pasa, se dice en pantalla |
| La cifra, para estudiar | River 5 s, turn 15 s; el flop, de medio minuto a dos minutos según lo anchos que sean los rangos |
| Toque manual → decisión en pantalla | 100 ms |
| Vista de cámara | 60 FPS |

La detección por cámara suma además los fotogramas de votación: a 15 FPS, cada uno añade unos 67 ms.

## Honestidad de los resultados

- Las tablas preflop salen de `scripts/make-preflop.mts` y de ningún otro sitio. Los demás rangos citan su fuente en `preflop-ranges.ts`. No inventar frecuencias ni llamarlas GTO sin un solver detrás.
- Postflop se resuelve un juego concreto: rangos supuestos y pocos tamaños. Eso no es GTO universal y la UI no debe decir que lo es.
- Toda cifra lleva el margen que se comprueba en cada compilación: el 2 % del bote. Lo que no llega a eso va sin cifra.

## Árbol de archivos

```
src/
├── app/                      páginas, manifiesto, iconos, tokens de color
├── shared/                   cards.ts, codificación de cartas y zonas; saved-list.ts, listas guardadas en el dispositivo
├── worker/
│   ├── engine.worker.ts      entrada; atiende solo la última petición
│   ├── analyse.ts            petición completa, sin DOM
│   ├── evaluator.ts          evaluador de 7 cartas
│   ├── equity.ts, rng.ts     exacta o Monte Carlo
│   ├── odds.ts               pot odds, SPR, EV
│   └── protocol.ts, client.ts
├── solver/
│   ├── engine-binary.ts      motor compilado de engine/; no editar
│   ├── engine.ts, solve.ts   llamadas al motor, reparto entre workers y duda de cada cifra
│   ├── situation.ts          lo que se resuelve y lo que devuelve, en el formato del motor
│   ├── menus.ts, effort.ts   tamaños y vueltas; cambiarlos obliga a rehacer las referencias
│   ├── verdict.ts            qué cifra se enseña y por qué se calla otra
│   ├── thin.ts               agrupa manos para el veredicto rápido
│   └── thinker.ts, arms.ts, solver.worker.ts
├── strategy/
│   ├── strategy.worker.ts    entrada; protocol.ts y client.ts
│   ├── read-line.ts          relee la línea y estrecha los rangos
│   ├── analyse-spot.ts       jugadas, umbrales, bloqueadores
│   ├── tendencies.ts         lo que se cree del rival y su evidencia
│   ├── policy.ts, rival.ts   cómo una tendencia mueve una frecuencia
│   ├── voice.ts              razonamiento en primera persona y auditoría
│   ├── plan.ts               qué hacer en la calle según lo que haga él, para el modo en vivo
│   ├── session.ts            partida contra un rival que cambia
│   ├── icm.ts, spot.ts       premios, y formato de una decisión
│   └── matchup.ts, hand-reading.ts, texture.ts, line.ts, betting.ts, ranges.ts, assumptions.ts, benchmark.ts
├── vision/
│   ├── vision.worker.ts      entrada del análisis de grabaciones
│   ├── recording.ts          archivo de video → mosaicos, por la vía más rápida del dispositivo
│   ├── decode.ts             fotogramas pedidos, entregados en el instante en que salen del decodificador
│   ├── gl-reader.ts          mosaicos con WebGL, sin pararse a esperar los píxeles
│   ├── memo.ts               no volver a leer una zona cuyos píxeles no han cambiado
│   ├── atlas.ts, glyph.ts    mosaico, manchas de tinta y plantillas
│   ├── card-reader.ts        rango, palo y atenuado
│   ├── amount-reader.ts      bote y stack
│   ├── stabilizer.ts         votación temporal
│   ├── hand-tracker.ts       lecturas → manos
│   ├── seats.ts              fichas, botón, dorsos, etiqueta y cartas de cada asiento
│   ├── table-line.ts         cambios de cada asiento → acciones, puestos y ganador
│   ├── decisions.ts          decisiones propias listas para analizar
│   ├── recording-analyzer.ts une todo lo anterior
│   ├── profiles/             zonas y plantillas por cliente
│   ├── camera.ts             pendiente
│   └── protocol.ts, client.ts
├── diagnostics/              medidas, capacidades, prueba completa e informe JSON
├── demo/scenario.ts          sesión inventada y su puntuación
├── gto/
│   ├── hand-index.ts         169 manos iniciales
│   ├── range-parser.ts       "22+, A2s+, KTo+"
│   ├── preflop-ranges.ts     push/fold y porcentajes, con fuente
│   ├── table-push-fold.ts    all-in o fold de 2 a 9 jugadores con ante y premios
│   ├── preflop-tables.ts     formato de las tablas, rangos tras una línea y llegada al flop
│   ├── preflop-data.ts       carga de data/preflop/*.json, una por stack
│   ├── preflop-solver.ts     mi mesa, con mis stacks y premios, en el dispositivo
│   ├── preflop-video.ts      decisiones preflop de una grabación frente a la tabla
│   └── decision.ts           EV de pagar
├── leaks/                    decisiones juzgadas, segunda opción, informe de fugas y registro local
├── sessions/                 reloj, límites y avisos de una partida; registro con sus decisiones y exportación
└── components/               calculadora, grabaciones, diagnóstico; strategy/ análisis y rival; preflop/ tablas y práctica; live/ modo en vivo; leaks/ fugas; session/ sesión, registro y mis manos
engine/                       solver en Rust; preflop.rs la mesa preflop; bin/ referencias y tablas preflop
validation/                   situaciones, soluciones exactas e informe del arnés
scripts/                      validar EV y su huella (lib/seal.ts), referencias, tablas preflop, push/fold, plantillas, evaluación, precache, HTML portátil
bench/                        rendimiento del motor de equity
tests/                        unitarias; browser/ usa Chromium; reference-solver.ts contrasta el motor
```

## Estado (26-12-2026)

| Fase | Estado |
| --- | --- |
| 1. Esqueleto | Hecha |
| 2. Motor | Hecha y medida en un Galaxy A56 |
| 3. Visión de grabaciones | Hecha para la app Android en vertical 1080x2340, con asientos, acciones y confianza por carta |
| 3b. Visión por cámara de cartas físicas | Pendiente: `camera.ts`, `CameraStage.tsx`, `RoiOverlay.tsx` |
| 4. Interfaz | Hecha, salvo la cámara |
| 5. Sin conexión | Hecha |
| 5b. Vercel | Proyecto `apexpoker-vision`, protegido con inicio de sesión; cada push genera una vista previa |
| 6. Primera prueba en un móvil | Hecha el 26-12-2026 en un Galaxy A56 5G (`docs/architecture.md`): el solver cumple y da lo mismo que aquí, bit a bit. El video pasó de 0,72 a 3,85 veces el tiempo real al cambiar la lectura. Falta medir allí una grabación real, la cámara y la app instalada |
| 7. Razonamiento estratégico | Hecho mano a mano, con EV validado al 2 % del bote o abstención |
| 8. Preflop, modo en vivo y fugas | Hecho: nueve tablas, mesa propia con ICM, veredicto en menos de 1,5 s, también en el móvil, y registro de fugas |
| 9. Sesiones | Hechas: registro con lo recomendado y lo jugado, segunda opción y control de sesión. Falta ver en el móvil el acceso directo y el aviso con otra app delante |

Otros pendientes: baraja de 4 colores, PLO y 6+, otras proporciones de pantalla, botes de tres o más después del flop, comisión en las tablas de cash.

## Entrenamiento de decisiones y revisión
- «Contra un rival» y «Jugada completa» usan `src/strategy/`; las 24 decisiones siguen en `src/coach/` con su cálculo exacto por rango.
- La sección Entrenar alterna dos supuestos por mano. En la repetición se puede mezclar el orden. Los ejemplos de `src/coach/spots.ts` son inventados. Ante un all-in se compara pagar con retirarse. Tras un check en el river se compara pasar detrás con dos tamaños frente a un rival que solo paga o se retira.
- El motor evalúa los rangos condicionados a las cartas visibles en un worker. Los valores son medias de fichas para las hipótesis del ejercicio. No modelan comisión, ICM ni subidas posteriores.
- Al importar una grabación se exige confirmar los supuestos antes de mostrar EV. Ningún precio posterior se usa para rellenar un dato ausente. El stack observado es el propio.
- En el informe, readAndAnalyseMs y processMs se calculan por fotograma antes de resumir. No incluyen estabilización ni el tiempo hasta dibujar una decisión.
- Para probar sin servidor, tras npm ci y npm run build ejecuta `node scripts/portable.mjs`. El HTML autocontenido en build/ incluye solo los videos ficticios. La PWA sigue en out/. No subir el HTML compilado ni los videos del usuario.
