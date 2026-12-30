// Aportes acumulados sin antes. Las fichas de retirados siguen en el bote.
// Un tramo con un único aportante se devuelve, incluso si excede varios all-ins.
export function splitPots(chips: readonly number[], folded: readonly number[] = [], antes = 0) {
  if (![...chips,antes].every(v=>Number.isFinite(v) && v>=0)) throw new RangeError("Aporte inválido");
  const layers: {amount:number; eligible:number[]}[] = [];
  const refunds = chips.map(()=>0);
  let previous = 0;
  for (const cap of [...new Set(chips.filter(Boolean))].sort((a,b)=>a-b)) {
    const players = chips.flatMap((v,i)=>v>=cap ? [i] : []);
    const amount = (cap-previous)*players.length;
    if (players.length===1) refunds[players[0]] = amount;
    else layers.push({amount:amount+(previous===0 ? antes : 0),eligible:players.filter(i=>!folded.includes(i))});
    previous = cap;
  }
  if (!layers.length && antes) layers.push({amount:antes,eligible:chips.flatMap((_,i)=>folded.includes(i)?[]:[i])});
  return {layers,refunds};
}
