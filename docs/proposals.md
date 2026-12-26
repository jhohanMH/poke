# Propuestas no integradas

Cada una con el motivo. Ninguna bloquea la versión candidata.

| Propuesta | Motivo para no integrarla | Qué haría falta |
| --- | --- | --- |
| Perfiles de rival fijos (agresivo, pasivo…) | Contradicen el modelo pedido: tendencias que cambian con la evidencia | Nada: descartada |
| Flop con todas las cartas de river | Triplica el tiempo y la memoria. Con 16 rivers por turn, elegidos por estratos, la cifra cumple el 2 % con holgura | Nada: descartada para el móvil; sí se usa para las referencias |
| Flop sin agrupar manos en el river | Es lo más exacto, pero con rangos anchos pide unas ocho veces más memoria y la mitad más de tiempo. Con 256 grupos y cada mano pesada por lo que llega, ninguna cifra de ajuste pasa del 1,2 % | Móviles con más memoria |
| Instrucciones SIMD relajadas | Serían más rápidas, pero cada procesador redondea a su manera: el resultado dejaría de ser el mismo que examina el arnés | Nada: descartada |
| Contrastar con un solver ajeno (Rust, código abierto) | El entorno de trabajo no permitió ejecutar código de terceros. Las referencias se certifican solas: se mide cuánto ganaría la mejor respuesta, que en el equilibrio exacto es cero | Que alguien lo ejecute aparte con las situaciones de `validation/spots.json` |
| Botes de tres o más después del flop | El método no garantiza equilibrio con tres jugadores y el árbol crece demasiado | Un modelo aproximado con su error medido |
| ICM también para el rival dentro del solver | Deja de ser un juego de suma cero y el error ya no se puede medir igual | Otro algoritmo |
| Cámara para cartas físicas | Necesita un móvil para ajustar enfoque y luz | La prueba en Android |
| Lectura de nombres de jugadores | Son datos de terceros; el asiento basta para contar lo que hace | Nada: descartada |
| Leer la mesa en vivo, con la cámara o la pantalla | Fuera de las reglas del proyecto y, según reseñas, prohibido en BCPoker. El modo en vivo es a mano, a la vista y avisa de que es para practicar o donde se permita ayuda | Nada: descartada |
| Recomendación o segunda opción durante una partida real | Es ayuda en plena mano, que esas mismas reseñas dan por prohibida. Con una sesión abierta la app solo tiene reloj, dinero y manos marcadas; lo recomendado se ve al revisar la grabación y al repetir las propias manos | Nada: descartada |
| Flops precalculados para el modo en vivo | Con las manos agrupadas el veredicto ya sale en medio segundo. La cifra de un cruce ancho tarda uno o dos minutos, pero guardar los 1.755 flops de un solo cruce y stack serían días de cálculo y varios megas | Un móvil que no llegue a 1,5 s |
| Comisión en las tablas de cash | Cambia por mesa y por límite, y no se ve en las grabaciones | Conocer la de cada mesa |
| Botes de tres o más antes del flop | Cada jugador más multiplica el árbol, y después del flop no hay solución que medir | Un modelo aproximado con su error medido |
