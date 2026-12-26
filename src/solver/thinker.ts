import type { Move } from "@/strategy/betting";
import { openArms } from "./arms";
import { situationFor } from "./effort";
import { encode, type Decision, type Situation, type Solution } from "./situation";
import { Aborted, solve, type Arm, type SolveOptions } from "./solve";
import { thin } from "./thin";

export interface AskOptions extends SolveOptions {
  /** Agrupa las manos que se juegan igual, salvo esta. */
  thin?: { seat: 0 | 1; hero: number };
}

/** Resuelve situaciones y recuerda las últimas: dentro de una mano se repite la misma pregunta. */
export class Thinker {
  private arms: readonly Arm[] | null = null;
  private readonly known = new Map<string, { iterations: number; stress: boolean; solution: Solution }>();
  private queue: Promise<unknown> = Promise.resolve();
  private asked = { aborted: false };

  /** `most` limita las vueltas de cada cálculo: sirve para elegir jugada, pero entonces no hay cifras. */
  constructor(private readonly open: () => readonly Arm[] = openArms, private readonly most?: number) {}

  /** De una en una: los workers solo guardan una situación. */
  solve(s: Situation, { thin: apart, ...options }: AskOptions): Promise<Solution> {
    const key = fingerprint(s) + (apart ? `.${apart.seat}.${apart.hero}` : "");
    const signal = this.asked;
    const next = this.queue.then(async () => {
      if (signal.aborted) throw new Aborted();
      const old = this.known.get(key);
      if (old && old.iterations >= options.iterations && (old.stress || !options.stress)) return old.solution;
      this.arms ??= this.open();
      const few = apart && thin(s, apart.seat, apart.hero);
      const found = await solve(this.arms, few ? { ...s, ranges: few.ranges } : s, { most: this.most, signal, ...options });
      const solution: Solution = few ? { ...found, situation: s, thin: { hero: apart.hero, reps: few.reps } } : found;
      while (this.known.size >= 6) this.known.delete(this.known.keys().next().value!);
      this.known.delete(key);
      this.known.set(key, { iterations: options.iterations, stress: !!options.stress, solution });
      return solution;
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Enciende los workers y calienta el motor antes de que haga falta. Una pregunta de verdad lo interrumpe. */
  async warm(): Promise<void> {
    if (this.arms) return;
    const ranges = [0, 1].map((p) => Float32Array.from({ length: 1326 }, (_, i) => (i % 11 === p ? 1 : 0)));
    const s = situationFor({ board: [4, 21, 47], ranges: [ranges[0], ranges[1]], pot: 6, stack: 60, observed: [], initiative: 1, pace: "rough" });
    await this.solve(s, { iterations: 40, rough: true }).catch(() => undefined);
  }

  /** Deja lo que esté calculando y lo que espere turno. Lo ya resuelto se conserva. */
  abort() {
    this.asked.aborted = true;
    this.asked = { aborted: false };
  }

  /**
   * Una solución ya calculada de la misma calle que sirva para releer `line`: con los mismos rangos, bote y
   * stack, y con todos esos importes en el árbol. Al pasar de calle ahorra volver a resolver la anterior.
   */
  recall(s: Situation, line: readonly Move[], hero: number, rough = false): Solution | null {
    const same = start(s);
    const near = (a: number, b: number) => Math.abs(a - b) < 0.005 * s.pot;
    for (const { solution } of [...this.known.values()].reverse()) {
      if (solution.situation.board.length !== s.board.length || (solution.rough && !rough) || (solution.thin && solution.thin.hero !== hero) || start(solution.situation) !== same) continue;
      let node: number | undefined = 0;
      for (const m of line) {
        const d: Decision | undefined = node === undefined ? undefined : solution.decisions.get(node);
        const k: number = d?.moves.findIndex((x) => x.kind === m.kind && (m.kind === "fold" || m.kind === "check" || near(x.to, m.to))) ?? -1;
        node = d && k >= 0 ? d.next[k] : undefined;
        if (node === undefined) break;
      }
      if (node !== undefined) return solution;
    }
    return null;
  }

  stop() {
    this.arms?.forEach((a) => a.stop());
    this.arms = null;
    this.known.clear();
  }
}

/** Lo que define la calle al empezar, sin lo que se haya jugado ni con qué detalle se resolvió. */
const start = ({ board, ranges, pot, stack, menus, initiative }: Situation) => fingerprint({ board, ranges, pot, stack, menus, initiative });

function fingerprint(s: Situation): string {
  let [a, b] = [0x811c9dc5, 0x9e3779b9];
  const bits = new Uint32Array(encode(s).buffer);
  for (let i = 0; i < bits.length; i++) {
    a = Math.imul(a ^ bits[i], 0x01000193);
    b = Math.imul(b ^ bits[i], 0x5bd1e995) + (b >>> 15);
  }
  return `${a >>> 0}.${b >>> 0}.${bits.length}`;
}
