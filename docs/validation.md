# Validación del EV

`npm run validate` resuelve cada situación de `validation/spots.json` igual que la app, con el mismo binario, y compara **todas** las cifras que enseñaría (cada mano, en cada decisión de la calle) con una solución exacta. `npm run build` empieza por ahí: si una sola cifra se aparta más de un **2 % del bote**, o si seguir un veredicto con cifra cuesta más que eso, no hay compilación.

La cuenta da lo mismo, bit a bit, en cualquier equipo y la repartan los workers que la repartan, así que lo examinado aquí es exactamente lo que calcula el móvil. Por eso el informe lleva la huella de todo lo que decide el resultado (motor, menús, límites, situaciones, soluciones exactas y el propio arnés). Si algo de eso cambia, el build repite el examen entero; si no, lo da por hecho. CI lo pasa una vez por cada huella nueva y exige que salga el mismo informe, cifra a cifra.

| | Situaciones | Cifras comprobadas | Desviación media | Máxima | Decisiones con cifra | Lo que más cuesta seguir un veredicto |
| --- | --- | --- | --- | --- | --- | --- |
| Flop | 38 | 45.872 | 0,12 % | 1,53 % | 73 % | 0,40 % |
| Turn | 30 | 48.203 | 0,07 % | 1,38 % | 78 % | 1,27 % |
| River | 30 | 40.859 | 0,04 % | 1,17 % | 86 % | 0,41 % |
| **Todas** | 98 | 134.934 | 0,08 % | 1,53 % | 79 % | 1,27 % |
| Solo las de examen | 15 | 19.227 | 0,06 % | 1,17 % | 82 % | 1,27 % |

Desviación en fracción del bote que hay al decidir. «Decisiones con cifra» cuenta cada decisión por las veces que aparece jugando el equilibrio. Detalle por situación en `validation/report.json`.

**Sin ninguna cifra:** `turn-a5s5`, `turn-q83t-4bet`, `turn-994k-corto`, `flop-ak4-4bet`, `turn-k92a-4bet`, `flop-qj4-4bet`. Son botes con menos de 60 manos en un rango. En el resto, lo que se calla son sobre todo líneas y jugadas que el equilibrio casi no usa.

## El veredicto rápido

La primera respuesta no lleva cifra, pero sí recomienda una jugada. También se examina: en cuatro decisiones de cada situación, elegidas según lo que aparecen jugando el equilibrio, se pide el veredicto como lo pide la app (mi mano exacta y, antes del river, las demás agrupadas) y se mira en la solución exacta cuánto cuesta hacerle caso.

| | Decisiones | Cuesta de media | Cuesta más del 2 % del bote en |
| --- | --- | --- | --- |
| Flop | 152 | 0,032 % del bote | 0,0 % |
| Turn | 120 | 0,118 % | 1,7 % |
| River | 120 | 0,000 % | 0,0 % |
| Flop con las vueltas mínimas, como en un móvil lento | 152 | 0,082 % | 1,3 % |

En el river no se agrupan manos: al probarlo costaba más del 2 % en 4 de cada 100 decisiones, porque ahí decide lo que bloquea cada una.

La compilación falla si de media cuesta más de un 0,2 % del bote o si pasa del 2 % en más del 3 % de las decisiones.

## De dónde salen las referencias

`scripts/make-references.mts` las calcula con el motor nativo: todas las cartas, cada mano por separado, sin muestra ni grupos, y entre 3 y 30 veces más vueltas de las que da la app. Se guarda el EV de cada mano, no los rangos de nadie.

Una referencia se acepta por dos motivos comprobables, no porque lo diga otro programa:

1. **Error medido.** Se calcula cuánto ganaría la mejor respuesta contra cada estrategia. En el equilibrio exacto es cero; aquí se exige menos de un 0,025 % del bote.
2. **Estabilidad.** Al doblar las vueltas, menos del 2 % de las cifras cambia más de un 0,3 % del bote. Medido en trece situaciones; con rangos muy cortos no se cumple, y por eso ahí no se da cifra.

