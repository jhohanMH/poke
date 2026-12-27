# Estados de la mesa

`v1` = torneo, `v2` = cash; el número son segundos del video. **O** = observado. **I** = inferido.

| Estado | Disparador | Aparece, en este orden | Desaparece | Ejemplo | |
| --- | --- | --- | --- | --- | --- |
| Lobby | Abrir la app o salir de la mesa | Pestañas y lista de mesas; ninguna placa de fichas | Toda la mesa | v1@14, v1@770, v2@0, v2@245 | O |
| Entrada a la mesa | Tocar una mesa | Fondo vacío con una ficha girando, después la mesa entera | Lobby | v1@53.5 | O |
| Esperando | Sentarse con la mano empezada | «Esperando la siguiente mano» (torneo) o «Esperando» (cash) sobre mi avatar oscurecido | `hero_cards`, `action_bar` | v1@56, v2@7 | O |
| Casilla «Poner ciega grande» | Esperar en cash | Casilla a la derecha de `hero_stack` | Entre v2@56 y v2@63 | v2@42 | O |
| Corte de baraja | Empieza la mano | `pot` = 0, mazo en el centro, «Cortar N cartas», «Código de imparcialidad» arriba | Mesa anterior | v1@307, v1@658, v2@231 | O |
| Antes | Tras el corte, solo torneo | `bet_seat_D` con el ante de cada uno; `pot_recogido` sigue en 0 | Al recogerse | v1@116, v1@658 | O |
| Reparto | Antes y ciegas puestas | `bet_seat_D` de las ciegas, `hero_cards` girando, dorsos de los rivales | Mazo | v2@186 | O |
| Turno de un rival | Le toca hablar | `clock` con segundos en su avatar y anillo verde; mis botones grises si sigo en la mano | Su reloj, al actuar | v1@140, v1@196 | O |
| Acción de un rival | Actúa | Etiqueta sobre su avatar (verde pasar o igualar, roja apostar o subir), baja `seat_stack_D`, sube `bet_seat_D`, sube `pot` | `clock` | v1@168, v2@98 | O |
| Retirada de un rival | Se retira | «Retirarse» sobre el avatar oscurecido | Sus dorsos | v1@182 | O |
| Preselección | Tengo cartas y no me toca | `fold` y `call`/`arrow` en **gris**; no hay `raise` | Al llegar mi turno | v1@126, v1@196, v2@112 | O |
| Preselección marcada | Tocar un botón gris | Ese botón toma color y los demás siguen grises | Al llegar mi turno | v1@322, «Retirarse» en rojo | O |
| Mi turno | Me toca | `fold` rojo con anillo blanco que se vacía, `call` o `arrow` **verde**, `raise` y cinco `preset_N` | Mi avatar, tapado por `raise` | v1@168, v1@182, v2@98 | O |
| Mi turno sin poder subir | Pagar ya me deja sin fichas, o el rival está all-in | `raise` y `preset_N` apagados; si pagar es todo lo mío, botón **naranja** «All-in» | | v1@672, v2@175 | O |
| Recogida de apuestas | Se cierra la calle | Las fichas viajan al centro y sube `pot_recogido` | `bet_seat_D` y etiquetas | v1@182 | O |
| Flop | Tras la recogida | Las tres cartas caen apiladas y se abren hacia la derecha, 567-600 ms | | v1@104.08, v2@104.42 | O |
| Turn, river | Tras la recogida | `board_4`, `board_5` girando sobre su eje | | v1@266 (river a medio girar) | O |
| All-in | Alguien pone todo | Fuego en el avatar, `seat_stack_D` = 0, aviso negro sobre `pot` durante unos 3,3 s | `pot` legible | v1@252, v2@175 | O |
| All-in pagado | No quedan más apuestas | Cartas de los rivales boca arriba, porcentajes en globos, `botes_laterales` | `action_bar`, `clock` | v1@105, v1@266 | O |
| Showdown | Termina el river | Cartas sobre los avatares, cartas que no juegan atenuadas, marco dorado en las que sí | `clock` | v1@448, v1@485 | O |
| Fin de mano | Se decide el bote | Etiqueta naranja «+importe» sobre el ganador, nombre de su jugada tapando `seat_stack_D`, `pot` = 0 | Cartas, a los pocos segundos | v1@112, v1@398, v2@182 | O |
| Asiento que se vacía u ocupa | Alguien sale o entra | Flecha gris en el hueco; en cash, cuenta atrás de quien se sienta, con $0 | Placa y avatar | v1@280, v1@308, v2@175 | O |
| Eliminación | Me quedo sin fichas | Ventana «Ranking pendiente» con mi mano final, v1@752.2 a v1@761.3; detrás, mi asiento pasa a flecha | `hero_stack` | v1@754 | O |
| Cambio de mesa | | **No aparece en ninguno de los dos videos** | | sin ejemplo | I |

## Para narrar

- **Mi turno = `call` o `arrow` verde o naranja.** El gris no es mi turno. Es la confusión más peligrosa. (O)
- Un importe se dice cuando se lee igual durante 0,5 s; una carta de la mesa, también. (I, a partir de las duraciones de `ambiguedades.md`)
- El asiento se dice por su sitio («el segundo a tu izquierda»), no por el nombre, que no se lee. (I)
