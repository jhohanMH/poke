# Sesiones, registro y segunda opción

## Mientras se juega

La pantalla de sesión se abre con el acceso directo «Sesión» del icono (`/?sesion`) y ocupa toda la app hasta que se termina. Solo tiene reloj, entradas perdidas y un botón para marcar la mano: **no dice nada sobre cómo jugar**, ni deja llegar a lo que lo dice.

| Regla | Valor |
| --- | --- |
| Avisos | 90 y 150 minutos |
| Tope | 3 horas: se cierra sola, y no se abre otra hasta una hora después |
| Propuesta de parar | 2 entradas perdidas, y otra vez con cada una más |
| Entrada | 1, 2, 5 o 10 $; la primera vez, 2 |

Los valores están en `src/sessions/session.ts`. Se cuenta desde la hora de inicio, así que da igual cerrar la app o reiniciar el móvil. Con permiso de avisos, salen también con otra app delante. **Android puede dormir el navegador en segundo plano:** entonces el aviso aparece al volver a la app.

## Después

1. Al terminar se apunta el saldo.
2. En Videos se elige la grabación. La hora del archivo dice de qué sesión es y qué manos se marcaron: esas se revisan primero.
3. «Revisar todas mis decisiones» guarda, de cada una, **lo recomendado y lo jugado**, con el bote, las opciones y lo que vale cada una. Se ve en Fugas → Sesiones.
4. En Entrenar → Mis manos se vuelve a decidir en esas mismas jugadas antes de ver la respuesta.

## Error u opción

| Lo que cuesta frente a lo recomendado | Se llama |
| --- | --- |
| Menos de lo que puede fallar la cuenta (2 % del bote; antes del flop, 0,15 a 0,6 ciegas) | Vale lo mismo |
| Menos del 3 % del bote | Segunda opción |
| Más | Error |
| Alguna de las dos va sin cifra fiable | No se compara |

Está en `src/leaks/second.ts` y lo usan Entrenar, la jugada completa, la práctica preflop, el registro y Fugas. El modo en vivo no la enseña.

## Exportar

«Exportar» guarda un JSON (`apexpoker-sesiones/1`) con todas las sesiones y sus decisiones. Los importes de las manos van en ciegas grandes y los de la sesión, en la moneda de la sala. Nada sale del dispositivo si no se exporta. Lo guardado pertenece a la dirección web en la que se abre la app: otra dirección empieza vacía.
