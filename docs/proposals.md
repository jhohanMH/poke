# Propuestas no integradas

Cada una con el motivo. Ninguna bloquea la versión candidata.

| Propuesta | Motivo para no integrarla | Qué haría falta |
| --- | --- | --- |
| Perfiles de rival fijos (agresivo, pasivo…) | Contradicen el modelo pedido: tendencias que cambian con la evidencia | Nada: descartada |
| Rangos de apertura 6-max y 9-max | No hay fuente pública con solver comprobable; el repositorio candidato no se pudo consultar | Un conjunto con licencia y método verificables, o resolverlos aparte |
| Flop con todas las cartas de river | Unos 50 a 80 s por decisión en un servidor. Con 16 rivers por turn y la corrección por franjas, la cifra ya cumple el 2 % | Nada: descartada para el móvil; sí se usa para las referencias |
| Contrastar con un solver ajeno (Rust, código abierto) | El entorno de trabajo no permitió ejecutar código de terceros. Las referencias se certifican solas: se mide cuánto ganaría la mejor respuesta, que en el equilibrio exacto es cero | Que alguien lo ejecute aparte con las situaciones de `validation/spots.json` |
| Botes de tres o más después del flop | El método no garantiza equilibrio con tres jugadores y el árbol crece demasiado | Un modelo aproximado con su error medido |
| ICM también para el rival dentro del solver | Deja de ser un juego de suma cero y el error ya no se puede medir igual | Otro algoritmo |
| Cámara para cartas físicas | Necesita un móvil para ajustar enfoque y luz | La prueba en Android |
| Lectura de nombres de jugadores | Son datos de terceros; el asiento basta para contar lo que hace | Nada: descartada |
| Asistencia durante partidas | Fuera de las reglas del proyecto y, según reseñas, prohibida en BCPoker | Nada: descartada |
| Historial guardado entre sesiones | No se ha pedido y guardaría datos en el dispositivo | Decisión del usuario |
