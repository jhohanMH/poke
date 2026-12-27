# Tablas preflop

`src/gto/data/preflop/` guarda nueve mesas de 8 jugadores resueltas aquí: torneo con 100, 60, 40, 30, 20, 15 y 10 ciegas, y cash con 100 y 50. Cada una recoge abrir, pagar en frío, resubir, defender las ciegas, responder a una resubida y a una cuarta apuesta, desde todos los puestos. No se han copiado de ninguna fuente.

## Cómo se calculan

Es un juego preflop entero resuelto con el mismo tipo de algoritmo que las jugadas postflop (`engine/src/preflop.rs`), con las 169 clases de mano y eliminación de cartas entre cada pareja de jugadores.

El problema de cualquier tabla preflop es cuánto vale un bote que llega al flop. Aquí se mide:

1. Se resuelve el preflop con una primera idea de lo que cobra cada mano.
2. De ahí salen los rangos con los que se llega a cada cruce: botón contra ciega grande, resubida de la ciega pequeña contra CO…
3. Cada cruce se juega de verdad: el solver postflop resuelve una muestra de flops con esos rangos, ese bote y ese stack, y se anota cuánto cobra cada clase respecto a su equity.
4. Se vuelve al paso 1 con esas medidas, hasta que los rangos dejan de moverse.
5. Al final, la frecuencia se reparte entre las jugadas que valen casi lo mismo (menos de un 1,5 % del bote). Pagar o resubir con ases vale a menudo igual hasta la centésima; sin este paso el cálculo elegía una de las dos al azar y la tabla decía «siempre» o «nunca» donde la respuesta es «da igual».

Porcentaje de manos que entran si nadie lo ha hecho, y cómo responden las ciegas al botón:

| Mesa | UTG | UTG+1 | LJ | HJ | CO | Botón | Ciega pequeña | Grande ante el botón | Pequeña ante el botón |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Torneo 100 | 18 | 20 | 26 | 31 | 41 | 57 | completa 83, sube 5 | paga 64, sube 16 | paga 15, sube 17 |
| Torneo 60 | 16 | 18 | 22 | 27 | 36 | 54 | completa 68, sube 17 | paga 63, sube 18 | paga 8, sube 21 |
| Torneo 40 | 16 | 19 | 23 | 29 | 38 | 52 | completa 56, sube 31 | paga 73, sube 19 | paga 17, sube 17 |
| Torneo 30 | 21 | 23 | 26 | 32 | 38 | 50 | completa 59, sube 28 | paga 53, sube 24 | paga 6, sube 22 |
| Torneo 20 | 19 | 21 | 23 | 26 | 33 | 44 | completa 50, sube 37 | paga 57, sube 25 | paga 4, sube 26 |
| Torneo 15 | 17 | 19 | 21 | 25 | 31 | 40 | completa 36, sube 45 | paga 58, sube 23 | paga 7, sube 24 |
| Torneo 10 | 17 | 19 | 23 | 28 | 34 | 42 | completa 19, sube 61 | paga 39, sube 28 | paga 4, sube 26 |
| Cash 100 | 13 | 15 | 19 | 24 | 32 | 45 | completa 52, sube 20 | paga 45, sube 13 | paga 3, sube 15 |
| Cash 50 | 13 | 15 | 18 | 23 | 28 | 44 | completa 52, sube 16 | paga 43, sube 15 | paga 7, sube 13 |

## Lo que se supone

| Supuesto | Por qué |
| --- | --- |
| Torneo con ante de 1/8 de ciega por jugador; cash sin ante ni comisión | Lo medido en las grabaciones de BCPoker. La comisión de cash cambia por mesa: con ella se juega algo más cerrado |
| Se abre a 2,3 ciegas con 100; 2,2 con 60; 2,1 con 40 y 30; 2 con menos; 2,5 en cash | Un solo tamaño por stack. Con 20 ciegas o menos también se puede ir all-in |
| Resubida a 3 veces en posición y 4 fuera; cuarta apuesta a 2,2 y 2,5 veces | Un tamaño cada una; desde un 40 % del stack, all-in |
| Una cuarta apuesta solo la paga quien hizo la resubida | Si pudiera adelantarse otro, quien resubió tendría que tirar hasta los ases, porque al flop no llegan tres |
| Solo completa la ciega pequeña | Nadie más entra pagando |
| Tres jugadores como mucho en el bote, y solo si la ciega grande paga detrás de otro o hay un all-in | Ese bote no tiene solución: se reparte con las equities por parejas. Es la única parte que no sale de resolver el juego |
| Los puestos que se juegan igual comparten medidas: medios (LJ y HJ) y primeros (UTG y UTG+1) | Multiplica por tres los flops por cruce |

