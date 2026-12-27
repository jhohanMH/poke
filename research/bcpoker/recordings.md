# Análisis de las dos grabaciones propias

Grabadas el 25-12-2026 en Android 17 con la app en español (es-MX). Los videos no están en el repositorio. Aquí no se citan nombres de jugadores ni saldos.

| | v1 | v2 |
| --- | --- | --- |
| Contenido | Torneo gratuito NLHE de 8, con ciegas de 100/200 a 400/800 | Mesa de cash NLHE 0,02/0,05 |
| Duración | 13:09 | 4:09 |
| Imagen | 1080x2340, H.264, 10,5 Mb/s | 1080x2340, H.264, 6,8 Mb/s |
| Fotogramas | 48.496, cadencia variable, 61,4 de media | 15.273, 61,3 de media |
| SHA-256 | `18b5be5e…786730` | `106e2a60…369bb6` |

Hashes completos y verdad de referencia en `evidence/recordings.json`. Revisión: un fotograma cada 5 s en v1 y cada 3 s en v2, más 35 a resolución nativa y todas las lecturas a 10 por segundo.

## Cronología

| Video | Tiempo | Observado |
| --- | --- | --- |
| v1 | 0:00-0:50 | Arranque, lobby, menú lateral, lista de torneos, ficha del torneo |
| v1 | 0:55-1:54 | Mesa como espectador: "Esperando la siguiente mano" |
| v1 | 1:57-12:32 | 11 manos con cartas propias |
| v1 | 11:25 | Cortina de notificaciones de Android sobre la mesa |
| v1 | 12:35-12:44 | Ventana de eliminación con la mano final; menú de mesa |
| v1 | 12:50-13:09 | Lobby y ficha con "Has sido eliminado" |
| v2 | 0:00-0:03 | Lobby y ventana de entrada a la mesa |
| v2 | 0:06-1:22 | Sentado, en espera |
| v2 | 1:24-3:46 | 2 manos; ventana de recompra en 3:48 |
| v2 | 3:54-4:09 | Menú de mesa |

## Hallazgos (observados)

| Hallazgo | Tiempo |
| --- | --- |
| Tablero y cartas propias en posición fija, idéntica en torneo y cash | v1 2:55, v2 1:45 |
| Tipografía C; J, Q y K llevan pinta grande, sin figura | v1 6:35, v2 3:21 |
| Dos colores: rojo 177,23,38 y negro sobre papel 235 | v1 3:10 |
| Carta que no forma parte de la jugada: papel baja a unos 135, conserva posición | v1 3:10 |
| Borde dorado en las cartas de la jugada; puede coincidir con atenuado | v1 4:30, v2 2:33 |
| Tras retirarse, las cartas propias siguen visibles y atenuadas | v1 4:25 |
| El flop sale apilado: la 3.ª carta cubre el hueco 1 unos 0,2 s y luego se abren | v1 2:53 |
| Las cartas propias llegan de dorso y giran | v1 4:34 |
| Sin showdown puede aparecer un dorso en la carta siguiente | v1 3:25 |
| All-in: se muestran cartas, probabilidad y cartas que ayudan | v1 1:45 |
| Aviso "Alguien está all-in" tapa el bote total | v1 4:40 |
| Emojis animados tapan asientos, no cartas | v1 8:40-9:15 |
| Bote total en amarillo; bote principal y secundarios en blanco | v1 4:25 |
| Importes: `9,975`, `10.65K`, `$0.52` | v1 1:15, v2 1:45 |
| Tamaños en BB preflop y en fracción del bote después | v1 2:00, 2:45 |
| "Código de imparcialidad" al empezar la mano | v1 7:35 |

### Asientos (observados)

Medidas en píxeles de 1080x2340, respecto al centro de la placa de fichas.

