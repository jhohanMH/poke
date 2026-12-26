import { LocalArm, type Arm, type Load, type Reply, type Step } from "./solve";
import type { SolverRequest, SolverResponse } from "./solver.worker";

/** Único lugar que instancia el worker; el bundler exige la URL literal aquí. */
const createSolverWorker = () => new Worker(new URL("./solver.worker.ts", import.meta.url), { type: "module" });

/** Un worker que atiende las peticiones de una en una, en orden. */
class RemoteArm implements Arm {
  speed = 1;
  private readonly waiting: { resolve: (x: never) => void; reject: (e: Error) => void }[] = [];
  constructor(private readonly worker: Worker) {
    worker.onmessage = ({ data }: MessageEvent<SolverResponse>) => {
      const next = this.waiting.shift();
      if (data.ok) next?.resolve(data.reply as never);
      else next?.reject(new RangeError(data.message));
    };
    worker.onerror = (e) => {
      for (const w of this.waiting.splice(0)) w.reject(new Error(e.message || "Un worker de cálculo se detuvo"));
    };
  }
  private ask<T>(request: SolverRequest): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      this.worker.postMessage(request);
    });
  }
  load = (job: Load) => this.ask<void>({ type: "load", job });
  plan = (horizon: number) => this.ask<void>({ type: "plan", horizon });
  step = (step: Step) => this.ask<Reply>({ type: "step", step });
  report = () => this.ask<Float32Array>({ type: "report" });
  stop = () => this.worker.terminate();
}

/**
 * Reparte el cálculo entre los núcleos, dejando uno para la pantalla. Más de cuatro no ayudan: los
 * núcleos lentos de un móvil harían esperar a los rápidos.
 */
export function openArms(cores = navigator.hardwareConcurrency ?? 2): Arm[] {
  if (typeof Worker === "undefined") return [new LocalArm()];
  return Array.from({ length: Math.max(1, Math.min(4, cores - 1)) }, () => new RemoteArm(createSolverWorker()));
}
