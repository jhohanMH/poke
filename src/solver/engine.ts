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
  lines(): number;
  error(): number;
  load(horizon: number, from: number, to: number): number;
  plan(horizon: number): void;
  open(me: number, pass: Pass): number;
  close(me: number, pass: Pass): number;
  report(): number;
  preflop_equity(): void;
  preflop_load(): number;
  preflop_run(times: number, horizon: number): void;
  preflop_ease(times: number): void;
  preflop_report(): number;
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

  private write(input: ArrayLike<number>) {
    // La dirección se pide antes que la memoria: pedirla puede ampliarla y dejar inservible la vista.
    const at = this.x.input(input.length);
    new Float64Array(this.x.memory.buffer, at, input.length).set(input);
  }

  /** Carga una situación con las cartas siguientes que quedan entre `from` y `to`, en fracción de todas. */
  load(input: Float64Array, horizon: number, from = 0, to = 1) {
    this.write(input);
    const bad = this.x.load(horizon, from, to);
    if (bad) throw new RangeError(new TextDecoder().decode(new Uint8Array(this.x.memory.buffer, this.x.error(), bad)));
  }

  /** Cambia las vueltas previstas sin perder las dadas. */
  plan(horizon: number) {
    this.x.plan(horizon);
  }

  /**
   * Lo que vale cada mano de `me` en cada línea, con las cartas de esta instancia. Son enteros en una unidad
   * diminuta, para que la suma entre instancias sea exacta y no dependa de cuántas haya.
   */
  open(me: number, pass: Pass): Float64Array {
    const length = this.x.open(me, pass);
    return new Float64Array(this.x.memory.buffer, this.x.lines(), length).slice();
  }

  /** Termina la pasada con la suma de lo que devolvieron todas las instancias. Devuelve el valor medio. */
  close(me: number, pass: Pass, lines: Float64Array): number {
    new Float64Array(this.x.memory.buffer, this.x.lines(), lines.length).set(lines);
    return this.x.close(me, pass);
  }

  /** Decisiones de la calle, según la última pasada que no fuese de aprender de cada jugador. */
  report(): Float32Array {
    return this.read(this.x.report());
  }

  /** Tabla de equity entre clases, por filas. Hace falta una vez, antes de la primera mesa. */
  preflopEquity(table: ArrayLike<number>) {
    this.write(table);
    this.x.preflop_equity();
  }

  /** Prepara una mesa preflop y devuelve cuántas decisiones tiene. */
  preflopLoad(input: ArrayLike<number>): number {
    this.write(input);
    return this.x.preflop_load();
  }

  preflopRun(times: number, horizon: number) {
    this.x.preflop_run(times, horizon);
  }

  /** Reparte la frecuencia entre jugadas que valen casi lo mismo. */
  preflopEase(times: number) {
    this.x.preflop_ease(times);
  }

  preflopReport(): Float32Array {
    return this.read(this.x.preflop_report());
  }

  private read(length: number) {
    return new Float32Array(this.x.memory.buffer, this.x.output(), length).slice();
  }
}
