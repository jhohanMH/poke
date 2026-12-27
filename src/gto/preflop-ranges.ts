import data from "./data/push-fold.json";
import { CLASS_COMBOS } from "./hand-index";

/**
 * Fuentes:
 * - Push/fold mano a mano: equilibrio calculado por `scripts/solve-push-fold.mts`, con su
 *   explotabilidad guardada por stack. Contrastado con https://www.holdemresources.net/hune.
 *   Es solución de ESE juego: SB all-in o fold, sin ante, sin ICM y con dos jugadores.
 * - Rango por porcentaje: orden de las 169 manos por equity contra una mano cualquiera.
 *   Es una parametrización para simular rivales, NO una estrategia GTO.
 */
export const PUSH_FOLD_STACKS: readonly number[] = data.stacks.map((s) => s.stack);
export const VERSUS_RANDOM: readonly number[] = data.versusRandom;

const ORDER = VERSUS_RANDOM.map((_, i) => i).sort((a, b) => VERSUS_RANDOM[b] - VERSUS_RANDOM[a]);

/** Las mejores manos hasta cubrir `fraction` (0..1); la última puede entrar con peso parcial. */
export function topRange(fraction: number): Float32Array {
  const out = new Float32Array(169);
  let left = Math.min(1, Math.max(0, fraction)) * 1326;
  for (const i of ORDER) {
    if (left <= 0) break;
    out[i] = Math.min(1, left / CLASS_COMBOS[i]);
    left -= CLASS_COMBOS[i];
  }
  return out;
}

export interface PushFold {
  stack: number;
  push: Float32Array;
  call: Float32Array;
  exploitabilityBb: number;
}

/** Solución del stack calculado más próximo, o null fuera de 2 a 20 ciegas. */
export function pushFold(stackBb: number): PushFold | null {
  if (!(stackBb >= PUSH_FOLD_STACKS[0] && stackBb <= PUSH_FOLD_STACKS[PUSH_FOLD_STACKS.length - 1])) return null;
  const s = data.stacks.reduce((a, b) => (Math.abs(b.stack - stackBb) < Math.abs(a.stack - stackBb) ? b : a));
  return {
    stack: s.stack,
    push: Float32Array.from(s.push, (x) => x / 100),
    call: Float32Array.from(s.call, (x) => x / 100),
    exploitabilityBb: s.exploitabilityBb,
  };
}
