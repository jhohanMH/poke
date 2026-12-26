import { readFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { parseCards } from "../../src/shared/cards";
import { parseCombos } from "../../src/gto/range-parser";
import type { Move, MoveKind } from "../../src/strategy/betting";
import { situationFor, type Pace } from "../../src/solver/effort";
import { LocalArm, type Arm, type Load, type Reply, type Step } from "../../src/solver/solve";
import type { Situation } from "../../src/solver/situation";

export interface SpotEntry {
  id: string; tuned?: boolean; board: string; ranges: [string, string]; pot: number; stack: number; seat: 0 | 1; initiative: 0 | 1 | null; line: string[];
}
const file = JSON.parse(readFileSync("validation/spots.json", "utf8")) as { ranges: Record<string, string>; spots: SpotEntry[] };
export const SPOTS = file.spots;

/** La situación tal como la prepara la app para decidir en ese punto. */
export function situation(s: SpotEntry, pace: Pace = "figure"): { situation: Situation; observed: Move[] } {
  const observed = s.line.map((t): Move => {
    const [kind, to] = t.split(" ");
    return { kind: kind as MoveKind, to: to ? Number(to) : 0, allIn: Number(to) >= s.stack };
  });
  const [a, b] = s.ranges.map((r) => parseCombos(file.ranges[r]));
  return { situation: situationFor({ board: parseCards(s.board), ranges: [a, b], pot: s.pot, stack: s.stack, observed, initiative: s.initiative, pace }), observed };
}

type Ask = { type: "load"; x: Load } | { type: "plan"; x: number } | { type: "step"; x: Step } | { type: "report" };

/** Los mismos workers que reparte la app, pero de Node. */
export function nodeArms(count: number): Arm[] {
  return Array.from({ length: count }, () => {
    const worker = new Worker(new URL(import.meta.url), { workerData: "arm", execArgv: ["--import", "tsx"] });
    const waiting: ((x: never) => void)[] = [];
    worker.on("message", (m) => waiting.shift()!(m as never));
    worker.on("error", (e) => {
      throw e;
    });
    const ask = <T,>(message: Ask) => new Promise<T>((resolve) => {
      waiting.push(resolve as (x: never) => void);
      worker.postMessage(message);
    });
    return { speed: 1, load: (x) => ask<void>({ type: "load", x }), plan: (x) => ask<void>({ type: "plan", x }), step: (x) => ask<Reply>({ type: "step", x }), report: () => ask<Float32Array>({ type: "report" }), stop: () => void worker.terminate() } satisfies Arm;
  });
}
if (!isMainThread && workerData === "arm") {
  const arm = new LocalArm();
  parentPort!.on("message", async (m: Ask) => parentPort!.postMessage(m.type === "load" ? await arm.load(m.x) : m.type === "plan" ? await arm.plan(m.x) : m.type === "step" ? await arm.step(m.x) : await arm.report()));
}
