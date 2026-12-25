/** Único lugar que instancia el worker; el bundler exige la URL literal aquí. */
export const createEngineWorker = () =>
  new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
