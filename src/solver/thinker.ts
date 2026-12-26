import { openArms } from "./arms";
import { encode, type Situation, type Solution } from "./situation";
import { solve, type Arm, type SolveOptions } from "./solve";

/** Resuelve situaciones y recuerda las últimas: dentro de una mano se repite la misma pregunta. */
export class Thinker {
  private arms: readonly Arm[] | null = null;
  private readonly known = new Map<string, { iterations: number; stress: boolean; solution: Solution }>();
  private queue: Promise<unknown> = Promise.resolve();

  /** `most` limita las vueltas de cada cálculo: con menos hay menos cifras, no peores. */
  constructor(private readonly open: () => readonly Arm[] = openArms, private readonly most?: number) {}

  /** De una en una: los workers solo guardan una situación. */
  solve(s: Situation, options: SolveOptions): Promise<Solution> {
    const key = fingerprint(s);
    const next = this.queue.then(async () => {
      const old = this.known.get(key);
      if (old && old.iterations >= options.iterations && (old.stress || !options.stress)) return old.solution;
      this.arms ??= this.open();
      const solution = await solve(this.arms, s, { most: this.most, ...options });
      while (this.known.size >= 6) this.known.delete(this.known.keys().next().value!);
      this.known.delete(key);
      this.known.set(key, { iterations: options.iterations, stress: !!options.stress, solution });
      return solution;
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  stop() {
    this.arms?.forEach((a) => a.stop());
    this.arms = null;
    this.known.clear();
  }
}

function fingerprint(s: Situation): string {
  let [a, b] = [0x811c9dc5, 0x9e3779b9];
  const bits = new Uint32Array(encode(s).buffer);
  for (let i = 0; i < bits.length; i++) {
    a = Math.imul(a ^ bits[i], 0x01000193);
    b = Math.imul(b ^ bits[i], 0x5bd1e995) + (b >>> 15);
  }
  return `${a >>> 0}.${b >>> 0}.${bits.length}`;
}
