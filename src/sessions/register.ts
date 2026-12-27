import type { Judged } from "@/leaks/record";
import { sessionsOf } from "@/leaks/report";
import { costOfOption, secondOf, type Cost } from "@/leaks/second";
import { cardName } from "@/shared/cards";
import type { Move } from "@/strategy/betting";
import { MINUTE, minutesOf, resultOf, type Played } from "./session";

/** Una partida con las decisiones de su grabación. */
export interface Entry {
  /** null si se grabó sin abrir la sesión. */
  played: Played | null;
  from: number;
  to: number;
  decisions: Judged[];
}

/** La grabación puede empezar antes que la sesión o seguir después, y su hora sale de la del archivo. */
const SLACK = 10 * MINUTE;

/** Junta cada partida con las decisiones juzgadas de su grabación. La más reciente, primero. */
export function register(all: readonly Judged[], played: readonly Played[]): Entry[] {
  const entries: Entry[] = played.map((p) => ({ played: p, from: p.start, to: p.end ?? p.start, decisions: [] }));
  const loose: Judged[] = [];
  for (const d of all) {
    if (d.source !== "video") continue;
    const away = (e: Entry) => Math.max(e.from - d.at, d.at - e.to, 0);
    const near = entries.filter((e) => away(e) <= SLACK).sort((a, b) => away(a) - away(b))[0];
    (near?.decisions ?? loose).push(d);
  }
  const unclocked = sessionsOf(loose.sort((a, b) => a.at - b.at)).map((list): Entry => ({ played: null, from: list[0].at, to: list[list.length - 1].at, decisions: list }));
  return [...entries, ...unclocked].sort((a, b) => b.from - a.from);
}

/** Lo que costó lo jugado; null sin cifra fiable. Las anotaciones antiguas solo dicen si hubo error y de cuánto. */
export function costOfPlayed({ detail, lost }: Judged): Omit<Cost, "option" | "share"> & { share: number | null } | null {
  if (detail) return costOfOption(detail, detail.did);
  return lost === null ? null : { lost, share: null, kind: lost > 0 ? "error" : "same" };
}

/** Decisiones, errores y ciegas que costaron los errores. */
export function tally(decisions: readonly Judged[]) {
  const costs = decisions.map(costOfPlayed);
  const wrong = costs.filter((c) => c?.kind === "error");
  return { all: decisions.length, sure: costs.filter(Boolean).length, wrong: wrong.length, lost: wrong.reduce((s, c) => s + c!.lost, 0) };
}

const when = (ms: number) => new Date(ms).toISOString();
const KINDS = { fold: "retirarse", check: "pasar", call: "pagar", bet: "apostar", raise: "subir" } as const;
const STREETS: Record<number, string> = { 0: "preflop", 3: "flop", 4: "turn", 5: "river" };
const play = ({ kind, to, allIn }: Move) => ({ jugada: KINDS[kind], ...(kind === "fold" || kind === "check" ? {} : { hasta: to }), ...(allIn && { allIn }) });
const VERDICTS = { same: "vale lo mismo", option: "segunda opción", error: "error" } as const;

/** Todo el registro en un archivo que se entiende sin la app. Importes de las manos en ciegas grandes; los de la sesión, en la moneda de la sala. */
export function exported(entries: readonly Entry[], now: number): string {
  return JSON.stringify({
    formato: "apexpoker-sesiones/1",
    exportado: when(now),
    sesiones: entries.map(({ played: p, from, to, decisions }) => ({
      inicio: when(from), fin: when(to),
      ...(p && { minutos: minutesOf(p, to), entrada: p.entry, entradasPerdidas: p.busted, saldoInicial: p.before, saldoFinal: p.after, resultado: resultOf(p), cerradaPorElTope: p.capped, manosMarcadas: p.marks.map(when) }),
      decisiones: decisions.map((d) => {
        const { detail: x } = d;
        const cost = costOfPlayed(d);
        const second = x && secondOf(x);
        return {
          hora: when(d.at), calle: STREETS[d.board.length], mano: d.hand.map(cardName).join(" "), mesa: d.board.map(cardName).join(" "),
          ...(x ? { antes: x.story, bote: x.pot, porPagar: x.toCall, recomendado: play(x.options[x.best].move), jugado: play(x.played) } : { recomendado: KINDS[d.best], jugado: KINDS[d.did] }),
          veredicto: cost ? (x && x.did === x.best ? "la mejor" : VERDICTS[cost.kind]) : "sin cifra fiable", coste: cost?.lost ?? null, costeEnParteDelBote: cost?.share ?? null,
          ...(x && second && { segundaOpcion: { ...play(x.options[second.option].move), coste: second.lost, costeEnParteDelBote: second.share, esError: second.kind === "error" } }),
        };
      }),
    })),
  }, null, 1);
}
