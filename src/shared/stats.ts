export interface Percentiles {
  n: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

const round = (x: number) => Math.round(x * 100) / 100;

export function percentiles(values: readonly number[]): Percentiles | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number) => round(s[Math.min(s.length - 1, Math.floor(q * s.length))]);
  return { n: s.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: round(s[s.length - 1]) };
}

/** Últimas `capacity` muestras, sin crecer durante una sesión larga. */
export class Samples {
  private readonly values: number[] = [];
  private next = 0;
  constructor(private readonly capacity = 600) {}
  push(value: number) {
    this.values[this.next] = value;
    this.next = (this.next + 1) % this.capacity;
  }
  summary() {
    return percentiles(this.values);
  }
}