## Cuánto fallan

Dentro del juego planteado, muy poco: en ninguna tabla ganaría nadie más de 0,012 ciegas por mano cambiando de estrategia, y casi todo eso es el precio de repartir entre lo que vale lo mismo. Lo que tiene ruido es la medida de los flops. Para saber cuánto, dos tablas se calcularon dos veces con flops distintos. Seguir una, si la otra tuviera razón, cuesta de media:

| Decisión | 20 ciegas | 100 ciegas |
| --- | --- | --- |
| Entrar el primero | 0,002 ciegas | 0,005 |
| Ante una subida | 0,004 | 0,030 |
| Ante una resubida, o una subida y un pago | 0,004 | 0,041 |
| Ante una cuarta apuesta | 0,042 | **0,66** |

De ahí salen tres reglas de la app:

- Una diferencia de menos de 0,15 ciegas no cuenta como error; de menos de 0,3 si se juega con más de 45.
- Ante una cuarta apuesta con más de 45 ciegas se enseña qué se hace, pero **sin cifra**.
- Lo que hace menos del 1 % de las manos en un puesto tampoco lleva cifra: si casi nadie lo hace, no está definido cómo contestan los demás.

Lo que hubo que corregir por el camino, por si alguien toca esto:

- **Pocas vueltas inflan las manos fuertes.** Con 30 por flop, los ases cobraban un 12 % de más en algún cruce y nadie resubía a UTG. Con entre 35 y 80, según lo ancho que sea el rango, la diferencia con una solución fina baja al 1-2 %.
- **Una muestra de flops favorece por azar a unas manos y no a sus vecinas.** Cada medida se acerca a la de las manos parecidas, tanto más cuanto menos fiable sea. Quita alrededor de un tercio del ruido, comprobado contra 240 flops.
- **Con rangos anchos se agrupan las manos que se juegan igual en cada flop.** Ocho veces más rápido, y el reparto cambia menos de dos centésimas, cuando el azar de los flops lo mueve entre cinco y diez.

**Contraste externo.** No hay ninguna fuente que se pueda verificar. La única comparable que encontré, los [cuadernos de QuintAce](https://quintace-external.github.io/articles/ad-hoc/books/book-3/) para seis jugadores con 100 ciegas, sin ante ni comisión, abre un 17, 23, 28 y 43 % desde UTG hasta el botón. Los mismos puestos de la tabla de cash a 100 abren un 19, 24, 32 y 45 %. No se ha usado para ajustar nada.

## Premios (ICM)

«Mi mesa» resuelve en el dispositivo una mesa con los stacks y los premios que se escriban: el mismo juego, con cada final convertido en dinero por Malmuth-Harville (unos 6 s con ocho jugadores en un Xeon a 2,1 GHz). Lo que cobra cada mano después del flop sale de la tabla con el stack más parecido y no cuenta los premios.

La misma pieza sirve para las grabaciones: si nadie se parece a la mesa que se jugó, por una subida de cinco ciegas o un stack intermedio, se resuelve esa mesa y se le exige el doble de diferencia para llamar error a algo. Si alguien entró pagando, el juego no lo recoge y esa decisión va sin cifra.

En un torneo con más mesas no se conocen todos los stacks. Para eso está «Presión»: cuánto pesa una ficha perdida por cada ganada. Los tres valores que se ofrecen son supuestos redondos.

## Repetir el cálculo

```
cargo build --release --manifest-path engine/Cargo.toml
npx tsx scripts/make-preflop.mts            # todas; una hora y media con 4 núcleos
npx tsx scripts/make-preflop.mts torneo-40  # una
```

No saldrán las mismas décimas. Aparte del ruido, las medidas guardadas se hicieron en varias tandas mientras se corregía el método, y las de botes con cuarta apuesta, antes de limitar quién puede pagarla.
