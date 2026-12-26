"use client";

import { useState } from "react";
import { rangeAfter, seatName, spotKey, trusted, type PreflopAct, type PreflopTable } from "@/gto/preflop-tables";
import { ActionGrid } from "./ActionGrid";

const select = "h-12 w-full min-w-0 rounded-xl bg-felt px-3 text-base text-ink";
/** «el botón», «UTG»: para meterlo en una frase. */
const who = (p: number, n: number) => {
  const name = seatName(p, n);
  return name === "Botón" ? "el botón" : name.startsWith("Ciega") ? `la ${name.toLowerCase()}` : name;
};

/** La línea hasta mi decisión, dicha como en la mesa. */
export function lineText(me: number, line: readonly PreflopAct[], n: number): string {
  const act = (a: PreflopAct, verb: string) => (a.kind === "allin" ? `${who(a.player, n)} va all-in` : `${verb} ${who(a.player, n)}`);
  const [a, b, c] = line;
  if (!a) return me === n - 2 ? "Todos se han retirado" : "Nadie ha entrado";
  if (!b) return a.kind === "call" ? "La pequeña solo completa" : `${act(a, "Sube").replace(/^\p{Ll}/u, (x) => x.toUpperCase())}`;
  if (a.player === me) return `${a.kind === "call" ? "Completo" : "Subo"} y ${act(b, a.kind === "call" ? "sube" : "resube")}`;
  if (b.kind === "call") return `Sube ${who(a.player, n)} y paga ${who(b.player, n)}`;
  return `Resubo a ${who(a.player, n)} y ${c.kind === "allin" ? "va all-in" : "vuelve a subir"}`;
}
const GROUPS = [
  ["Entro el primero", (l: readonly PreflopAct[]) => l.length === 0],
  ["Ya ha entrado alguien", (l: readonly PreflopAct[]) => l.length === 1],
  ["Me contestan", (l: readonly PreflopAct[], me: number) => l.length > 1 && l.some((a) => a.player === me)],
  ["Una subida y alguien que paga", (l: readonly PreflopAct[], me: number) => l.length > 1 && !l.some((a) => a.player === me)],
] as const;

const KIND = { c: "call", r: "raise", a: "allin" } as const;
/** Todas las decisiones que tiene la tabla para un puesto, en el orden en que se dan. */
export function linesFor(table: PreflopTable, me: number): PreflopAct[][] {
  return [...table.spots.keys()].flatMap((key) => {
    const [player, path] = key.split("|");
    if (Number(player) !== me) return [];
    return [path ? path.split(",").map((s): PreflopAct => ({ player: Number(s[0]), kind: KIND[s[1] as "c" | "r" | "a"] })) : []];
  });
}

/** Una mesa resuelta: se elige el puesto y lo que ha pasado, y sale qué hacer con cada mano. */
export function TableView({ table }: { table: PreflopTable }) {
  const n = table.players;
  const [seat, setMe] = useState(Math.max(0, n - 3));
  const me = Math.min(seat, n - 1);
  const [line, setLine] = useState("");
  const [picked, setPicked] = useState<number | null>(null);
  const lines = linesFor(table, me);
  // Al cambiar de puesto o de mesa puede que esa línea ya no exista.
  const now = lines.find((l) => spotKey(me, l) === `${me}|${line}`) ?? lines[0];
  const spot = table.spots.get(spotKey(me, now))!;
  const check = now.length === 1 && now[0].kind === "call";
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-[2fr_3fr] gap-2">
        <label className="flex flex-col gap-1 text-sm text-muted">Tu puesto
          <select className={select} value={me} onChange={(e) => setMe(Number(e.target.value))}>{Array.from({ length: n }, (_, p) => <option key={p} value={p}>{seatName(p, n)}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted">Qué ha pasado
          <select className={select} value={spotKey(me, now).split("|")[1]} onChange={(e) => setLine(e.target.value)}>
            {GROUPS.map(([label, test]) => {
              const some = lines.filter((l) => test(l, me));
              return some.length > 0 && <optgroup key={label} label={label}>{some.map((l) => <option key={spotKey(me, l)} value={spotKey(me, l).split("|")[1]}>{lineText(me, l, n)}</option>)}</optgroup>;
            })}
          </select>
        </label>
      </div>
      <div className="rounded-2xl bg-panel p-3">
        <ActionGrid spot={spot} sure={trusted(table, me, now)} weights={rangeAfter(table, me, now) ?? undefined} check={check} name={`${seatName(me, n)}. ${lineText(me, now, n)}`} picked={picked} onPick={setPicked} />
      </div>
      <p className="text-xs text-muted">El EV va en ciegas, frente a {check ? "pasar" : "retirarse"}. Lo que casi nadie hace en ese puesto va sin cifra.</p>
    </div>
  );
}
