# Atlas de la interfaz

| Archivo | Qué es |
| --- | --- |
| `bcpoker-torneo-8.json` | Freeroll, 8 puestos (`v1`) |
| `bcpoker-cash-6.json` | Cash en dólares, 6 puestos (`v2`) |
| `bcpoker-cash-4.json` | Cash de cuatro puestos filmado desde otro móvil (`v3`) |
| `estados.md`, `ambiguedades.md` | Qué aparece y cuándo; qué engaña |
| `frames/` | Cada caja dibujada en sus tres fotogramas de respaldo, con nombres y avatares difuminados |
| `extractor.ts`, `probar.mts`, `verdad.json` | Extractor, prueba y 88 fotogramas anotados a ojo |

Además del esquema pedido, cada caja lleva `evidencia` (sus tres fotogramas) y, si se repite por puesto, `asiento`. `extra` reúne cajas que no estaban en la lista y hacen falta para narrar. `no_legible` dice qué no se puede leer y por qué.

## Alcance

- Esta sección compara las capturas directas v1 y v2. La grabación externa v3 se documenta aparte al final.
- **Los dos comparten esqueleto:** `pot`, botones, `hero_stack`, `hero_cards`, `board_N` y las filas de arriba y abajo están en el mismo píxel. Cambian el número de puestos y la altura de la fila alta, y por eso son dos archivos.
- **El fallo descrito (bote en y≈740, importe a pagar en y≈1485) no ocurre en ninguno de los dos.** Aquí están en y≈922 y y≈1852. Esas medidas son de otro diseño, que este atlas **no cubre**.
- Que torneo sea siempre 8 y cash siempre 6 es una coincidencia de estos videos, no una regla. El extractor decide por las placas de fichas, no por el modo.

## Diferencias con el perfil actual (`src/vision/profiles/bcpoker-mobile.ts`)

| Elemento | Perfil actual | Atlas | Fotogramas |
| --- | --- | --- | --- |
| `pot`, `hero_stack`, `hero_cards`, `board_N` | Correctos en los dos diseños | Sin cambios | v1@168, v1@630, v2@203 |
| Asientos | Una lista que mezcla las filas y 761 y y 802 | Una lista por diseño, con el asiento numerado | v1@168 (761), v2@98 (802) |
| `call`, `arrow` | No existen | 687,1783,138,138, con estado | v1@168, v1@196, v2@98 |
| `raise` | No existe | 471,1768,138,138 | v1@168, v1@672, v2@175 |
| `bet_seat_D` | No existe; se deduce de lo que baja cada montón | 160x48 junto a cada asiento | v1@434, v2@28 |
| `clock` | No existe | 56x46 sobre el avatar | v1@140, v2@70 |
| `blinds_text`, `ante_text` | No existen | 320,998,440,44 y 380,998,320,44 | v1@168, v2@98 |
| `dealer_button` de cada asiento | Zona a la altura de la placa | 56x56, una por puesto observado | v1@75, v1@322, v2@42 |

## Resultados de v1 y v2

```
npx tsx research/layout-atlas/probar.mts v1=torneo.mp4 v2=cash.mp4 v3=otra.mp4
```

| Elemento | Aciertos | Vacíos bien | Rechazos | Errores |
| --- | --- | --- | --- | --- |
| pot | 62 | 0 | 5 | 0 |
| hero_stack | 66 | 1 | 0 | 0 |
| seat_stack_1 | 66 | 0 | 0 | 0 |
| seat_stack_2 | 40 | 26 | 0 | 0 |
| seat_stack_3 | 51 | 16 | 0 | 0 |
| seat_stack_4 | 64 | 2 | 1 | 0 |
| seat_stack_5 | 64 | 3 | 0 | 0 |
| seat_stack_6 | 39 | 0 | 0 | 0 |
| seat_stack_7 | 39 | 0 | 0 | 0 |
| bet_seat_0 | 18 | 49 | 0 | 0 |
| bet_seat_1 | 22 | 45 | 0 | 0 |
| bet_seat_2 | 12 | 27 | 0 | 0 |
| bet_seat_3 | 10 | 57 | 0 | 0 |
| bet_seat_4 | 18 | 49 | 0 | 0 |
| bet_seat_5 | 24 | 43 | 0 | 0 |
| bet_seat_6 | 16 | 23 | 0 | 0 |
| bet_seat_7 | 18 | 21 | 0 | 0 |
| dealer_button | 67 | 0 | 0 | 0 |
| call | 11 | 56 | 0 | 0 |
| arrow | 15 | 51 | 1 | 0 |
| raise | 11 | 56 | 0 | 0 |
| clock | 44 | 341 | 0 | 0 |
| hero_cards | 96 | 38 | 0 | 0 |
| board_1 | 25 | 42 | 0 | 0 |
| board_2 | 25 | 42 | 0 | 0 |
| board_3 | 25 | 42 | 0 | 0 |
| board_4 | 15 | 52 | 0 | 0 |
| board_5 | 8 | 58 | 0 | 0 |
| blinds_text | 67 | 0 | 0 | 0 |
| ante_text | 39 | 0 | 0 | 0 |
| **Total** | 1077 | 1140 | 7 | 0 |

