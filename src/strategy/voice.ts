import { RANKS, rankOf, suitOf, type Card } from "@/shared/cards";
import type { Doubt } from "@/solver/verdict";
import type { Analysis, Option, Threshold } from "./analyse-spot";
import { ASSUMPTIONS } from "./assumptions";
import type { Move } from "./betting";
import type { Group, HandReading, Made } from "./hand-reading";
import type { ActionReading, Mix } from "./read-line";
import { shownBets, tally, trend, type Beliefs, type TrendKey } from "./tendencies";

/**
 * Convierte un análisis en lo que pensaría en voz alta quien lo juega. Aquí no se calcula nada: cada
 * frase sale de un número del análisis, y si una jugada va sin cifra se dice por qué y se razona con el
 * rango, la mesa y los bloqueadores. `tests/voice.test.ts` comprueba que nunca se cuele una cifra negada.
 */
export interface Explanation {
  headline: string;
  thoughts: string[];
  audit: Audit;
}

/** Lo mismo, en frío: para comprobar la decisión sin fiarse de la redacción. */
export interface Audit {
  why: string;
  against: string;
  value: string;
  invalidates: string[];
}

export interface VoiceContext {
  hero: readonly [Card, Card];
  board: readonly Card[];
  beliefs: Beliefs;
  /** «BB» o «fichas». */
  unit: string;
  /** El análisis de la calle anterior de la misma mano. */
  previous?: Analysis;
}

const RANK_PLURAL = ["doses", "treses", "cuatros", "cincos", "seises", "sietes", "ochos", "nueves", "dieces", "jotas", "damas", "reyes", "ases"];
const SUITS = ["tréboles", "diamantes", "corazones", "picas"];
const STREET: Record<number, string> = { 3: "flop", 4: "turn", 5: "river" };
export const rankText = (r: number) => (RANKS[r] === "T" ? "10" : RANKS[r]);

const one = new Intl.NumberFormat("es", { maximumFractionDigits: 1 });
const two = new Intl.NumberFormat("es", { maximumFractionDigits: 2 });
export const num = (x: number) => one.format(Math.abs(x) < 0.05 ? 0 : x);
export const pct = (x: number) => `${Math.round(x * 100)}\u00a0%`;
/**
 * Con qué frecuencia usa el equilibrio una jugada con esta mano, sin número: en dos soluciones igual de
 * buenas la misma mano puede mezclar de otra forma, así que un porcentaje diría más de lo que se sabe.
 */
export const often = (p: number) => (p >= 0.85 ? "casi siempre" : p >= 0.5 ? "la mayoría de las veces" : p >= 0.15 ? "a veces" : p >= 0.05 ? "pocas veces" : "casi nunca");
/** «41 de cada 100», para no llenar el texto de porcentajes. */
const outOf = (x: number) => `${Math.round(x * 100)} de cada 100`;
const list = (items: readonly string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Say = <T>(...options: readonly T[]) => T;

/** Elige siempre la misma variante para la misma situación: varía entre manos, no entre lecturas. */
function picker(seed: number): Say {
  let s = seed >>> 0;
  return (...options) => {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) >>> 0;
    s = (s ^ (s >>> 12)) >>> 0;
    return options[s % options.length];
  };
}

export function fractionName(f: number): string {
  const names: [number, string][] = [
    [0.25, "un cuarto de bote"], [0.33, "un tercio de bote"], [0.5, "medio bote"], [0.66, "dos tercios de bote"],
    [0.75, "tres cuartos de bote"], [1, "el bote"], [1.5, "bote y medio"], [2, "dos botes"],
  ];
  const near = names.reduce((a, b) => (Math.abs(b[0] - f) < Math.abs(a[0] - f) ? b : a));
  return Math.abs(near[0] - f) < 0.06 * Math.max(1, f) ? near[1] : `${num(f)} veces el bote`;
}

/** Nombre de una jugada mía en infinitivo, con su tamaño. */
export function moveName(m: Move, toCall: number, unit = ""): string {
  const u = unit ? ` ${unit}` : "";
  switch (m.kind) {
    case "fold": return "retirarme";
    case "check": return "pasar";
    case "call": return `pagar ${num(toCall)}${u}`;
    case "bet": return m.allIn ? `ir all-in por ${num(m.to)}${u}` : `apostar ${num(m.to)}${u}`;
    case "raise": return m.allIn ? `ir all-in hasta ${num(m.to)}${u}` : `subir a ${num(m.to)}${u}`;
  }
}

