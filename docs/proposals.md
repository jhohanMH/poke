# Propuestas no integradas y decisiones revocadas

Cada una con el motivo. Ninguna bloquea la versión candidata.

La doctrina de «nada de ayuda en vivo» está revocada: el objetivo es ganar en partidas y torneos, así que la lectura de mesa y el veredicto en plena mano pasan a estar dentro del alcance. Las filas marcadas como revocadas ya no son propuestas, son trabajo en curso.

| Propuesta | Motivo para no integrarla | Qué haría falta |
| --- | --- | --- |
| Perfiles de rival fijos (agresivo, pasivo…) | No sustituyen al modelo pedido, que son tendencias que cambian con la evidencia. Contra el field de micro sí hacen falta, pero como capa por encima del modelo, no en su lugar | Decidir cuánto desplaza el veredicto cada perfil y marcar el supuesto en pantalla |
| Flop con todas las cartas de river | Triplica el tiempo y la memoria. Con 16 rivers por turn, elegidos por estratos, la cifra cumple el 2 % con holgura | Nada: descartada para el móvil; sí se usa para las referencias |
| Flop sin agrupar manos en el river | Es lo más exacto, pero con rangos anchos pide unas ocho veces más memoria y la mitad más de tiempo. Con 256 grupos y cada mano pesada por lo que llega, ninguna cifra de ajuste pasa del 1,2 % | Móviles con más memoria |
| Instrucciones SIMD relajadas | Serían más rápidas, pero cada procesador redondea a su manera: el resultado dejaría de ser el mismo que examina el arnés | Nada: descartada |
| Contrastar con un solver ajeno (Rust, código abierto) | El entorno de trabajo no permitió ejecutar código de terceros. Las referencias se certifican solas: se mide cuánto ganaría la mejor respuesta, que en el equilibrio exacto es cero | Que alguien lo ejecute aparte con las situaciones de `validation/spots.json` |
| Botes de tres o más después del flop | **El mayor hueco que queda para ganar.** A micro se juega multiway constantemente y el método no garantiza equilibrio con tres; el árbol crece demasiado | Un modelo aproximado con su error medido |
| ICM también para el rival dentro del solver | Deja de ser un juego de suma cero y el error ya no se puede medir igual | Otro algoritmo |
| Cámara para cartas físicas | Solo sirve para practicar con una baraja real en casa. Con el APK la fuente es la pantalla, así que no aporta a ganar | Nada: pendiente y de baja prioridad |
| Lectura de nombres de jugadores | Son datos de terceros; el asiento basta para contar lo que hace | Nada: descartada |
| **Leer la mesa en vivo, con la cámara o la pantalla** | **Revocada.** Integrada por MediaProjection en el APK, con barra flotante nativa. Chrome para Android no tiene `getDisplayMedia`, así que la pantalla se lee desde código nativo y no desde la web | La prueba en un teléfono físico |
| **Recomendación o segunda opción durante una partida real** | **Revocada.** La barra flotante da el veredicto en plena mano, y la segunda opción con su coste cuando desviarse es casi gratis | La prueba en un teléfono físico |
| Flops precalculados para el modo en vivo | El presupuesto en vivo es 1,5 s y el veredicto agrupado sale en menos de uno. El cruce ancho tarda uno o dos minutos: vale para estudiar, no para jugar. Guardar los 1.755 flops de un cruce y stack serían días de cálculo y varios megas | Un móvil que no llegue a 1,5 s |
| Comisión en las tablas de cash | Cambia por mesa y por límite, y no se ve en las grabaciones. Sin saberla no se puede elegir mesa ni juzgar si un spot es rentable | Conocer la de cada mesa |
| Botes de tres o más antes del flop | Cada jugador más multiplica el árbol, y después del flop no hay solución que medir | un modelo aproximado con su error medido |
