/** Único lugar que instancia el worker; el bundler exige la URL literal aquí. */
export const createVisionWorker = () =>
  new Worker(new URL("./vision.worker.ts", import.meta.url), { type: "module" });