/** Mi mano dicha en una frase, con el verbo: «no tengo nada ligado» no admite «tengo» delante. */
export function handName(h: HandReading, hero: readonly [Card, Card], board: readonly Card[], verb = "tengo"): string {
  const ranks = hero.map(rankOf);
  const pocket = ranks[0] === ranks[1];
  const paired = pocket ? ranks[0] : ranks.find((r) => board.some((c) => rankOf(c) === r));
  const kicker = h.kicker !== null && h.kicker >= 0 ? rankText(h.kicker) : null;
  const of = paired !== undefined ? RANK_PLURAL[paired] : "";
  const over = h.overcards === 2 ? "dos cartas por encima de la mesa" : h.overcards === 1 ? "una carta por encima de la mesa" : null;
  const draws: string[] = [];
  if (h.flushDraw) draws.push(h.flushDraw === "nut" ? "proyecto al color más alto" : "proyecto de color");
  if (h.straightOuts >= 2) draws.push("escalera por las dos puntas");
  else if (h.straightOuts === 1) draws.push("escalera a una sola carta");
  if (h.made === "board") return `${verb} lo mismo que enseña la mesa`;
  if (h.made === "aceHigh" || h.made === "highCard") {
    if (draws.length) return `${verb} ${list(draws)}${over ? `, con ${over}` : ""}`;
    return h.made === "aceHigh" ? `solo ${verb} as alto` : `no ${verb} nada ligado${over && board.length < 5 ? `, aunque sí ${over}` : ""}`;
  }
  const made: Record<Exclude<Made, "aceHigh" | "highCard" | "board">, string> = {
    straightFlush: "escalera de color", quads: "póker", fullHouse: "full", flush: "color", straight: "escalera",
    set: `trío de ${of} con pareja en la mano`, trips: `trío de ${of}${kicker ? ` con kicker ${kicker}` : ""}`,
    twoPair: "doble pareja con mis dos cartas",
    overpair: `${of}, por encima de toda la mesa`,
    topPair: `la pareja más alta, ${of}${kicker ? ` con kicker ${kicker}` : ""}`,
    midPair: `una pareja intermedia, ${of}${kicker ? ` con kicker ${kicker}` : ""}`,
    lowPair: `la pareja más baja, ${of}`,
    underpair: `${of}, con cartas más altas en la mesa`,
  };
  return `${verb} ${made[h.made]}${draws.length ? `, y además ${list(draws)}` : ""}`;
}

const GROUP_NAME: Record<Group, string> = {
  strong: "dobles parejas o mejor", top: "parejas altas", pair: "parejas menores", draw: "proyectos", air: "manos sin nada",
};
/** «sobre todo parejas altas (45 %), parejas menores (23 %) y proyectos (15 %)». */
export function mixText(mix: Mix): string {
  const top = (Object.entries(mix) as [Group, number][]).filter(([, x]) => x >= 0.08).sort((a, b) => b[1] - a[1]);
  return list(top.map(([g, x]) => `${GROUP_NAME[g]} (${pct(x)})`));
}

const WITH: Record<Group, string> = {
  strong: "con doble pareja o mejor", top: "con una pareja alta", pair: "con una pareja menor", draw: "con un proyecto", air: "sin nada",
};

export function actionText(r: ActionReading, unit: string): string {
  switch (r.move.kind) {
    case "check": return "pasa";
    case "call": return `paga ${num(r.toCall)} ${unit}`;
    case "bet": return `apuesta ${num(r.move.to)} ${unit}`;
    case "raise": return `sube a ${num(r.move.to)} ${unit}`;
    case "fold": return "se retira";
  }
}

/** Lo que cuenta una acción suya: el grupo que más la hace y el que menos. */
function readingText(r: ActionReading, unit: string): string | null {
  const known = (Object.entries(r.byGroup) as [Group, number | null][]).filter((x): x is [Group, number] => x[1] !== null && r.before[x[0]] >= 0.04);
  if (known.length < 2) return null;
  const most = known.reduce((a, b) => (b[1] > a[1] ? b : a));
  const least = known.reduce((a, b) => (b[1] < a[1] ? b : a));
  if (most[1] - least[1] < 0.12) {
    // Una acción que casi nadie haría dice poco en frecuencias y mucho en lo que deja detrás.
    const [group] = known.reduce((a, b) => (Math.abs(r.after[b[0]] - r.before[b[0]]) > Math.abs(r.after[a[0]] - r.before[a[0]]) ? b : a));
    const [before, after] = [r.before[group], r.after[group]];
    if (Math.abs(after - before) < 0.1) return null;
    return `En el ${STREET[r.street]} ${actionText(r, unit)}, y eso cambia lo que le queda: ${GROUP_NAME[group]}, del ${pct(before)} al ${pct(after)}.`;
  }
  return `En el ${STREET[r.street]} ${actionText(r, unit)}: ${WITH[most[0]]} lo haría ${outOf(most[1])} veces; ${WITH[least[0]]}, ${least[1] < 0.015 ? "casi nunca" : `solo ${Math.round(100 * least[1])}`}.`;
}