Además, `tests/solver.test.ts` contrasta el motor con una segunda implementación independiente, en TypeScript (`tests/reference-solver.ts`), en river, turn y un flop entero, y con el juego polarizado, cuya solución se conoce con lápiz y papel.

El flop de la app no es esa cuenta, sino una más ligera: entre 13 y 20 rivers por turn y 256 grupos. Los límites se fijaron resolviendo cada flop difícil con dos sorteos de rivers distintos, para no depender de que el que usa la app saliera bueno.

No se ha contrastado con un solver comercial ni ajeno. Las referencias dicen que la cuenta está bien hecha **para los rangos, tamaños y stacks de cada situación**; no que esos rangos sean los de nadie.

## Ajuste y examen

Los límites que deciden cuándo se enseña una cifra se fijaron con las situaciones marcadas `tuned`. Las demás se añadieron después, sin tocar nada a la vista del resultado. Cada vez que una tanda nueva encuentra un fallo se busca la causa, se corrige, y esa tanda pasa a ser de ajuste. Van nueve.

Las seis primeras usaban rangos escritos a mano. La séptima, con los rangos de las tablas preflop, que son mucho más anchos, destapó casi todo lo que sigue, y la octava, el resto. La novena es la de examen: otros seis cruces, con las mesas sorteadas. Lo que han enseñado:

- **Aprobar por poco es suspender en otro sitio.** El flop pasaba con un máximo del 1,81 %. Bastó sumar en otro orden, como hace un móvil con otro número de núcleos, para que cinco cifras se fueran al 2,3 %. Por eso ahora la cuenta es idéntica en todas partes, y los límites se fijan para que las de ajuste se queden lejos del 2 %.
- **Agrupar manos tuerce siempre hacia el mismo lado.** Con 128 grupos en el river, un proyecto de color salía un 2 % por encima de lo que vale; ni el triple de rivers ni el doble de vueltas lo arreglaban. Las manos de un grupo aprendían pesando por el rango inicial, y no por las que de verdad llegan por esa línea.
- **Una carta por rango no es una muestra justa.** A cada mano le tocaba o no su carta según el palo sorteado, su turn se aprovechaba de esa suerte, y unas dobles parejas salían un 2,9 % de más. De ahí las clases de river, que cubren sin azar todo lo que no completa color.
- **Un error pequeño puede estar todo en un rincón.** Las peores cifras se concentraban en decisiones a las que se llega poco. El límite reparte el error global según lo que se llega.
- **Lo que una mano no hace nunca vale lo que diga el rival.** El equilibrio solo asegura que no es mejor. Esas cifras piden que el resto del rango use la jugada al menos una de cada cuatro veces.
- **Un error medio pequeño no basta.** Con un 0,004 % de error global, una mano suelta de un rango de 47 combinaciones fallaba un 2,4 % del bote.
- **La referencia también puede fallar.** Las primeras se movían hasta un 1,9 % al afinarlas. Se rehicieron con entre 2 y 8 veces más vueltas.
- **Hay cifras que no existen.** En T♦T♣9♠J♥2♣, dos soluciones igual de perfectas daban a una misma mano cifras separadas por un 5 % del bote. Lo mismo pasa en K♣J♣T♣Q♣ con jugadas que una mano no usa nunca. De ahí el temblor que se apaga, la doble resolución del river, la abstención con rangos muy cortos y que una jugada sin usar pida más llegada.
- **Una alternativa publicada, peor aquí.** La variante predictiva de CFR daba de 2 a 3 veces más error por mano con las mismas vueltas.

## Añadir situaciones

Se escriben en `validation/spots.json` sin `tuned` y se ejecuta:

```
cargo build --release --manifest-path engine/Cargo.toml
npx tsx scripts/make-references.mts
npm run validate -- --write
```

Los rangos de las tablas se copian dentro del archivo: así una tabla nueva no invalida las soluciones ya hechas. Un flop ancho pide hasta 6 GB de memoria y 10 minutos.

Si cambian los tamaños de `src/solver/menus.ts`, hay que borrar `validation/exact/` y rehacerlas todas.
