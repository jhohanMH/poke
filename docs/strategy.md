# Motor estratégico

Vive en `src/strategy/` y corre en su propio worker. Responde a una pregunta: con lo que se ve y lo que se supone, ¿qué jugada gana más de media, por cuánto y qué la cambiaría?

**No da frecuencias GTO universales.** Resuelve un juego concreto: estos rangos supuestos, estos tamaños y este stack. Y si la solución no es fiable en un punto, no da la cifra.

## Quién decide qué

| Pieza | Hace | No hace |
| --- | --- | --- |
| `engine/` (Rust → WebAssembly) | Resuelve el juego y da frecuencias y EV | Opinar |
| `src/solver/verdict.ts` | Decide qué cifra se enseña y cuál no | Calcular ni redactar |
| `src/strategy/analyse-spot.ts` | Rangos, bloqueadores, umbrales, respuestas del rival | Corregir el EV |
| `src/strategy/voice.ts` | Contarlo con palabras | Añadir ningún número |

En la app no hay ningún modelo de lenguaje. La redacción es código: recibe la cifra o la abstención ya decidida.

## Pasos de un análisis

1. **Rangos de partida.** Salen de las tablas preflop (`docs/preflop.md`) si recogen lo que pasó, o se escriben. Siempre visibles y editables.
2. **Releer la línea** (`read-line.ts`). En cada calle se resuelve el juego con los rangos que quedaban. Cada acción vista multiplica el peso de cada mano por la frecuencia con la que el equilibrio la juega así. Un 2 % de las acciones se da por fuera de guion.
3. **Resolver la decisión**, con los importes exactos que se han apostado.
4. **Filtrar** (`verdict.ts`): cada jugada sale con cifra o con el motivo de no tenerla.
5. **Umbrales.** Si el rival se retira más o menos que en la solución, el EV de apostar cambia en línea recta. De ahí sale la frecuencia exacta en la que otra jugada pasa a ser mejor.
6. **Tendencias** (`tendencies.ts`). Lo visto del rival no mueve ningún EV. Dice con qué probabilidad ya ha pasado de ese umbral. Con un 80 % o más y al menos 3 decisiones suyas vistas, se cambia de jugada, sin cifra.
7. **Explicarlo.**

## Cuándo se calla

| Motivo | Regla | Por qué |
| --- | --- | --- |
| La jugada casi no se usa | El equilibrio llega a ella menos de un 10 % en turn y river o un 20 % en el flop; si esta mano no la usa, un 15 % en el turn y un 20 % en las demás | El equilibrio no fija ahí una respuesta única: dos soluciones igual de buenas dan números distintos |
| No se ha asentado | Lo que se mueve el EV al final del cálculo, o entre dos formas de medirlo, más una parte del error global, pasa del 0,35 % del bote en el river, 0,5 % en el turn o 0,65 % en el flop | Aún no es un resultado. Si el cálculo se corta por tiempo, el turn pide un 0,2 % y las otras calles no dan cifra |
| Es frágil | En el river, resuelto dos veces por caminos distintos, cambia más de un 0,5 % del bote | Hay varias soluciones igual de buenas en las que esa mano vale distinto |
| Rango muy corto | A un rango le quedan menos de 60 manos antes del river: casi solo botes de 4-bet | Se sabe qué hace el conjunto de los AK, no cada uno |
| Vale varios botes | Más de 1 bote en el flop, 2 en el turn o 1,5 en el river | El veredicto es claro; cuánto se cobra depende de detalles que bailan |
| La línea no existe | Alguna acción se hace menos de un 5 % | Los rangos que salen de ella valen poco. Por debajo del 2 % tampoco se sugiere jugada |
| Hay premios y no llega para pagar | La equity queda por debajo de la que pide el ICM en el river | La solución está en fichas: se corrige la jugada, no la cifra |

Sin cifra quedan el rango, la mesa, los bloqueadores, el precio exacto y la equity contra el rango supuesto. Se presentan como lo que son: una guía, no un veredicto.

## Motor

`engine/`, en Rust y sin dependencias. El mismo código calcula las referencias en el ordenador y corre en el móvil.

- **CFR con descuento** sobre rangos de hasta 1326 combinaciones, con eliminación exacta de cartas.
- **Carriles:** en cada mesa completa se resuelven a la vez todas las líneas de apuestas, porque comparten el orden de las manos. Es lo que hace posible el flop.
- **Turn y river:** todas las cartas, cada mano por separado.
- **Flop:** todas las cartas de turn y 16 de river por cada una. El reparto del bote sin apuestas se calcula con las 48; la muestra solo estima lo que añaden las apuestas, y se corrige según las veces que cada mano acaba en cada franja de fuerza. En el river las manos se juntan en 128 grupos, ordenadas por fuerza y por lo que bloquean.
- **Varios workers:** cada uno lleva unas cartas; en cada media vuelta suman resultados. No necesita memoria compartida.