const TREND_NAME: Record<TrendKey, [string, string]> = {
  fold: ["se retira más de la cuenta", "se retira menos de la cuenta"],
  raise: ["sube más de lo normal", "sube menos de lo normal"],
  bluff: ["farolea más de la cuenta", "farolea poco"],
  value: ["apuesta sus manos buenas sin esconderlas", "se guarda las manos buenas"],
};
export const trendName = (key: TrendKey, more: boolean) => TREND_NAME[key][more ? 0 : 1];

/** Lo que se sabe del rival, con recuento. null si no se ha visto nada. */
export function trendText(b: Beliefs, key: TrendKey): string | null {
  const kind = key === "fold" ? "fold" : key === "raise" ? "raise" : "bet";
  const t = tally(b, kind);
  if (!t.chances) return null;
  const { more } = trend(b, key);
  const sure = Math.max(more, 1 - more);
  const times = `${t.times} de ${t.chances} ${t.chances === 1 ? "vez" : "veces"}`;
  const count = key === "fold" ? `Se ha retirado ${times} ante una apuesta; lo esperable eran ${num(t.expected)}`
    : key === "raise" ? `Ha subido ${times}; lo esperable eran ${num(t.expected)}`
    : `Ha apostado ${times} que pudo; lo esperable eran ${num(t.expected)}`;
  if (sure < 0.65) return `${count}. No me dice nada todavía.`;
  return `${count}. ${sure < 0.8 ? "Me huele a que" : sure < 0.95 ? "Diría que" : "Tengo claro que"} ${trendName(key, more > 0.5)} (${sure > 0.99 ? `más del ${pct(0.99)}` : pct(sure)}).`;
}

/** Tendencias de las que depende la jugada, primero la que más pesa. */
function relevant(a: Analysis): TrendKey[] {
  if (a.toCall > 0) return ["bluff", "value"];
  return a.options.some((o) => o.responses.some((r) => r.kind === "fold")) ? ["fold", "raise"] : ["bluff", "fold"];
}

/** Lo que tendría que pasar para cambiar de jugada, en algo que se puede contar en la mesa. */
function thresholdText(t: Threshold): string {
  const than = `${t.at < t.now ? "menos" : "más"} de ${outOf(t.at)} veces`;
  return t.key === "fold" ? `se retira ${than} (en la solución, ${Math.round(100 * t.now)})`
    : `gano a ${t.at < t.now ? "menos" : "más"} de ${outOf(t.at)} de las manos con las que apuesta (calculo ${Math.round(100 * t.now)})`;
}

/** Por qué una jugada va sin cifra. */
export const DOUBTS: Record<Doubt | "line", string> = {
  early: "todavía la estoy calculando",
  rare: "el equilibrio casi nunca pasa por aquí, así que no fija un número",
  unsettled: "el número todavía se movía al terminar el cálculo",
  fragile: "lo he resuelto dos veces y sale distinto: hay varias formas igual de buenas de jugar esto",
  narrow: "con tan pocas manos en un rango hay muchas soluciones igual de buenas y cada una da su número",
  huge: "vale varios botes y cuánto acabo cobrando depende de detalles que no controlo",
  line: "esta línea casi no existe en el equilibrio",
};

