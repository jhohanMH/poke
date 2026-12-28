# Plan y alcance de ApexPoker 1.6

## Evidencia inicial

En el fragmento de 22:30 a 22:51 de la versión 1.5.2 aparecen 20 intervalos entre comprobación y espera del turno siguiente. Hubo 14 sin consejo, cinco retiradas sugeridas y un all-in. Los 14 contienen «Revisa posiciones», una etiqueta genérica que también aparecía cuando faltaba la línea en la tabla. El registro carece de cartas y del mapa completo de posiciones. Las reconstrucciones en tests/field.test.ts usan cartas y puestos supuestos. No demuestran que una jugada concreta fuese correcta.

## Implementación

1. Priorizar las tablas preflop existentes. Bloquear apuestas incompatibles con las ciegas memorizadas sin deducir automáticamente un nivel nuevo de una subida. En Android sortear una vez por mano entre movimientos con peso positivo y a un máximo de 0,01 BB del mejor EV estimado cuando hay candidatos. La semilla del simulador de equidad permanece fija.
2. Para torneos sin línea disponible, evaluar el coste de igualar frente a retirarse. En preflop contar solo rivales con aportaciones confirmadas que cubren el precio. Omitir antes y recortar cada aportación al máximo disputable por el jugador. En postflop con varios rivales exigir dos lecturas concordantes y el total. Invalidar la estimación cuando cambien los datos.
3. Usar el simulador existente en un worker con 4.000 repartos por hipótesis. Rangos iniciales por fuerza frente a una mano aleatoria, del 40 al 70 % para entradas sin subida, 12 al 30 % para subida, 6 al 18 % para all-in y 18 al 48 % tras el flop. Para los demás rivales se añaden 20 puntos hasta el 90 %, salvo all-in. Son supuestos de prueba sin calibrar. No identifican al agresor ni modelan toda la acción.
4. Comparar la equidad con coste / (bote elegible + coste). Exigir dos errores estándar de margen en ambas hipótesis y cuatro puntos adicionales para igualar cuando quedan cartas y fichas. El rechazo por incertidumbre es intencional. La etiqueta «aprox.» indica esta comparación limitada. No resuelve tamaños de subida, riesgo de futuras apuestas, rangos condicionados por la mesa ni todos los botes laterales.

## Validación siguiente

- Medir por turno la cobertura de tablas, estimaciones, abstenciones, lecturas erróneas, correcciones y latencia en el dispositivo. Separar la mera disponibilidad de pasar de una decisión. Contrastar el mapa de puestos con ciegas y aportaciones al cambiar de mesa.
- Validar la calibración con manos independientes antes de ampliar rangos o automatizar adaptación. Comparar también con la estrategia base sin mezcla.
- Para ICM hacen falta saltos de premios y fichas de los participantes restantes. El modelo existente de push/fold no cubre varios pagadores. Para cash confirmar comisión y tope. Sin esos datos no aplicar ajustes inventados.
- Medir BB/100, comisión y EV ajustado en cash con historiales completos. Para torneos medir por separado fichas, premios y posición. El resultado de un torneo aislado no valida la estrategia.
