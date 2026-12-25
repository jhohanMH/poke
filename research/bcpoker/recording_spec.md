# Especificación: análisis de grabaciones

> Implementada el 25-12-2026. Resultados y desviaciones en `recordings.md`. La tabla de componentes y la de validación se conservan como registro de lo previsto.
>
> Desviación principal: las plantillas del cliente móvil sí se incluyen de fábrica, porque la tipografía coincidió en torneo y cash. Otro cliente necesitará las suyas.

Alcance: archivos de video de manos **ya terminadas**, elegidos por el usuario y procesados en el dispositivo. Sin captura de pantalla en vivo ni perfil BCPoker en la cámara.

## Decisiones

| Decisión | Evidencia |
| --- | --- |
| Plantillas aprendidas de la grabación del usuario, no incluidas de fábrica | Con otra tipografía el rango baja de 8/8 a 15/21 |
| Separar rango y palo por componentes conexos, no con cajas fijas | Palo 15/17 frente a 5/17 |
| "10" como un solo glifo de dos cifras | I3, I4, I5 |
| Rojo/negro relativo al fondo de cada carta, no con umbral fijo | Tres rojos distintos; fallos 2/29 |
| Palo leído también en la pinta grande cuando no es figura | El palo pequeño es la parte más débil |
| Rechazar si el margen sobre el segundo candidato es bajo, y pedir toque manual | Varios errores tienen margen inferior a 0,05, pero otros superan 0,07: el umbral se fijará con la grabación |
| Buscar el tablero como 5 huecos centrados, proporción 0,69-0,72 | I1 a I4 |
| Preferir la pantalla "Hands Details" cuando aparezca | I5 reúne cartas, acciones e importes, sin animaciones |
| Pedir grabación a resolución nativa; mínimo provisional de 40 px de alto por carta | Degradación en `benchmarks/` |

## Componentes existentes

Los módulos de `src/vision/` son esqueletos: no hay lógica que reescribir.

| Archivo | Decisión |
| --- | --- |
| `shared/cards.ts` | Se reutiliza. "T" sigue siendo el código interno; solo cambia la plantilla |
| `vision.worker.ts`, `client.ts`, `protocol.ts` | Se reutilizan. Añadir el origen (`camera` o `recording`) y la enseñanza de plantillas |
| `binarize.ts`, `template-match.ts` | Sirven para ambos orígenes; añadir separación por componentes |
| `color.ts` | Umbral relativo al fondo |
| `roi.ts` | Para grabaciones, zonas inclinadas en las cartas propias de escritorio |
| `stabilizer.ts` | Se reutiliza; una carta atenuada conserva su valor |
| `camera.ts` | Sin cambios; no debe conocer BCPoker |
| `vision/recording.ts` | Nuevo: abre el archivo y entrega fotogramas |

El motor matemático no depende de nada de esto.

## Validación con la grabación del usuario

1. Anotar a mano una carta por fotograma estable, **antes** de ejecutar el lector.
2. Separar por manos: unas para enseñar plantillas, otras solo para medir.
3. Registrar dispositivo, resolución, versión y ajustes de baraja.
4. Contrastar cada fila de `visual_catalog.md` e `interface_states.md`: sigue vigente, cambió o no aparece.
5. Medir acierto por carta, rechazos y errores aceptados. Un error aceptado es peor que un rechazo.

La grabación debe incluir "Hands Details", la repetición de una mano y varios showdowns. No se subirá al repositorio.