export function explain(a: Analysis, ctx: VoiceContext): Explanation {
  const { hero, board, beliefs, unit, previous } = ctx;
  const { verdict, options, pot, toCall } = a;
  const say = picker([...hero, ...board].reduce((s, c) => s * 53 + c + 1, options.length * 7 + (verdict.pick ?? 11)));
  const pick = verdict.pick === null ? null : options[verdict.pick];
  const money = (x: number) => `${num(x)} ${unit}`;
  const ev = (x: number) => `${x > 0.05 ? "+" : ""}${money(x)}`;
  const name = (o: Option) => moveName(o.move, toCall, unit);
  const size = (o: Option) => (o.move.kind === "bet" && !o.move.allIn ? `, ${fractionName(o.move.to / pot)}` : "");
  const river = a.street === 5;
  const his = a.readings.filter((r) => !r.mine);
  const last = his[his.length - 1];
  const out: string[] = [];

  // Si la carta nueva cambia lo que pensaba en la calle anterior, eso va primero.
  const changed = previous && previous.street < a.street ? continuity(previous, a) : null;
  if (changed) out.push(changed);
  out.push([`${cap(handName(a.hand, hero, board, say("tengo", "llevo")))}.`, standing(a, say), boardText(a, hero, say)].filter(Boolean).join(" "));

  // Cómo ha llegado él hasta aquí: solo las acciones que de verdad estrechan su rango.
  const told = his.map((r) => ({ r, text: readingText(r, unit), weight: Math.abs(r.after.air - r.before.air) + Math.abs(r.after.strong - r.before.strong) }))
    .filter((x) => x.text && x.weight > 0.04).sort((x, y) => y.weight - x.weight).slice(0, 2).sort((x, y) => his.indexOf(x.r) - his.indexOf(y.r));
  out.push(`${told.length ? told.map((x) => x.text).join(" ") : last ? "Lo que ha hecho hasta ahora no descarta gran cosa." : "Todavía no ha hecho nada que lo delate."} Le quedan ${mixText(a.mix.his)}.`);

  if (verdict.why === "line") out.push(`${say("Aquí me callo la cifra.", "No voy a inventarme un número.")} Esta línea casi no existe en el equilibrio: llega ${a.reached < 0.005 ? "menos de 1 de cada 200" : `${num(100 * a.reached)} de cada 100`} veces. ${say("O se ha equivocado o sabe algo que yo no, y cualquier rango que le ponga sería a ojo.", "Quien juega así no sigue el guion con el que yo cuento, así que su rango es una suposición.")}`);

  if (toCall > 0 && a.needed !== null) {
    const price = `Pongo ${num(toCall)} para un bote que se queda en ${num(pot + toCall)}: me basta con ganar ${outOf(a.neededChips ?? a.needed)}`;
    const mine = `${Math.round(100 * a.equity)}${river ? "" : " si se viera hasta el final"}`;
    // Pagar antes del river deja mano por jugar, y quién hable primero cambia lo que vale.
    const later = river || a.behind <= toCall ? "" : a.seat === 0 ? " Y si pago, en la próxima carta vuelvo a hablar primero." : " Si pago, en la próxima carta hablo después de él, que ayuda.";
    if (a.neededChips !== null && a.needed - a.neededChips > 0.015) out.push(`${price} si solo contasen las fichas. Con los premios en juego necesito ${Math.round(100 * a.needed)}, porque perderlas me cuesta más de lo que me da ganarlas. Calculo ${mine}.${later}`);
    else out.push(`${price}, y calculo ${mine}.${later}`);
  } else out.push([
    a.seat === 0 ? say("Hablo primero: si paso, decide él.", "Me toca hablar primero, sin saber qué quiere hacer.")
      : river ? say("Hablo el último: si paso, se enseñan las cartas.", "Cierro yo la mano: pasar es verlas ya.")
      : say("Hablo el último: si paso, veo la siguiente gratis.", "Tengo la última palabra, así que pasar me regala una carta."),
    river ? "" : a.behind / pot < 1.5 ? `Quedan ${num(a.behind)} ${unit} detrás para un bote de ${num(pot)}: ${say("cualquier apuesta seria ya nos compromete a los dos", "si empiezo a apostar, acabamos metiendo todo")}.`
      : a.behind / pot > 6 ? `Quedan ${num(a.behind / pot)} botes detrás: ${say("hay mucho por ganar si ligo y mucho por perder si me enamoro de una pareja", "sitio de sobra para que esto se ponga caro")}.` : "",
  ].filter(Boolean).join(" "));

  const edge = pick ? nutText(a, pick) : "";
  const block = blockerText(a, hero);
  if (edge || block) out.push([edge, block].filter(Boolean).join(" "));

  const known = relevant(a).map((k) => trendText(beliefs, k)).filter((x): x is string => x !== null);
  const shown = shownBets(beliefs);
  if (known.length) out.push(`${known[0]}${toCall > 0 && shown.bluff + shown.value > 0 ? ` De las apuestas que ha enseñado, ${shown.bluff} de ${shown.bluff + shown.value} eran farol.` : ""}`);
  else if (beliefs.seen.length) out.push(say("Lo que le he visto no dice nada de este momento, así que juego como contra un desconocido.", "Tengo alguna acción suya vista, pero ninguna que me ayude aquí."));

  const words = { say, name, ev, money, size };
  if (pick) out.push(reason(a, pick, words));
  else out.push(guess(a, words));

  const base = options[verdict.base];
  const moved = a.thresholds.find((t) => t.to === verdict.pick);
  if (verdict.switched === "read" && moved) out.push(`Sin conocerlo haría otra cosa: ${name(base)}. Pero eso deja de ser lo mejor si ${thresholdText(moved)}, y con lo que le he visto le doy ${outOf(moved.sure!)} a que ya pasa de ahí. Mi listón es ${Math.round(100 * ASSUMPTIONS.switchAt)}: cambio de plan. La cifra me la guardo, porque su frecuencia exacta no la sé.`);
  else if (verdict.switched === "prizes") out.push(`Mirando solo fichas pagaría. Con lo que se juega en premios, no me llega: necesito ${Math.round(100 * a.needed!)} de cada 100 y tengo ${Math.round(100 * a.equity)}.`);
  else if (pick && verdict.why && verdict.why !== "line") out.push(`${say("La cifra me la guardo:", "No doy número:")} ${DOUBTS[verdict.why]}. ${say("La jugada sí la veo clara.", "Lo que sí sale siempre arriba es esta jugada.")}`);

  const other = options[verdict.runnerUp];
  if (pick && verdict.kind === "number" && verdict.even && other !== pick)
    out.push(`${say("Sinceramente, entre eso y", "Tampoco pondría la mano en el fuego: entre eso y")} ${name(other)} hay ${verdict.gap! >= 0.05 ? money(verdict.gap!) : `menos de ${money(0.1)}`}, y mi margen de error es ${money(a.margin)}. ${say("Cualquiera de las dos vale.", "Si juegas la otra, no es un error.")}`);
  const [flip] = a.thresholds.filter((t) => t.to !== verdict.pick && Math.abs(t.at - t.now) < 0.25);
  if (pick && flip && !verdict.switched) out.push(`${say("Cambio de idea si", "La cosa cambia si")} ${thresholdText(flip)}. Entonces, ${name(options[flip.to])}.`);

  return { headline: pick ? `${verdict.kind === "number" ? cap(name(pick)) : `Me inclino por ${name(pick)}`}${size(pick)}` : "Sin cifra: juega lo simple", thoughts: out, audit: audit(a, pick, words) };
}

