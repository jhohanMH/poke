# ApexPoker Vision

Entrena con 24 decisiones de Hold’em, repasa tus errores por coste en fichas y analiza grabaciones terminadas en el móvil. Los rangos de los ejercicios son supuestos. La aplicación procesa los datos localmente.

```
npm ci
npm run dev
```

Reglas y estado del proyecto en `CLAUDE.md`. Decisiones en `docs/`. Evidencia en `research/bcpoker/`.

## Pruebas y versión local

`npm run typecheck`, `npm run lint`, `npm test` y `npm run build`. Para ejecutar `npm run test:browser` tras el build hacen falta Chromium de Playwright y FFmpeg.

Para generar un archivo sin servidor, ejecuta `node scripts/portable.mjs` después del build. Usa esbuild incluido en el lockfile a través de tsx. Abre `build/ApexPoker-Vision.html` en un navegador compatible con Web Workers. El video requiere WebCodecs. El archivo local no instala la PWA ni registra un service worker.