Rechazos:

- v1@249 seat_stack_4: es 0, lee null
- v1@252 pot: es 29380, lee null
- v1@364 pot: es 10680, lee null
- v1@492 arrow: es arrow gris_preseleccion, lee null
- v1@672 pot: es 105840, lee null
- v2@175 pot: es 4.32, lee null
- v2@196 pot: es 0.34, lee null

De los 67 fotogramas, 26 son de examen: se anotaron antes de pasarles el extractor. En ellos no hubo lecturas falsas. La única que salió fue el «27» de v2@175, de los otros 41, y está corregida.

**Videos enteros, a dos lecturas por segundo**, antes de las dos últimas correcciones (lobby y cuenta atrás):

| Comprobación | Resultado |
| --- | --- |
| Diseño reconocido | En todos los fotogramas anotados |
| Cartas frente a las 14 manos ya anotadas | 5.468 bien, **1 falsa** (v1@262.0, flop apilado) |
| Total = recogido + apuestas | 505 comprobados: 405 cuadran, 94 difieren porque hay bote lateral y 6 no cuadran: 5 con fichas en movimiento y 1 porque mi comprobación recortaba el número recogido |
| Sin comprobar así | En el resto no se leyó uno de los dos números |
| Fuera de la mesa | Un «3» suelto en el lobby, corregido |

## Límites

- Un solo móvil, 1080x2340, en español, con el tema que se ve en los videos.
- Lee **un fotograma cada vez**. Para hablar en voz alta falta exigir que cada dato se mantenga (0,5 s): sin eso, el flop apilado puede dar una carta falsa.
- La verdad la anotó quien escribió el extractor; nadie más la ha revisado.

## Cámara externa v3

20261227_113805.mp4 dura 76,43 s. Tras la rotación de FFmpeg se escala a 1080 × 2340. El mapa tiene como referencia el segundo 29. Las posiciones cambian con el encuadre, no deben trasladarse a MediaProjection. La detección usa el fondo cálido externo, el tapete verde y el contraste local de las placas. Los votos de los otros dos diseños permanecen independientes.

Las 21 anotaciones de f04573b preceden a la prueba. Nueve se reservaron para examen. En v3@29 la caja [618,1680,112,160] contiene la flecha para pasar. En v3@74 el centro se desplaza hacia (700,1840) y la leyenda en [626,1910,148,60] es «Igualar». El pago de 0,03 se deduce de 0,05 menos 0,02. No se da por leído. Se exige el botón rojo opuesto y se comprueba la anchura del texto para discriminar la flecha. Es una heurística para esta toma en español.

| Muestra | Aciertos | Vacíos correctos | Rechazos | Falsos |
| --- | ---: | ---: | ---: | ---: |
| v1 + v2 | 1077 | 1140 | 7 | 0 |
| v3 | 43 | 220 | 262 | 0 |

En v3 se cuentan 20 diseños correctos, 10 flechas, 9 repartidores y 4 stacks del asiento superior. En el segundo 62 la placa superior muestra «Pareja» y no se reconoce el diseño. Los campos sin lector también puntúan como rechazos si están presentes. Quedan pendientes las cartas, el total, los importes a pagar y apostados, las ciegas, los relojes y las placas laterales. El cero de falsos solo describe esta muestra. La cobertura de cámara externa es insuficiente para reconstruir la mano. Este extractor de investigación no forma parte del APK.

### Revisión temporal de diciembre de 2026

El método original de fotograma único sigue disponible para reproducir las anotaciones. Para vídeo continuo usar una instancia de `StableExtractor` por grabación y llamar a `read(px, ms)` con los tiempos de presentación en milisegundos. `raw` sirve para comparar. `table` y `confirmed` exigen 500 ms de coincidencia por dato. Un salto superior a 250 ms reinicia la confirmación. Los relojes o las animaciones breves pueden no llegar a publicarse.

Desde la raíz se ejecutan estas comprobaciones.

```sh
npx tsx research/layout-atlas/probar.mts v1=torneo.mp4 v2=cash.mp4 v3=camara.mp4
npx tsx research/layout-atlas/flops.mts torneo.mp4 cash.mp4
npx tsx research/layout-atlas/extras.mts torneo.mp4 cash.mp4
```

La prueba de flops usa 51 fotogramas por transición a 30 fps. Las referencias visuales se anotaron 1,4 segundos después del inicio. En las 12 transiciones se observan 5 o 6 cuadros erróneos sin filtrar y cero publicados tras la espera. Confirmar las tres cartas tarda entre 1067 y 1100 ms desde la primera carta en movimiento.

La prueba de extras usa 12 imágenes de v1 y v2, con 42 valores visibles y 54 ausencias o rechazos esperados. Distingue retirada gris o activa, cinco importes habilitados, bote recogido y un lateral aislado. Dos laterales cortados en v1@448 quedan sin importe. Los ejemplos también se usaron para calibrar. Las cajas adicionales de la cámara externa quedan fuera de esta prueba. El atlas se ejecuta fuera de la APK y no pulsa botones.