const ANSWER: Record<string, string> = { fold: "se retira", call: "paga", raise: "sube a", check: "pasa", bet: "apuesta" };

function audit(a: Analysis, pick: Option | null, { name, ev, money }: Words): Audit {
  const { options, verdict, pot, toCall } = a;
  const other = options[verdict.runnerUp];
  const line = (o: Option) => (o.move.kind === "fold" ? "retirarme es el cero de la cuenta" : o.ev === null ? `${name(o)} va sin cifra: ${DOUBTS[o.doubt ?? "rare"]}` : `${name(o)} da ${ev(o.ev)}`);
  const call = options.find((o) => o.move.kind === "call");
  const parts = pick?.move.kind === "fold" ? (call?.ev ? `Pagar da ${ev(call.ev)}: por eso me retiro.` : null)
    : pick && pick.ev !== null && pick.responses.length
    ? `${ev(pick.ev)} de media. Él ${list(pick.responses.filter((r) => r.probability >= 0.005).map((r) => `${ANSWER[r.kind]}${r.kind === "raise" || r.kind === "bet" ? ` ${num(r.to)}` : ""} ${outOf(r.probability)} veces`))}.`
    : pick?.ev !== null && pick !== null && a.street === 5 && (pick.move.kind === "call" || pick.move.kind === "check")
      ? `${ev(pick.ev)} ≈ ${pct(a.equity)} × ${num(pot + toCall)}${toCall ? ` − ${num(toCall)}` : ""}.`
      : pick?.ev !== null && pick !== null ? `${ev(pick.ev)} de media, jugando lo mejor en cada carta por venir.` : null;
  const last = a.stats[a.stats.length - 1];
  return {
    why: `${pick ? `${cap(line(pick))}${other === pick ? "" : `; ${line(other)}`}.` : `${cap(DOUBTS.line)}.`}`,
    against: `${Math.round(a.combos)} combinaciones ponderadas: ${mixText(a.mix.his)}. Gano ${outOf(a.equity)} contra ese rango.`,
    value: parts ? `${parts} Cada cifra puede fallar hasta ${money(a.margin)}, el 2 % del bote: es lo que se comprueba en cada versión contra soluciones exactas.` : `No hay cifra: ${DOUBTS[verdict.why ?? pick?.doubt ?? call?.doubt ?? "rare"]}.`,
    invalidates: [
      ...a.thresholds.map((t) => `Si ${thresholdText(t)}, mejor ${name(options[t.to])}.`),
      ...(a.reached < 2 * ASSUMPTIONS.rare ? [`El equilibrio llega aquí ${outOf(a.reached)} veces: si él juega esta línea por costumbre, el rango supuesto no vale.`] : []),
      ...(last && last.error > 0.012 ? [`El cálculo se quedó a ${two.format(100 * last.error)} % del bote del equilibrio.`] : []),
      "Los rangos con los que empezó la mano: son un supuesto y todo lo demás sale de ellos.",
    ],
  };
}

