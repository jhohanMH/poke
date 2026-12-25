import type { VisionResponse } from "./protocol";

// Punto de entrada de la visión. Fase 3: atender VisionRequest.
const post = (message: VisionResponse) => self.postMessage(message);

post({ type: "ready" });
