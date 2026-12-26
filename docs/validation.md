# Validación del EV

`npm run validate` resuelve cada situación de `validation/spots.json` igual que la app, con el mismo binario, y compara **todas** las cifras que enseñaría (cada mano, en cada decisión de la calle) con una solución exacta. `npm run build` empieza por ahí: si una sola cifra se aparta más de un **2 % del bote**, o si seguir un veredicto con cifra cuesta más que eso, no hay compilación.

| | Situaciones | Cifras comprobadas | Desviación media | Máxima | Decisiones con cifra | Lo que más cuesta seguir un veredicto |
| --- | --- | --- | --- | --- | --- | --- |
| Flop | 26 | 16.966 | 0,21 % | 1,81 % | 62 % | 0,15 % |
| Turn | 25 | 37.253 | 0,10 % | 1,62 % | 78 % | 1,27 % |
| River | 25 | 31.029 | 0,04 % | 1,62 % | 89 % | 0,41 % |
| **Todas** | 76 | 85.248 | 0,10 % | 1,81 % | 76 % | 1,27 % |
| Solo las de examen | 9 | 9.908 | 0,07 % | 1,27 % | 86 % | 1,27 % |
| Turn cortado por tiempo | 50 | 6.052 | 0,08 % | 1,86 % | 10 % | 0,63 % |

Desviación en fracción del bote que hay al decidir. «Decisiones con cifra» cuenta cada decisión por las veces que aparece jugando el equilibrio. Detalle por situación en `validation/report.json`.

**Sin ninguna cifra:** `turn-a5s5`, `turn-q83t-4bet`, `turn-994k-corto`, `flop-ak4-4bet`, `turn-k92a-4bet`, `flop-qj4-4bet`. Son botes con menos de 60 manos en un rango. En el resto, lo que se calla son sobre todo líneas y jugadas que el equilibrio casi no usa.

## El veredicto rápido

La primera respuesta no lleva cifra, pero sí recomienda una jugada. También se examina: en cuatro decisiones de cada situación, elegidas según lo que aparecen jugando el equilibrio, se pide el veredicto como lo pide la app (mi mano exacta y, antes del river, las demás agrupadas) y se mira en la solución exacta cuánto cuesta hacerle caso.

| | Decisiones | Cuesta de media | Cuesta más del 2 % del bote en |
| --- | --- | --- | --- |
| Flop | 104 | 0,032 % del bote | 0 % |
| Turn | 100 | 0,119 % | 2 % |
| River | 100 | 0,000 % | 0 % |
| Flop con las vueltas mínimas, como en un móvil lento | 104 | 0,084 % | 1 % |

En el river no se agrupan manos: al probarlo costaba más del 2 % en 4 de cada 100 decisiones, porque ahí decide lo que bloquea cada una.

La compilación falla si de media cuesta más de un 0,2 % del bote o si pasa del 2 % en más del 3 % de las decisiones.

## De dónde salen las referencias

`scripts/make-references.mts` las calcula con el motor nativo: todas las cartas, cada mano por separado, sin muestra ni grupos, y entre 3 y 30 veces más vueltas de las que da la app. Se guarda el EV de cada mano, no los rangos de nadie.

Una referencia se acepta por dos motivos comprobables, no porque lo diga otro programa:

1. **Error medido.** Se calcula cuánto ganaría la mejor respuesta contra cada estrategia. En el equilibrio exacto es cero; aquí se exige menos de un 0,025 % del bote.
2. **Estabilidad.** Al doblar las vueltas, menos del 2 % de las cifras cambia más de un 0,3 % del bote. Medido en trece situaciones; con rangos muy cortos no se cumple, y por eso ahí no se da cifra.

Además, `tests/solver.test.ts` contrasta el motor con una segunda implementación independiente, en TypeScript (`tests/reference-solver.ts`), en river, turn y un flop entero, y con el juego polarizado, cuya solución se conoce con lápiz y papel.

No se ha contrastado con un solver comercial ni ajeno. Las referencias dicen que la cuenta está bien hecha **para los rangos, tamaños y stacks de cada situación**; no que esos rangos sean los de nadie.

## Ajuste y examen

Los límites que deciden cuándo se enseña una cifra se fijaron con las situaciones marcadas `tuned`. Las demás se añadieron después, sin tocar nada a la vista del resultado. Hicieron falta seis tandas. Las cinco primeras encontraron fallos; cada vez se buscó la causa, se corrigió y se trajeron situaciones nuevas. En la sexta, nueve situaciones, ninguna cifra completa se salió; después solo se endureció el límite del turn cortado por tiempo. Lo que enseñaron:

- **Un error medio pequeño no basta.** Con un 0,004 % de error global, una mano suelta de un rango de 47 combinaciones fallaba un 2,4 % del bote.
- **La referencia también puede fallar.** Las primeras se movían hasta un 1,9 % al afinarlas. Se rehicieron con entre 2 y 8 veces más vueltas.
- **Hay cifras que no existen.** En T♦T♣9♠J♥2♣, dos soluciones igual de perfectas daban a una misma mano cifras separadas por un 5 % del bote. De ahí el temblor que se apaga, la doble resolución del river y la abstención con rangos muy cortos.
- **Una alternativa publicada, peor aquí.** La variante predictiva de CFR daba de 2 a 3 veces más error por mano con las mismas vueltas.

## Añadir situaciones

Se escriben en `validation/spots.json` sin `tuned` y se ejecuta:

```
cargo build --release --manifest-path engine/Cargo.toml
npx tsx scripts/make-references.mts
npm run validate -- --write
```

Si cambian los tamaños de `src/solver/menus.ts`, hay que borrar `validation/exact/` y rehacerlas todas.