/** Sin una solución que valga, lo que se puede decir con cartas, mesa y precio. No es un veredicto. */
function guess(a: Analysis, { say, money }: Pick<Words, "say" | "money">): string {
  if (a.toCall > 0 && a.needed !== null) {
    const off = a.equity - a.needed;
    return Math.abs(off) < 0.05 ? `A ojo está en el filo: contra lo que le supongo gano ${outOf(a.equity)} y necesito ${Math.round(100 * a.needed)}. ${say("Aquí manda lo que sepas de él, no yo.", "Si le has visto faroles, paga; si no, fuera.")}`
      : off > 0 ? `A ojo me llega para pagar: necesito ${outOf(a.needed)} y contra lo que le supongo gano ${Math.round(100 * a.equity)}. No subiría sin saber qué representa.`
      : `A ojo no me llega: necesito ${outOf(a.needed)} y contra lo que le supongo gano ${Math.round(100 * a.equity)}. Pagar ${money(a.toCall)} sería por curiosidad.`;
  }
  return a.equity >= 0.6 ? `A ojo voy por delante: gano ${outOf(a.equity)} contra lo que le supongo. ${say("Apostaría pequeño y vería qué dice.", "Una apuesta corta me dice más que cualquier cuenta.")}`
    : `A ojo no tengo motivo para inflar el bote: gano ${outOf(a.equity)} contra lo que le supongo. ${say("Paso y miro.", "Mejor barato.")}`;
}

function standing(a: Analysis, say: Say): string {
  const { equity } = a;
  if (a.street === 5) return equity >= 0.8 ? say("Aquí gano casi siempre.", "Voy por delante de casi todo lo que le queda.")
    : equity >= 0.5 ? say("Gano más de lo que pierdo, pero no es para meterlo todo sin mirar.", "Está por delante de la mitad de su rango, no de todo.")
    : equity >= 0.2 ? say("No es una mano para que me pague nadie: sirve para cazar faroles.", "Si la enseño, gano a los faroles y a poco más.")
    : say("Enseñando las cartas no gano esto.", "Si vamos a verlas, pierdo casi siempre.");
  if (a.group === "draw" && equity < 0.6) return say(`Ahora mismo pierdo, pero acabo ganando ${outOf(equity)} veces.`, `Todavía no hay nada hecho; aun así llego ganando ${outOf(equity)} veces.`);
  return equity >= 0.7 ? say("Voy bien, y aún queda por ver.", "Voy por delante y toca cobrar antes de que cambie la mesa.")
    : equity >= 0.45 ? say("Contra lo que le queda es casi una moneda.", "Ni para tirarla ni para enamorarse.")
    : say("Voy por detrás de casi todo lo que me puede seguir.", "Con esto voy por detrás.");
}

/** La mesa, solo cuando condiciona la jugada. */
function boardText(a: Analysis, hero: readonly [Card, Card], say: Say): string {
  const { texture } = a;
  const mine = hero.filter((c) => suitOf(c) === texture.suit).length;
  const suit = texture.suit !== null ? SUITS[texture.suit] : "";
  if (a.hand.category === "flush" || a.hand.category === "straightFlush") return "";
  if (texture.suited >= 4) return mine ? "" : `Hay cuatro ${suit} en la mesa y yo no tengo ninguno: cualquiera que lleve uno ya me gana.`;
  if (texture.suited === 3) return `Con tres ${suit} en la mesa, ${mine ? "me ayuda tener uno: es uno menos para él" : "el color ya es posible y yo no le quito ninguno"}.`;
  if (a.street < 5 && texture.nutChanges / texture.nextCards > 0.8) return say(`Y la mesa se mueve mucho: ${texture.nutChanges} de las ${texture.nextCards} cartas que faltan cambian cuál es la mejor mano.`, `Ojo con la próxima: ${texture.nutChanges} de ${texture.nextCards} cartas cambian quién manda.`);
  return "";
}

/** Quién manda en la mesa, si ayuda a explicar el tamaño. */
function nutText(a: Analysis, pick: Option): string {
  if (pick.move.kind !== "bet" && pick.move.kind !== "raise") return "";
  const { mine, his } = a.nuts;
  if (Math.abs(mine - his) < 0.08) return "";
  return mine > his ? `Yo llego aquí con más manos enormes que él (${pct(mine)} frente a ${pct(his)}), y eso me deja apretar.`
    : `Las manos enormes las tiene más él que yo (${pct(his)} frente a ${pct(mine)}), así que tampoco puedo inventarme cualquier tamaño.`;
}