- **Temblor que se apaga:** al principio un 2 % de cada decisión se juega al azar, y va bajando hasta casi nada. Muchas situaciones tienen infinitos equilibrios igual de buenos en los que una misma mano vale cosas distintas; el temblor deja en pie el que también juega bien donde casi nadie llega. Con él, el river pasó de 261 cifras fuera de tolerancia a ninguna con las mismas vueltas, y el turn necesita la mitad.

El calendario de descuento importa más de lo que parece. Varias combinaciones convergían antes, pero a mitad del cálculo el error de algunas situaciones se disparaba de golpe. La elegida no lo hace en ninguna de las doce probadas.

## Primero la jugada, después la cifra

Una cifra con garantía necesita todas las manos y muchas vueltas. Saber qué jugada es mejor, no. Por eso se contesta dos veces:

1. **Veredicto rápido**, sin cifra. Presupuesto: 1,5 s desde el toque.
2. **La cuenta completa**, en el mismo sitio. Si confirma la jugada, añade la cifra; si otra vale lo mismo, mantiene la que ya había dicho; si gana otra, avisa de que cambia.

Lo que hace posible el primero es agrupar manos (`src/solver/thin.ts`). El coste crece con el cuadrado de las manos de cada rango, y en una mesa sin color a la vista las doce combinaciones de A9 de distinto palo se juegan igual. Queda una por grupo, con el peso de todas (en el river no, porque ahí decide lo que bloquea cada una); la mía va siempre aparte, y las del rival que mis cartas hacen imposibles se quitan antes. Un botón contra ciega grande pasa de 900 y 790 manos a unas 250.

| Calle | Veredicto rápido | Cuenta completa |
| --- | --- | --- |
| Flop | 60 vueltas, manos agrupadas: 0,8 a 1,0 s | 250 vueltas: 10 a 25 s en un bote resubido o contra un puesto temprano; 50 a 70 s con los rangos más anchos |
| Turn | 60 vueltas, manos agrupadas: 0,3 a 0,5 s | 400 vueltas: 4 a 7 s |
| River | 300 vueltas, todas las manos: 0,3 a 0,4 s | 1.600, dos veces: 3 s |

Medido en Chromium, desde el toque hasta la pantalla, con 4 núcleos de un Xeon a 2,1 GHz y el cruce más caro (botón contra ciega grande con 40 ciegas). Dejando un solo núcleo para todo el navegador, el veredicto rápido tarda entre 1,2 y 1,9 s en el flop y menos de 1,4 en el resto: si no caben las 60 vueltas se dan menos, hasta un mínimo de 20. Lo que cuesta hacerle caso se mide en cada compilación (`docs/validation.md`). **Falta medir en Android.** Si pasa de 1,5 s, la app lo dice en pantalla.

Al pasar de calle no se vuelve a resolver la anterior: se reutiliza su solución si recoge lo que se jugó.

## Validación

Ver `docs/validation.md`. Cada compilación compara lo que enseñaría la app con soluciones exactas y falla si algo se aparta más de un 2 % del bote.

## Premios (ICM)

Malmuth-Harville exacto hasta 12 jugadores (`icm.ts`). Se usa para saber qué equity hace falta al pagar. El EV después del flop va siempre en fichas.

## All-in o fold con toda la mesa

`gto/table-push-fold.ts`: de 2 a 9 jugadores, ante y premios, por juego ficticio. Se resuelve en el dispositivo (6 jugadores, 0,5 s; 9 jugadores, 1,2 s).

## Partida contra un rival

`session.ts` reparte manos inventadas desde el turn. El rival juega la solución inclinada por tendencias ocultas que cambian con probabilidad 10 % por mano. Una tendencia mueve la **frecuencia global**, que es lo observable: las manos dudosas cambian primero. Lo aprendido sale solo de lo que hace; las cartas que no se habrían enseñado se muestran para estudiar y no cuentan.

## Límites

- Solo mano a mano después del flop. Con más rivales no hay solución y no se da cifra.
- Pocos tamaños: uno o dos para el rival y las calles futuras, hasta tres para mi decisión.
- Los EV miden el juego que se ha planteado. Si los rangos supuestos están mal, el número es exacto para otra partida.
