# Motor matemático

Hay dos motores. El de equity y evaluación, en TypeScript, es este documento. El que resuelve decisiones después del flop es `engine/`, en Rust, y está en `docs/strategy.md`.

Medido con `npm run bench` en un Xeon a 2,1 GHz con Node 22. Lo medido en un móvil real está en `docs/architecture.md`.

## Evaluador

| Opción | Tablas | Resultado |
| --- | --- | --- |
| Las 21 combinaciones, sin tablas | 0 | 0,06 M/s; se usa solo como juez en las pruebas |
| Suma de claves con tabla comprimida (**elegida**) | 327 KB | 100 a 190 M/s; prepara las tablas en unos 60 ms |
| Tabla 2+2 | unos 130 MB (publicado) | Descartada por memoria en móvil |

Las claves son las de SKPokerEval. PokerHandEvaluator (Apache-2.0, unos 100 KB) y OMPEval (ISC, 200 KB) usan la misma idea en C++; no se copió su código.

Correcto por enumeración: las 133.784.560 manos de 7 cartas dan las frecuencias conocidas de cada categoría (`bench/full-enum.ts`, también en CI).

## TypeScript frente a Rust y WebAssembly

Mismo algoritmo, percentil 50 en ms:

| Tarea | TypeScript | WASM | WASM SIMD |
| --- | --- | --- | --- |
| 10.000 iteraciones, 1 rival | 1,4 | 0,3 | 0,4 |
| 10.000 iteraciones, 8 rivales | 5,9 | 1,3 | 1,6 |
| Flop exacto, 1.070.190 repartos | 25 | 4,9 | 5,0 |

**Decisión para la equity: TypeScript.** Cumple el límite de 40 ms con holgura. SIMD no aporta: WebAssembly no puede consultar tablas en paralelo.
**Cuándo cambiar:** si el flop exacto supera 100 ms (p95) en un Android real. El prototipo está en `bench/wasm/`.

**Decisión para el solver: Rust y WebAssembly con SIMD.** Aquí el trabajo es sumar y multiplicar columnas de números, que SIMD hace de cuatro en cuatro. En TypeScript, un flop con todas las cartas de turn costaba unos 50 s y se resolvía con una muestra que fallaba hasta un 10 % del bote. La CSP añade `'wasm-unsafe-eval'`, que solo permite compilar WebAssembly: ni `eval` ni conexiones. El binario (unos 325 KB) va dentro del código, en `src/solver/engine-binary.ts`; `npm run engine` lo regenera y CI comprueba que corresponde a `engine/`.

Dónde se va el tiempo de una vuelta en el flop, medido con el motor en un solo hilo: entre la mitad y dos tercios, en recorrer los rivers; casi todo el resto, en repartir cada bote según la equity de cada mano, que es multiplicar una matriz de hasta 1.214 por 914 manos por el alcance del rival en cada línea. Ese reparto se hace con enteros de 16 bits y por franjas: ocho productos por instrucción y la matriz se trae de memoria una sola vez. Con decimales y a saltos, cada vuelta tardaba entre un 20 y un 45 % más.

## Equity

- Un rival con flop, turn o river: enumeración exacta, también con rangos ponderados.
- Preflop o varios rivales: Monte Carlo por lotes, mínimo 10.000 iteraciones. Para al llegar a 0,2 puntos de error estándar, a 200.000 iteraciones o a 40 ms.
- Con varios rangos, un choque de cartas descarta el reparto entero. Repetir solo a un rival sesgaría el resultado.

## Rangos

- **All-in o fold mano a mano:** equilibrio calculado aquí por juego ficticio, explotable en menos de 0,0002 ciegas respecto a la matriz de equity estimada (100.000 repartos por enfrentamiento). A 10 ciegas: 58,3 % de all-in y 37,3 % de pago. Contrastado con 15 umbrales de [HoldemResources](https://www.holdemresources.net/hune). Solo vale para ese juego: dos jugadores, sin ante ni ICM.
- **Mejor porcentaje y rango escrito:** parámetros para suponer rivales. No son GTO.
- **Abrir, pagar, resubir y defender:** nueve mesas de 8 jugadores resueltas aquí; ver `docs/preflop.md`. No se copió ningún conjunto público: los que hay con licencia abierta no traen un solver comprobable detrás.
