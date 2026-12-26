# ApexPoker Vision

Entrenador de Hold’em para el móvil. Todo se calcula en el dispositivo.

- **Entrenar:** 24 decisiones con repaso de errores por coste, tus propias manos otra vez, y una partida contra un rival cuyas tendencias cambian sin avisar.
- **Calcular:** equity rápida, o una jugada completa con su línea, rangos supuestos, lo visto del rival y premios. Explica qué haría, con qué EV y qué lo cambiaría.
- **Preflop:** tablas de abrir, pagar, resubir y defender por puesto, para siete stacks de torneo y dos de cash; práctica con ellas y tu propia mesa con stacks y premios (ICM).
- **En vivo:** tus cartas, la mesa y el veredicto, en menos de 1,5 segundos y legible de lejos. Para practicar o donde se permita ayuda.
- **Videos:** lee grabaciones terminadas de BCPoker con cartas, asientos, apuestas y ganador. Marca las cartas dudosas y juzga todas tus decisiones de una vez.
- **Fugas:** qué tipo de jugada te cuesta más dinero, y el registro de tus sesiones con lo que jugaste frente a lo recomendado. Solo en tu dispositivo, y exportable.
- **Sesión:** reloj, límite de pérdidas y manos marcadas mientras juegas, en un toque desde el icono. Sin consejos hasta que termina.

El EV sale de resolver la jugada en el dispositivo. Cada compilación exige que más de 130.000 cifras se hayan comparado con soluciones exactas y falla si una sola se aparta más de un 2 % del bote; donde no hay cifra fiable, la app lo dice y no la inventa. Los rangos salen de las tablas preflop, resueltas en este proyecto, o los escribes tú.

```
npm ci
npm run dev
```

Reglas y estado del proyecto en `CLAUDE.md`. Decisiones en `docs/`; la validación, en `docs/validation.md`. Evidencia en `research/bcpoker/`.

## Pruebas y versión local

`npm run typecheck`, `npm run lint`, `npm test` y `npm run build`. Para ejecutar `npm run test:browser` tras el build hacen falta Chromium de Playwright y FFmpeg.

Para generar un archivo sin servidor, ejecuta `node scripts/portable.mjs` después del build. Usa esbuild incluido en el lockfile a través de tsx. Abre `build/ApexPoker-Vision.html` en un navegador compatible con Web Workers. El video requiere WebCodecs. El archivo local no instala la PWA ni registra un service worker.
