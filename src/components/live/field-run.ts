import { fieldSteps, type FieldAsk } from "@/strategy/field";

// El WebView en segundo plano recibe fotogramas aunque los temporizadores
// se suspendan. Cada fotograma avanza solo la consulta que sigue vigente.
export class FieldRun {
  private key = "";
  private job?: ReturnType<typeof fieldSteps>;
  private start = 0;
  private frames = 0;

  advance(ask: FieldAsk | null, now = () => performance.now()) {
    const key = ask ? JSON.stringify(ask) : "";
    const at = now();
    if (this.key !== key) {
      this.key = key;
      this.job = ask ? fieldSteps(ask) : undefined;
      this.start = at;
      this.frames = 0;
    }
    if (!this.job) return;
    const frames = ++this.frames;
    try {
      do {
        const next = this.job.next();
        if (next.done) {
          this.job = undefined;
          return {key,frames,ms:Math.round(now()-this.start),result:next.value};
        }
      } while (now()-at < 14);
    } catch {
      this.job = undefined;
      return {key,frames,ms:Math.round(now()-this.start),result:null};
    }
  }
}
