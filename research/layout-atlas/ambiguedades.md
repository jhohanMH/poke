# Lo que produce lecturas falsas

`v1` = torneo, `v2` = cash. Cajas en píxeles de 1080x2340: x, y, ancho, alto. Todo observado salvo lo marcado como inferido.

| Trampa | Ejemplo | Caja afectada | Duración | Qué hace el extractor |
| --- | --- | --- | --- | --- |
| Subtítulo bajo el bote («Ciega actual: 160/320(40)») | v1@168, siempre | 320,998,440,96, debajo de `pot` (400,898,320,48) | Permanente | `pot` solo admite amarillo y acaba en y 946; el subtítulo empieza en y 998 |
| Tres números seguidos en el centro: recogido, total y laterales | v1@266, v2@203 | `pot_recogido`, `pot`, `botes_laterales` | Lo que dure el all-in | Solo se lee `pot`. Total = recogido + laterales + apuestas |
| Aviso «Alguien está all-in» encima del bote | v1@252, 364, 672; v2@175, 196 | `pot` y el centro, 65,905,948,98 | 3,2 a 3,4 s, diez veces en v1 y dos en v2 | Rechaza `pot` |
| Flop apilado: la tercera carta tapa el hueco de la primera | 12 flops, p. ej. v1@104.08 y v2@104.42 | `board_1` (y `board_2`, `board_3`) | 567-600 ms en total. `board_1` enseña papel que aún no es su carta 400-433 ms; `board_2`, 133-150; `board_3`, 100-117 | **Un fotograma suelto falla:** en v1@262.0 lee la tercera carta en `board_1`. Hay que exigir que se mantenga 0,5 s |
| Carta girando | v1@266 (`board_5`), v2@186 (`hero_cards`) | Hueco de esa carta | Menos de 0,5 s (inferido) | Rechaza |
| Preselección gris con importe | v1@196 (1,814), v1@322 (320), v2@189 (0.03) | `call` 687,1783,138,138 | Hasta mi turno | Devuelve `gris_preseleccion`, nunca `activo` |
| `call`, `arrow` y all-in comparten caja | v1@168, 182, 672 | La misma | | Los separa por el contenido y el color; si duda, `ilegible` |
| Botones creciendo al aparecer | v1@492 | `call`, `fold` | Un instante | Rechaza |
| Preselección marcada en color | v1@322: «Retirarse» en rojo sin ser mi turno | `fold` | Hasta mi turno | `fold` no se usa para saber de quién es el turno |
| Cartas atenuadas | v1@392 (retirado), v1@196 (`board_3`), v2@133 (mi 5) | `hero_cards`, `board_N` | Hasta el final de la mano | Las lee igual. Atenuada **no** significa retirado: también marca la que no entra en mi jugada |
| Avatar atenuado | v1@644 (retirado), v2@7 (esperando) | Mi avatar | | No se usa |
| Cuenta atrás de quien se sienta | v2@175: «27» con $0 | `clock` del asiento 3 | Hasta que se sienta | Descarta el reloj de quien tiene 0 fichas |
| Cartas enseñadas sobre el avatar | v1@105, 448; v2@182 | `clock` | Showdown | Rechaza |
| Nombre de la jugada ganadora | v1@398, v2@182 | `seat_stack_D` del ganador | Fin de mano | Rechaza |
| Globos de porcentaje | v1@105, 266 | Junto a `bet_seat_D` | All-in pagado | Fuera de las cajas; durante ese tiempo no hay apuestas |
| Fichas viajando | v1@249 (sobre `seat_stack_4`), v1@189, v1@570, v1@627; v2@143.5, v2@150 | `bet_seat_D`, `seat_stack_D` | Un instante | El bote y las apuestas no cuadran en ese momento |
| Emojis lanzados | v1@364 (rosa), v1@532 (robot), v1@714 (tomate) | Avatar, `clock`, `seat_stack_D`, `bet_seat_D` | Sin medir | Rechaza lo tapado |
| «+15s» sobre mi apuesta | v2@168 | `bet_seat_0` | Un instante | Leyó bien ese caso |
| Marca de agua del tapete | v1@168 «SATELLITE», v2@7 «TEXAS HOLD'EM» | 340,1385,400,185 | Permanente | Fuera de las cajas |
| Barra de volumen del móvil | v2@154 | `seat_stack_4` | Unos segundos | Rechaza |
| Importe redondeado | v1@168: 12.01K | Todos los de 10.000 o más | | Se lee 12.010; el real puede variar en ±5 |
| Tamaño de mesa | 8 puestos en v1, 6 en v2 | `seat_stack_D`, `bet_seat_D`, `clock`, `dealer_button` | | Un mapa para cada uno. La fila alta pasa de y 761 a y 802 |
| Mismo asiento, otro número | El asiento 4 es el de arriba en torneo y el de arriba a la derecha en cash | Todos los `_D` | | Leer siempre `layout` antes que el asiento |

**No visto:** ningún cambio de mesa, mesas de otros tamaños ni el móvil en horizontal.
