/** Evaluador ingenuo e independiente: mejor de las 21 manos de 5 cartas. Solo sirve de juez. */
export function reference5(cards: number[]): number[] {
  const rs = cards.map((c) => (c >> 2) + 2).sort((a, b) => b - a);
  const flush = cards.every((c) => (c & 3) === (cards[0] & 3));
  const groups = [...new Set(rs)].map((r) => [rs.filter((x) => x === r).length, r]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const shape = groups.map((g) => g[0]).join("");
  const order = groups.map((g) => g[1]);
  const wheel = order.join() === "14,5,4,3,2";
  const straight = shape === "11111" && (rs[0] - rs[4] === 4 || wheel);
  const top = wheel ? [5] : order;
  if (straight && flush) return [8, ...top];
  if (shape === "41") return [7, ...order];
  if (shape === "32") return [6, ...order];
  if (flush) return [5, ...order];
  if (straight) return [4, ...top];
  if (shape === "311") return [3, ...order];
  if (shape === "221") return [2, ...order];
  if (shape === "2111") return [1, ...order];
  return [0, ...order];
}
export const compare = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return Math.sign(a[i] - b[i]);
  return 0;
};
export function reference7(cards: number[]): number[] {
  let best = [-1];
  for (let i = 0; i < 7; i++)
    for (let j = i + 1; j < 7; j++) {
      const v = reference5(cards.filter((_, k) => k !== i && k !== j));
      if (compare(v, best) > 0) best = v;
    }
  return best;
}
