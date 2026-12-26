import { parseCard, RANKS } from "@/shared/cards";
import { CLASS_NAMES, comboIndex, expandClasses } from "./hand-index";

const rank = (ch: string) => RANKS.indexOf(ch.toUpperCase() as (typeof RANKS)[number]);
const INDEX = new Map(CLASS_NAMES.map((n, i) => [n, i]));

/**
 * Notación habitual: `22+`, `A2s+`, `KTo+`, `T9s`, `AK`, `99-66`, `A5s-A2s`, con peso `AJo:0.5`.
 * Devuelve el peso de cada una de las 169 manos.
 */
export function parseRange(text: string): Float32Array {
  const out = new Float32Array(169);
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    const m = /^([2-9TJQKA])([2-9TJQKA])([so]?)(\+|-([2-9TJQKA])([2-9TJQKA])([so]?))?(?::(\d*\.?\d+))?$/i.exec(raw);
    if (!m) throw new SyntaxError(`Rango no válido: ${raw}`);
    const [, h, l, kind, tail, h2, l2, kind2] = m;
    const weight = m[8] === undefined ? 1 : Number(m[8]);
    if (weight > 1) throw new SyntaxError(`El peso debe estar entre 0 y 1: ${raw}`);
    const hi = Math.max(rank(h), rank(l));
    const lo = Math.min(rank(h), rank(l));
    const pair = hi === lo;
    if (pair && kind) throw new SyntaxError(`Una pareja no puede ser suited ni offsuit: ${raw}`);
    const set = (a: number, b: number) => {
      const name = RANKS[a] + RANKS[b];
      const names = a === b ? [name] : kind ? [name + kind.toLowerCase()] : [`${name}s`, `${name}o`];
      for (const n of names) out[INDEX.get(n)!] = weight;
    };
    if (!tail) set(hi, lo);
    else if (tail === "+") {
      if (pair) for (let r = lo; r < 13; r++) set(r, r);
      else for (let r = lo; r < hi; r++) set(hi, r);
    } else {
      const a = Math.max(rank(h2), rank(l2));
      const b = Math.min(rank(h2), rank(l2));
      if ((a === b) !== pair || (!pair && a !== hi) || kind.toLowerCase() !== kind2.toLowerCase())
        throw new SyntaxError(`Extremos incompatibles: ${raw}`);
      for (let r = Math.min(lo, b); r <= Math.max(lo, b); r++) set(pair ? r : hi, r);
    }
  }
  return out;
}

const EXPLICIT = /^((?:[2-9TJQKA][cdhs]){2})(?::(\d*\.?\d+))?$/i;

/**
 * Como `parseRange`, pero por las 1326 combinaciones. Admite además manos concretas, `AsJs` o
 * `AsJs:0.5`, para razonar sobre palos.
 */
export function parseCombos(text: string): Float32Array {
  const tokens = text.split(/[\s,]+/).filter(Boolean);
  const out = expandClasses(parseRange(tokens.filter((t) => !EXPLICIT.test(t)).join(",")));
  for (const token of tokens) {
    const m = EXPLICIT.exec(token);
    if (!m) continue;
    const [a, b] = [parseCard(m[1].slice(0, 2)), parseCard(m[1].slice(2))];
    const weight = m[2] === undefined ? 1 : Number(m[2]);
    if (a === b) throw new SyntaxError(`Combinación repetida: ${token}`);
    if (weight > 1) throw new SyntaxError(`El peso debe estar entre 0 y 1: ${token}`);
    out[comboIndex(a, b)] = weight;
  }
  return out;
}