| Elemento | Dónde |
| --- | --- |
| Placa de fichas, 160x48, mismo tipo de letra en todos los asientos | Columnas x=94 y x=987; arriba, 540,535; la mía, 540,2009 |
| Filas en mesa de 8 | y = 761, 1148, 1534 |
| Filas en mesa de 6 | y = 802, 1534 |
| Botón «D» amarillo | A 108 hacia el centro de la mesa; el mío, a la izquierda |
| Dorsos: papel claro con dibujo verde lima | A 66 hacia el centro y 63 por encima. Desaparecen al retirarse |
| Etiqueta de acción | 217 por encima: verde (pasar, igualar) o roja (apostar, subir) |
| Cartas enseñadas, 78x110 | Dos, sobre el retrato; se oscurece la que no juega |
| Orden de actuación | Sentido de las agujas del reloj en pantalla |
| Fichas de 10.000 o más | Redondeadas a 10 (`12.01K`) |

El color de los dorsos cambia según quién reduzca la imagen: FFmpeg los deja crema y Chromium casi blancos. Por eso se exigen papel y verde lima por separado.

**Deducido, no observado:** que la posición fija se mantenga en móviles con otra proporción.

## Riesgos de lectura y respuesta

| Situación | Respuesta del código |
| --- | --- |
| Flop apilado | La carta debe mantenerse 250 ms |
| Giro, dorso o carta en movimiento | Se exige papel neutro en ambos bordes |
| Atenuada o con borde | Umbral relativo al papel de cada carta |
| Texto tapado o cortado | Se rechaza el importe |
| Cortina o ventana encima | La mano se retoma si vuelve en 20 s con las mismas cartas |
| Ventana final con cartas | Está fuera de las zonas de lectura |
| Emoji o aviso sobre una carta | Cuenta como carta sin leer, no como hueco vacío: baja su confianza o se marca |
| Emoji o aviso sobre un asiento | Las cartas de un rival solo cuentan como retiradas si no vuelven a verse |
| Etiqueta de «pasar» no vista | Se deduce del orden de turnos |
| Importe redondeado | Se ajusta con el bote cuando este es exacto |
| Algo no cuadra | Se anota el problema y no se ofrece analizar la mano |

## Contraste con la investigación en Internet

| Aspecto | Fuentes públicas | Grabaciones |
| --- | --- | --- |
| Mesa vertical, 8 asientos | Coincide (I1, I4) | Confirmado |
| "10" y no "T" | Coincide | Confirmado |
| Tipografía C | abr. y nov. 2026 | Confirmada en dic. 2026 |
| Figuras en J, Q, K | Sí (I1 a I5) | **No**: solo pinta grande |
| Cartas propias solapadas | Escritorio (I3) | No en móvil |
| Reforma del centro de eventos | Noticia del 6-8-2026 (R8) | Compatible: "Centro de eventos" en el menú |
| Baraja de 4 colores | Declarada (R7) | Sin observar |

Sigue faltando evidencia de: baraja de 4 colores, PLO y 6+, historial "Hands Details" en móvil, repetición de manos, otras proporciones de pantalla y número de versión de la app.

## Resultados

Plantillas aprendidas solo con v1 hasta 8:09 (y el símbolo `$`, tomado de v2 antes de la primera mano propia). El resto se reservó.

| Medida | Desarrollo | Reservadas |
| --- | --- | --- |
| Cartas en fotogramas anotados | 116/116 | 184/184 |
| Falsos positivos en huecos vacíos | 0/87 | 0/96 |
| Importes correctos | 33/34, 1 rechazado | 32/32 |
| Lecturas sueltas erróneas a 10 por segundo | 12 de 10.566 | 9 de 16.790 |
| Manos reconstruidas sin error | 8/8 | 6/6 |

Las 21 lecturas sueltas erróneas son el flop apilado; el estabilizador las elimina todas.

Con las manos reservadas y el video reducido hasta 360 px de ancho no hubo ninguna carta ni importe erróneo, solo rechazos (`benchmarks/robustness-results.json`).

### Confianza por carta

Cada carta lleva la parte de los fotogramas en los que se leyó igual, con la regla de sucesión de Laplace: (coincidencias + 1) / (fotogramas con carta + 2). Por debajo del 90 % se marca como dudosa y la mano no se analiza hasta confirmarla con un toque.