interface Words {
  say: Say;
  name: (o: Option) => string;
  ev: (x: number) => string;
  money: (x: number) => string;
  size: (o: Option) => string;
}

function reason(a: Analysis, pick: Option, { say, name, ev, size }: Words): string {
  const { options, verdict } = a;
  const bets = options.filter((o) => o.move.kind === "bet" || o.move.kind === "raise");
  const folds = (o: Option) => o.responses.reduce((s, r) => s + (r.kind === "fold" ? r.probability : 0), 0);
  /** Lo que gano cuando no se retira. */
  const on = (o: Option) => {
    const all = o.responses.filter((r) => r.kind !== "fold");
    const p = all.reduce((s, r) => s + r.probability, 0);
    return p > 0 ? all.reduce((s, r) => s + r.probability * r.equity, 0) / p : 0;
  };
  const best = bets.reduce<Option | null>((b, o) => (o.responses.length && (!b || o.raw > b.raw) ? o : b), null);
  const other = options[verdict.runnerUp];
  /** «X da tanto; Y, cuanto», solo con las que tienen cifra. */
  const compare = (x: Option, y: Option | null) => {
    const shown = [x, y].filter((o): o is Option => !!o && o.ev !== null && o.move.kind !== "fold");
    return shown.length ? ` ${cap(shown.map((o, i) => (i ? `${name(o)}, ${ev(o.ev!)}` : `${name(o)} da ${ev(o.ev!)}`)).join("; "))}.` : "";
  };
  switch (pick.move.kind) {
    case "fold": {
      const call = options.find((o) => o.move.kind === "call");
      return `${say("La tiro.", "Me voy.")} ${call && call.ev !== null && call.ev < 0 ? `Pagar me cuesta ${num(-call.ev)} de media` : "Pagar no se sostiene"}${a.equity > 0.25 ? `. Duele, porque gano ${outOf(a.equity)} veces, pero no llega` : ""}.`;
    }
    case "check": {
      const mute = bets.find((o) => o.doubt !== null);
      if (!best) return `Paso.${compare(pick, null)}${mute ? ` De apostar no digo nada: ${DOUBTS[mute.doubt!]}.` : ""}`;
      const b = num(best.move.to);
      const why = a.equity >= 0.5
        ? on(best) < 0.5 ? `Si apuesto ${b}, los que siguen me ganan más de la mitad de las veces: espanto a los que quiero y me quedo con los que no.`
          : a.seat === 0 ? `Apostando ${b} cobro de algunas, pero pasando le dejo apostar a él lo que no pagaría.` : `Apostando ${b} cobro de algunas, pero me abro a que me suban.`
        : best.breakEven !== null && folds(best) < best.breakEven ? `Un farol de ${b} necesita que se vaya ${outOf(best.breakEven)} veces y calculo ${Math.round(100 * folds(best))}.`
          : `Farolear ${b} se pagaría solo, pero no gana más que ver esto gratis.`;
      const real = pick.realization !== null && a.street < 5 && pick.realization < 0.9 ? ` Pasando no cobro toda mi parte: solo el ${pct(pick.realization)}.` : "";
      return `Paso. ${why}${real}${compare(pick, best)}`;
    }
    case "call": {
      const later = pick.realization !== null && a.street < 5 && pick.realization < 0.85 ? ` Ojo, que luego no siempre llego al final: cobro el ${pct(pick.realization)} de mi parte.` : "";
      const up = best && best.raw < pick.raw ? ` Subir no mejora: ${on(best) < 0.5 ? "me siguen sobre todo las que me ganan" : "echo a muchas de las que gano"}.` : "";
      return `${say("Pago.", "Le pago.")}${pick.ev !== null ? ` ${ev(pick.ev)} de media.` : ""}${later}${up}`;
    }
    case "bet":
    case "raise": {
      const f = folds(pick);
      const goal = !pick.responses.length ? ""
        : pick.purpose === "value" ? `${say("Voy por valor.", "Quiero que me pague.")} Sigue ${outOf(1 - f)} veces y, cuando sigue, gano ${Math.round(100 * on(pick))}.`
        : pick.purpose === "semibluff" ? `Es un semifarol: se va ${outOf(f)} veces y, si me sigue, todavía gano ${Math.round(100 * on(pick))}.`
        : pick.purpose === "bluff" ? `Es un farol. Para pagarse solo necesita que se vaya ${outOf(pick.breakEven!)} veces, y calculo ${Math.round(100 * f)}.${pick.betterFolds > 0.05 ? ` Lo importante es que tira manos que me ganan: ${pct(pick.betterFolds)} de su rango.` : ""}`
        : `No es valor puro ni farol: gano sobre todo porque se va ${outOf(f)} veces.`;
      const at = bets.indexOf(pick);
      const sizes = [bets[at + 1], bets[at - 1]].filter((o): o is Option => !!o && o !== other && o.ev !== null && pick.ev !== null && pick.ev - o.ev > a.margin && o.responses.length > 0)
        .map((o) => o.move.to > pick.move.to
          ? pick.purpose === "value" ? `Más grande no: con ${num(o.move.to)} solo sigue ${outOf(1 - folds(o))} y con mejores cartas.` : `Con ${num(o.move.to)} se iría ${outOf(folds(o))}, pero arriesgo de más para lo que gano.`
          : pick.purpose === "value" ? `Con ${num(o.move.to)} dejo dinero en la mesa.` : `Con ${num(o.move.to)} no se van bastantes: ${outOf(folds(o))}.`);
      return [`${cap(name(pick))}${size(pick)}.`, goal, ...sizes].filter(Boolean).join(" ") + compare(pick, other);
    }
  }
}

