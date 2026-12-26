# Propuestas no integradas

Cada una con el motivo. Ninguna bloquea la versión candidata.

| Propuesta | Motivo para no integrarla | Qué haría falta |
| --- | --- | --- |
| Perfiles de rival fijos (agresivo, pasivo…) | Contradicen el modelo pedido: tendencias que cambian con la evidencia | Nada: descartada |
| Rangos de apertura 6-max y 9-max | No hay fuente pública con solver comprobable; el repositorio candidato no se pudo consultar | Un conjunto con licencia y método verificables, o resolverlos aparte |
| Solver con WebAssembly | Exige `wasm-unsafe-eval` en la CSP, que no se relaja, y una segunda cadena de compilación | Que el turn supere 10 s en un Android real |
| Flop con todas las cartas | Unos 50 s por decisión y 1 GB de memoria en servidor | WebAssembly o resolverlo de noche y guardarlo |
| Botes de tres o más después del flop | El método no garantiza equilibrio con tres jugadores y el árbol crece demasiado | Un modelo aproximado con su error medido |
| ICM también para el rival dentro del solver | Deja de ser un juego de suma cero y el error ya no se puede medir igual | Otro algoritmo |
| Cámara para cartas físicas | Necesita un móvil para ajustar enfoque y luz | La prueba en Android |
| Lectura de nombres de jugadores | Son datos de terceros; el asiento basta para contar lo que hace | Nada: descartada |
| Asistencia durante partidas | Fuera de las reglas del proyecto y, según reseñas, prohibida en BCPoker | Nada: descartada |
| Historial guardado entre sesiones | No se ha pedido y guardaría datos en el dispositivo | Decisión del usuario |
