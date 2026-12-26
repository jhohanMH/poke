# ApexPoker Vision

Entrenador de Hold’em para el móvil. Todo se calcula en el dispositivo.

- **Entrenar:** 24 decisiones con repaso de errores por coste, y una partida contra un rival cuyas tendencias cambian sin avisar.
- **Calcular:** equity rápida, o una jugada completa con su línea, rangos supuestos, lo visto del rival y premios. Explica qué haría, con qué EV y qué lo cambiaría.
- **All-in o fold:** mano a mano o con toda la mesa, ante e ICM.
- **Videos:** lee grabaciones terminadas de BCPoker con cartas, asientos, apuestas y ganador, y abre cada decisión en el analizador.

El EV sale de resolver la jugada en el dispositivo. Cada compilación compara más de 85.000 cifras con soluciones exactas y falla si una sola se aparta más de un 2 % del bote; donde no hay cifra fiable, la app lo dice y no la inventa. Los rangos son supuestos editables.

```
npm ci
npm run dev
```

Reglas y estado del proyecto en `CLAUDE.md`. Decisiones en `docs/`; la validación, en `docs/validation.md`. Evidencia en `research/bcpoker/`.

## Pruebas y versión local

`npm run typecheck`, `npm run lint`, `npm test` y `npm run build`. Para ejecutar `npm run test:browser` tras el build hacen falta Chromium de Playwright y FFmpeg.

Para generar un archivo sin servidor, ejecuta `node scripts/portable.mjs` después del build. Usa esbuild incluido en el lockfile a través de tsx. Abre `build/ApexPoker-Vision.html` en un navegador compatible con Web Workers. El video requiere WebCodecs. El archivo local no instala la PWA ni registra un service worker.