| Medida | Desarrollo | Reservadas |
| --- | --- | --- |
| Cartas bien leídas | 48/48 | 37/37 |
| Marcadas como dudosas sin necesidad | 0 | 2, tapadas en parte por la ventana de eliminación |
| Confianza más baja | 95 % | 74 % |
| Tapadas a propósito: marcadas / perdidas en silencio | 48 / 0 | 37 / 0 |

La segunda parte tapa con un círculo opaco el índice de una zona durante todo el video, zona por zona. Antes de este cambio, una carta tapada se tomaba por un hueco vacío y desaparecía sin avisar. El umbral que separa las dos cosas (30 % de la zona con papel de carta) se fijó con las manos de desarrollo: con carta nunca baja del 65 % y sin ella no llega al 15 %.

Estropeando a propósito las cartas anotadas (menos resolución, ruido, luz, zona desplazada), 5.200 lecturas aceptadas salieron todas correctas. El riesgo de este lector no es confundir una carta, sino no verla: por eso se vigila eso.

### Mesa y acciones

De las 14 manos, las 13 en las que se ve el reparto. Rejilla y reglas ajustadas con las de desarrollo.

| Medida | Desarrollo | Reservadas |
| --- | --- | --- |
| Manos con toda la línea exacta | 7/7 | 6/6 |
| Botón | 7/7 | 6/6 |
| Acciones (quién, qué y cuánto) | 66/66 | 75/75 |
| Pares de cartas enseñadas | 14/14 | 6/6 |
| Ganadores | 9/9 | 5/6; el que falta lo tapa la ventana de eliminación |

De las 141 acciones, 13 son «pasar» deducidos por el turno. La posición de las cartas enseñadas a la derecha se corrigió 2 píxeles midiendo fotogramas de desarrollo, después de ver un fallo en una mano reservada. Las acciones se anotaron a ojo con la salida del lector delante, no a ciegas como las cartas.

**Cautelas:** un solo dispositivo y 14 manos; varios fotogramas muestran la misma carta, así que las muestras no son independientes. El límite temporal de una mano reservada se corrigió de 574,0 a 574,5 s tras comprobar en la imagen que la anotación era imprecisa.

### Vías de lectura y velocidad

- **Las tres formas de traer los píxeles leen lo mismo.** En Chromium, 15.904 lecturas de cartas de las dos grabaciones, a 10 por segundo, son iguales con WebGL, con el lienzo en la GPU y con el lienzo en memoria; las manos, acciones y confianzas que salen, también. El color se separa 0,1 de 255 de media en las cartas y 0,3 en los asientos.
- **Decodificar directamente elige los mismos fotogramas que la biblioteca**, con los archivos originales y con fotogramas desordenados, ritmo variable y WebM (`tests/browser/video.test.ts`). En cinco minutos de la primera grabación, sin recomprimir, la versión anterior y esta dan lo mismo: 7 manos, 54 acciones y todas las confianzas.
- **No releer las zonas que no cambian** deja igual toda esta evaluación y baja el análisis de un fotograma, en Node, de 3,1 a 0,5 ms de mediana; con los asientos, de 3,8 a 1,6.

## Repetir la evaluación

```
npx tsx scripts/extract-atlas.mts v1.mp4 mosaicos1   # una sola vez, unos 2 min
npx tsx scripts/extract-atlas.mts v2.mp4 mosaicos2
npx tsx scripts/extract-atlas.mts v1.mp4 asientos1 5 49 asientos
npx tsx scripts/extract-atlas.mts v2.mp4 asientos2 5 25 asientos
npx tsx scripts/evaluate-recordings.mts v1.mp4 v2.mp4 mosaicos1 mosaicos2 asientos1 asientos2
npx tsx scripts/robustness.mts v1.mp4 v2.mp4
```

`scripts/learn-templates.mts` vuelve a generar las plantillas.
