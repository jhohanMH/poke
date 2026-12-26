/** Único lugar que instancia el worker; el bundler exige la URL literal aquí. */
export const createStrategyWorker = () =>
  new Worker(new URL("./strategy.worker.ts", import.meta.url), { type: "module" });