const MADE_PLURAL: Record<Made, string> = {
  straightFlush: "escaleras de color", quads: "pókers", fullHouse: "fulls", flush: "colores", straight: "escaleras", set: "tríos", trips: "tríos",
  twoPair: "dobles parejas", overpair: "parejas de mano altas", topPair: "parejas altas", midPair: "parejas intermedias", lowPair: "parejas bajas",
  underpair: "parejas de mano bajas", aceHigh: "ases sin ligar", highCard: "manos sin ligar", board: "manos que juegan la mesa",
};
const VALUE: readonly Made[] = ["straightFlush", "quads", "fullHouse", "flush", "straight", "set", "trips", "twoPair", "overpair", "topPair"];

function blockerText(a: Analysis, hero: readonly [Card, Card]): string {
  const { blockers, options, toCall } = a;
  const top = blockers.removed.find((r) => VALUE.includes(r.made) && (r.before - r.after) / r.before > 0.2 && r.before - r.after >= 1.5);
  const cards = hero.map((c) => `${rankText(rankOf(c))} de ${SUITS[suitOf(c)]}`);
  const lost = top ? `Mis cartas (${list(cards)}) le quitan ${num(top.before - top.after)} de sus ${num(top.before)} combinaciones de ${MADE_PLURAL[top.made]}` : null;
  if (toCall > 0) return lost ? `${lost}: es menos probable que tenga justo lo que me gana.` : "";
  const line = blockers.line === null ? null : options[blockers.line];
  if (!line || Math.abs(blockers.fold) < 0.012) return lost ? `${lost}.` : "";
  const value = line.purpose === "value";
  const points = num(100 * Math.abs(blockers.fold));
  const effect = blockers.fold > 0
    ? value ? `le quito manos que me pagarían ${num(line.move.to)}: se va ${points} puntos más a menudo` : `le quito manos que pagarían ${num(line.move.to)}: se va ${points} puntos más a menudo, y eso es lo que quiere un farol`
    : value ? `le quito manos que tiraría ante ${num(line.move.to)}: me paga ${points} puntos más a menudo` : `tengo justo de las que se irían ante ${num(line.move.to)}: se retira ${points} puntos menos, malas cartas para farolear`;
  return `${lost ? `${lost}. Además, ` : "Con mis cartas "}${effect}.`;
}

/** Lo que ha cambiado desde la calle anterior: si el plan sigue en pie o hay que corregirlo. */
function continuity(before: Analysis, now: Analysis): string | null {
  const plan = before.verdict.pick === null ? null : before.options[before.verdict.pick];
  const street = STREET[before.street];
  const diff = now.equity - before.equity;
  const wasDraw = before.group === "draw";
  if (wasDraw && now.group === "strong") return `Llegó. En el ${street} iba a por el proyecto y ya lo tengo.`;
  if (wasDraw && now.street === 5 && (now.group === "air" || now.group === "pair")) return `El proyecto del ${street} no llegó. ${plan?.purpose === "semibluff" ? "La mitad del plan era ligar, así que toca pensarlo de nuevo." : "Me quedo con lo que hay."}`;
  if (diff < -0.15) return `Esto me sienta mal: en el ${street} ganaba ${outOf(before.equity)} veces y ahora ${Math.round(100 * now.equity)}. Lo que pensaba entonces ya no sirve igual.`;
  if (diff > 0.15) return `Me gusta cómo ha ido: gano ${outOf(now.equity)} veces cuando en el ${street} eran ${Math.round(100 * before.equity)}.`;
  return null;
}
