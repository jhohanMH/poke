import { analyse } from "./analyse";
import { runBenchmark } from "./benchmark";
import type { EngineRequest, EngineResponse, EquityRequest } from "./protocol";

const post = (message: EngineResponse) => self.postMessage(message);

// Si llegan varias peticiones mientras se calcula, solo interesa la última.
let pending: EquityRequest | null = null;

function run() {
  const request = pending;
  pending = null;
  if (!request) return;
  try {
    post(analyse(request));
  } catch (error) {
    post({ type: "error", id: request.id, message: error instanceof Error ? error.message : String(error) });
  }
}

self.onmessage = ({ data }: MessageEvent<EngineRequest>) => {
  if (data.type === "benchmark") {
    post({ type: "benchmark", id: data.id, result: runBenchmark() });
    return;
  }
  if (!pending) setTimeout(run, 0);
  pending = data;
};

post({ type: "ready" });
