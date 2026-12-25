import type { EngineResponse } from "./protocol";

// Punto de entrada del motor matemático. Fase 2: atender EngineRequest.
const post = (message: EngineResponse) => self.postMessage(message);

post({ type: "ready" });
