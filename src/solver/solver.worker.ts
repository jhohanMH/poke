import { LocalArm, type Load, type Reply, type Step } from "./solve";

export type SolverRequest = { type: "load"; job: Load } | { type: "plan"; horizon: number } | { type: "step"; step: Step } | { type: "report" };
export type SolverResponse = { ok: true; reply: Reply | Float32Array | null } | { ok: false; message: string };

const arm = new LocalArm();

self.onmessage = async ({ data }: MessageEvent<SolverRequest>) => {
  try {
    const reply = data.type === "load" ? (await arm.load(data.job), null) : data.type === "plan" ? (await arm.plan(data.horizon), null) : data.type === "step" ? await arm.step(data.step) : await arm.report();
    const response: SolverResponse = { ok: true, reply };
    const buffer = reply instanceof Float32Array ? reply.buffer : reply?.lines?.buffer;
    self.postMessage(response, buffer ? { transfer: [buffer] } : undefined);
  } catch (error) {
    self.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) } satisfies SolverResponse);
  }
};
