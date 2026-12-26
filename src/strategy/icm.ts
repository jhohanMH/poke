/**
 * Premio esperado de cada jugador según sus fichas (modelo de Malmuth-Harville): la probabilidad
 * de quedar primero es proporcional al stack, y lo mismo entre los que quedan para cada puesto.
 * No tiene en cuenta la posición, las ciegas que vienen ni quién juega mejor.
 */
export function icm(stacks: readonly number[], prizes: readonly number[]): number[] {
  const n = stacks.length;
  if (n > 12) throw new RangeError("El reparto por fichas se calcula hasta con 12 jugadores");
  const alive = stacks.filter((s) => s > 0).length;
  const paid = Math.min(prizes.length, n);
  const out = new Array<number>(n).fill(0);
  if (!alive) return out;
  // chance[S] = probabilidad de que los del conjunto S ocupen los primeros |S| puestos.
  const chance = new Float64Array(1 << n);
  const taken = new Float64Array(1 << n);
  const total = stacks.reduce((s, x) => s + Math.max(0, x), 0);
  chance[0] = 1;
  for (let set = 0; set < 1 << n; set++) {
    if (!chance[set]) continue;
    let place = 0;
    for (let b = set; b; b &= b - 1) place++;
    if (place >= paid || place >= alive) continue;
    const left = total - taken[set];
    for (let i = 0; i < n; i++) {
      if (set & (1 << i) || !(stacks[i] > 0)) continue;
      const p = (chance[set] * stacks[i]) / left;
      out[i] += p * prizes[place];
      const next = set | (1 << i);
      chance[next] += p;
      taken[next] = taken[set] + stacks[i];
    }
  }
  // Quienes ya no tienen fichas se reparten los premios que sobran por debajo de los vivos.
  const broke = n - alive;
  if (broke && paid > alive) {
    let rest = 0;
    for (let place = alive; place < paid; place++) rest += prizes[place];
    stacks.forEach((s, i) => {
      if (!(s > 0)) out[i] = rest / broke;
    });
  }
  return out;
}
