import { ENGINE } from "./engine-binary";

/** Qué se hace al recorrer el árbol: aprender, seguir la estrategia media o responder siempre lo mejor. */
export type Pass = 0 | 1 | 2;
export const TRAIN: Pass = 0;
export const AVERAGE: Pass = 1;
export const BEST: Pass = 2;

interface Exports {
  memory: WebAssembly.Memory;
  input(length: number): number;
  output(): number;
  error(): number;
  load(horizon: number, share: number, of: number): number;
  open(me: number, pass: Pass): number;
  close(me: number, pass: Pass): number;
  report(): number;
}

let compiled: Promise<WebAssembly.Module> | undefined;
const bytes = () => Uint8Array.from(atob(ENGINE), (c) => c.charCodeAt(0));

/** El motor de engine/ en un hilo. Cada instancia guarda una situación. */
export class Engine {
  private constructor(private readonly x: Exports) {}

  static async create(): Promise<Engine> {
    compiled ??= WebAssembly.compile(bytes());
    const { exports } = await WebAssembly.instantiate(await compiled, {});
    return new Engine(exports as unknown as Exports);
  }

  /** Carga una situación con una de cada `of` cartas siguientes, empezando por `share`. */
  load(input: Float64Array, horizon: number, share = 0, of = 1) {
    // La dirección se pide antes que la memoria: pedirla puede ampliarla y dejar inservible la vista.
    const at = this.x.input(input.length);
    new Float64Array(this.x.memory.buffer, at, input.length).set(input);
    const bad = this.x.load(horizon, share, of);
    if (bad) throw new RangeError(new TextDecoder().decode(new Uint8Array(this.x.memory.buffer, this.x.error(), bad)));
  }

  /** Lo que vale cada mano de `me` en cada línea, con las cartas de esta instancia. */
  open(me: number, pass: Pass): Float32Array {
    return this.read(this.x.open(me, pass));
  }

  /** Termina la pasada con la suma de lo que devolvieron todas las instancias. Devuelve el valor medio. */
  close(me: number, pass: Pass, lines: Float32Array): number {
    new Float32Array(this.x.memory.buffer, this.x.output(), lines.length).set(lines);
    return this.x.close(me, pass);
  }

  /** Decisiones de la calle, según la última pasada que no fuese de aprender de cada jugador. */
  report(): Float32Array {
    return this.read(this.x.report());
  }

  private read(length: number) {
    return new Float32Array(this.x.memory.buffer, this.x.output(), length).slice();
  }
}
