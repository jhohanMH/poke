# Importes en vivo

Se compara cada campo visible anotado de un fotograma con el resultado de
`TableReader` después del umbral del 90 %. Un rechazo es un campo anotado sin valor
aceptado. Un error es un valor aceptado distinto al anotado. La confianza es
la menor similitud de los caracteres reconocidos, o la proporción de filas que
coinciden con la flecha de pasar. No mide una probabilidad de acierto.

## Resultados de los vídeos originales

| Muestra | Aciertos | Rechazos | Errores |
|---|---:|---:|---:|
| Vídeo 1, 46 instantes | 106 | 1 | 0 |
| Vídeo 2, 18 instantes | 37 | 0 | 0 |
| Total | 143 | 1 | 0 |
| Subconjunto de desarrollo | 65 | 1 | 0 |
| Subconjunto posterior | 78 | 0 | 0 |

La prueba aislada incluye las 66 etiquetas históricas de bote y stack propio
de `evidence/recordings.json`, incluso antes del flop. Se añadieron 78 etiquetas
leídas a mano en `evidence/live-amounts.json`. Cada clave numérica indica segundos.
A–I son las posiciones del perfil, sin nombres. Se anotó 0 en el pago cuando
aparecía la flecha de pasar. Los 11 pagos incluyen seis flechas y cinco importes
positivos. El importe de un stack abreviado es el valor mostrado, con el redondeo
de la mesa. Varios instantes repiten la misma cifra.

En vivo se leen los importes en el turno propio a partir del flop. Para configurar
la mesa se pueden leer antes las ciegas y el stack propio. Para aislar ese subconjunto
se cuentan los tiempos desde la primera anotación con al menos tres cartas
comunes hasta el final de la mano. Los tiempos sin mano anotada quedan fuera.

| Campo postflop | Aciertos | Rechazos | Errores |
|---|---:|---:|---:|
| Bote | 18 | 0 | 0 |
| A pagar | 11 | 0 | 0 |
| Stack propio | 4 | 0 | 0 |
| Stacks rivales | 67 | 0 | 0 |
| Total | 100 | 0 | 0 |

El rechazo corresponde al bote a los 280 s del primer vídeo. Un aviso de
all-in oscurece el total. El lector prueba distintos umbrales de luminosidad
y saturación del amarillo cuando hay un importe válido por debajo del mínimo.
La variante debe leer el mismo texto, superar o alcanzar el 90 % y no haber
otra lectura válida en conflicto. Se revisaron los casos de 600, 625 y 640 s
durante el ajuste. Los resultados son una regresión sobre vídeos conocidos,
sin estimar la precisión en manos nuevas.

## Demo incluida en Git

Se toma el punto medio de los 14 pasos con mesa desplegada de `DEMO_STEPS`,
sin el reparto apilado. Son los mismos 55 importes en cada codificación.

| Archivo | Aciertos | Rechazos | Errores |
|---|---:|---:|---:|
| public/demo/demo.mp4 | 53 | 2 | 0 |
| public/demo/demo.webm | 38 | 17 | 0 |

En WebM se rechazaron los 14 botes y tres stacks propios. En MP4 se rechazaron
dos botes, incluido el cero tras el reparto de premios. La demo no dibuja un
botón de pago. En ambas versiones se comprueba que su ausencia no produce un
valor, sin contarla como importe anotado.

## Reproducir

Con FFmpeg en PATH y las dependencias de Node instaladas, ejecutar desde la raíz.

```sh
npx tsx scripts/evaluate-live.mts
npx tsx scripts/evaluate-live.mts /ruta/v1.mp4 /ruta/v2.mp4
```

La segunda orden añade los originales privados, comprueba sus SHA-256 y extrae
RGBA a 1080 × 2340. Los rectángulos numéricos y de asiento tienen el tamaño
nativo de salida a esta resolución. El ensayo activa directamente la lectura de
cada muestra anotada. No mide el reconocimiento continuo de cartas, la latencia,
la corrección del veredicto ni el reescalado en un teléfono físico.

Para regenerar las variantes de dígitos, ejecutar
`npx tsx scripts/learn-live.mts /ruta/v1.mp4 /ruta/v2.mp4`.
Solo utiliza desarrollo, antes de 489 s en v1 y de 60 s en v2. Almacena glifos
normalizados de 16 × 24. Los ejemplos de entrenamiento adicionales del script
no se suman a los recuentos de evaluación.
