# Perfil de BCPoker

Consultado el 25 de diciembre de 2026. Los códigos remiten a `sources.json`.
**Observado** = visto en una imagen. **Declarado** = lo afirma una fuente. **Inferido** = deducción propia.

| Tema | Hallazgo | Tipo | Fuente |
| --- | --- | --- | --- |
| Acceso web | Mesas en `game.bcpoker.com/cash-game/<id>` | Observado | I3 |
| Cliente Mac | Ventana nativa; versión 1.0.16 (oct. 2026) | Observado / Declarado | I5, I7 / R3 |
| Móvil | Mesa vertical | Observado / Declarado | I1, I4 / O1, R6 |
| Multimesa | Hasta 4; mini cartas de cada mesa en la barra superior | Declarado / Observado | O1, O3 / I3 |
| Juegos | NLHE, PLO, 6+, AoF, Spin & Go, torneos, bomb pots | Observado en lobby y mesas | O4, I1-I3 |
| Asientos | Mesas de 8 posiciones en NLHE | Observado | I2, I6 |
| Detalle de mano | Tablero, cartas, posiciones, acciones, importes, fecha e ID, con botón de reproducción | Observado | I5 |
| Repetición de manos | Video, acción por acción | Declarado | R1, R2 |
| Exportación a trackers | No disponible | Declarado | R3 |
| Estadísticas propias | VPIP y PFR en el perfil | Observado | I7, V1 |

## Reglas que condicionan ApexPoker

- Card Player (R4): *"Third-party heads-up displays (HUDs) or any other type of real-time assistance are prohibited."*
- VIP-Grinders (R3): bloqueo de *"outside trackers and overlays that read the table"*.
- La guía oficial (O1, O2) confirma BC Shield: detecta acceso remoto, emuladores, bots y ritmos de apuesta no humanos.
- Los términos oficiales no se pudieron leer (O5, HTTP 403). La prohibición consta por terceros, no por el texto original.

**Consecuencia:** el perfil BCPoker se limita a grabaciones de manos terminadas. No se conecta a la cámara en vivo.
