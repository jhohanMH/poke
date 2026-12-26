# Motor estratégico

Vive en `src/strategy/` y corre en su propio worker. Responde a una pregunta: con lo que se ve y lo que se supone, ¿qué jugada gana más de media, por cuánto y qué la cambiaría?

**No da frecuencias GTO.** Resuelve un equilibrio aproximado de un árbol concreto, con rangos supuestos y pocos tamaños, y lo dice en pantalla.

## Pasos de un análisis

1. **Rangos de partida.** Los escribe el usuario: porcentajes del orden preflop o manos concretas. Son un supuesto visible.
2. **Releer la línea** (`read-line.ts`). En cada calle se resuelve el subjuego con los rangos que quedaban. Cada acción vista multiplica el peso de cada mano por la probabilidad de haberla jugado así.
3. **Modelo del rival** (`play-tree.ts`, `policy.ts`). Parte del equilibrio y le añade imprecisión: lo que vale casi lo mismo se confunde, conservando la frecuencia total de cada acción.
4. **Tendencias** (`tendencies.ts`). Cuatro: se retira, sube, farolea y apuesta lo bueno. No son etiquetas, son distribuciones de probabilidad que se actualizan con cada acción por la regla de Bayes, exacta sobre una rejilla. En cada mano se aflojan un poco por si ha cambiado.
5. **Comparar jugadas** (`analyse-spot.ts`). Cada opción se evalúa contra 32 versiones del rival compatibles con lo visto (16 en el flop). Sale el EV medio y el intervalo que cubre 8 de cada 10.
6. **Elegir** con umbral. Se parte de la mejor jugada contra un desconocido. Se cambia si la alternativa gana en al menos 8 de cada 10 versiones, hay 3 decisiones suyas vistas y la ventaja viene de lo observado, no del modelo.
7. **Explicarlo** (`voice.ts`). Cada frase sale de un número del análisis; si el número no cambia nada, la frase no aparece.

## Supuestos

Todos en `assumptions.ts`. Son el punto de partida, no estadísticas de nadie.

| Supuesto | Valor |
| --- | --- |
| Diferencia de EV que el rival confunde, al leer lo que ya hizo | 5 % del bote |
| La misma, al predecir lo que hará | 2 % del bote |
| Cuánto puede separarse un desconocido de la referencia | 0,8 en logit: un 50 % queda entre 17 % y 83 % en 19 de 20 |
| Probabilidad de que cambie de juego en cada mano | 2 % |
| Umbral para cambiar de plan | 80 % y 3 decisiones vistas |
| Acción rara | Menos del 5 % en la referencia: no se construye nada fino sobre ella |

Una tendencia mueve la **frecuencia global**, que es lo observable. Las manos dudosas cambian primero y las claras casi no se mueven.

## Solver

CFR con descuento sobre rangos de hasta 1326 combinaciones, con eliminación exacta de cartas. El river y el turn recorren todas las cartas. Medido con `bench/solver.ts` en un Xeon a 2,1 GHz; **falta medir en Android**.

| Calle | Iteraciones en la app | Tiempo | Lo que ganaría quien conociera la estrategia |
| --- | --- | --- | --- |
| River | 150 | 60 a 100 ms | menos del 0,1 % del bote |
| Turn | 45 | 0,9 a 1,2 s | 0,5 % del bote |
| Flop | 30 por muestra, 3 muestras | 7 a 10 s | 2 % del bote en su árbol reducido |

Un 0,1 % de cada mano toma caminos que no le convienen, a propósito: así se aprende también a jugar donde casi nadie llega, que es donde acaba quien se equivoca.

**El flop es el punto débil.** Con las 47 cartas de turn y 20 de river tarda unos 50 s por decisión, demasiado para un móvil. La app usa 6 cartas de turn y 4 de river por muestra, agrupadas por lo que hacen con mi mano, y promedia tres muestras. Comparación en EV (bote de 6):

| Mesa y mano | Pasar | Apostar 2 | Apostar 4,5 |
| --- | --- | --- | --- |
| K♥9♥4♠, A♥5♥ | 5,79 (5,98) | 6,90 (7,54) | 6,92 (7,34) |
| K♥9♥4♠, K♦J♠ | 7,09 (7,36) | 7,70 (8,35) | 7,79 (8,33) |
| K♥9♥4♠, 7♣7♦ | 3,26 (3,24) | 2,85 (2,84) | 3,00 (2,97) |
| J♥10♥4♠, 9♣8♣ | 4,23 (4,02) | 4,85 (4,70) | 4,95 (4,98) |
| 8♦5♣2♠, A♣Q♦ | 4,99 (4,89) | 5,26 (5,53) | 5,25 (5,29) |

Entre paréntesis, con 47 y 20 cartas (`bench/flop-sample.mts`). En las cinco se mantiene si conviene apostar o pasar; el EV se desvía hasta 0,65, un 11 % del bote. Por eso el flop enseña siempre su error. Si el móvil es lento y solo da tiempo a una muestra, se supone un 15 %.

## Premios (ICM)

Malmuth-Harville exacto hasta 12 jugadores (`icm.ts`). Las fichas se convierten en premio esperado solo para mí: el rival se resuelve en fichas. En una burbuja él también debería cerrarse, así que el resultado es prudente pero no exacto.

## All-in o fold con toda la mesa

`gto/table-push-fold.ts`: de 2 a 9 jugadores, ante y premios, por juego ficticio. Se resuelve en el dispositivo (6 jugadores, 0,5 s; 9 jugadores, 1,2 s). Mano a mano reproduce la solución ya contrastada. Es solo ESE juego: sin limps, subidas menores ni un tercer jugador en el bote.

## Partida contra un rival

`session.ts` reparte manos inventadas desde el turn. El rival juega el modelo anterior con tendencias ocultas que cambian con probabilidad 10 % por mano. Lo aprendido sale solo de lo que hace; las cartas que no se habrían enseñado se muestran para estudiar y no cuentan.

Comprobado en 12 partidas simuladas de 20 manos, con las 26 tendencias que no cambiaron durante la partida: si el rival se apartaba claramente de lo normal, la lectura acertó el sentido en 12 de 13 casos. El intervalo del 80 % contuvo el valor real en 18 de 26 (69 %): se queda corto con los rivales más extremos.

## Límites

- Solo mano a mano después del flop. Con más rivales queda la equity.
- Un tamaño de subida por calle y sin resubidas.
- El rival de referencia no se adapta a mí.
- Cero comisión.
