import { pricedOf } from "@/leaks/record";
import { secondOf, secondText } from "@/leaks/second";
import type { Analysis } from "@/strategy/analyse-spot";
import { ASSUMPTIONS } from "@/strategy/assumptions";
import type { Mix } from "@/strategy/read-line";
import type { Study } from "@/strategy/session";
import { DOUBTS, moveName, num, often, pct } from "@/strategy/voice";
import { RangeGrid } from "./RangeGrid";

const GROUPS = [
  ["strong", "Doble pareja o mejor", "#338ced"], ["top", "Pareja alta", "#e76624"], ["pair", "Pareja menor", "#00a888"],
  ["draw", "Proyecto", "#d28e05"], ["air", "Nada", "#e24d8b"],
] as const satisfies readonly (readonly [keyof Mix, string, string])[];
const ANSWERS: Record<string, string> = { fold: "se retira", call: "paga", raise: "sube", check: "pasa", bet: "apuesta" };
const PURPOSES = { value: "Por valor", semibluff: "Semifarol", bluff: "Farol", none: "Sin objetivo claro" } as const;
const STREETS: Record<number, string> = { 3: "Flop", 4: "Turn", 5: "River" };

function MixBar({ mix }: { mix: Mix }) {
  const shown = GROUPS.filter(([g]) => mix[g] >= 0.005);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-3 gap-0.5" aria-hidden>
        {shown.map(([g, , color]) => <span key={g} className="rounded-xs" style={{ background: color, flexGrow: mix[g], flexBasis: 0 }} />)}
      </div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted">
        {shown.map(([g, name, color]) => (
          <li key={g} className="flex items-center gap-1.5"><span className="size-2.5 rounded-xs" style={{ background: color }} aria-hidden />{name}<b className="ml-auto font-semibold text-ink tabular-nums">{pct(mix[g])}</b></li>
        ))}
      </ul>
    </div>
  );
}

/** Mis opciones en una escala común: el punto es el EV y la barra, lo que puede fallar. Sin cifra fiable, no hay punto. */
function Comparison({ analysis: { options, verdict, toCall, margin }, chosen, show }: { analysis: Analysis; chosen?: number; show: (x: number) => string }) {
  const known = options.map((o) => o.ev).filter((x): x is number => x !== null);
  const low = Math.min(0, ...known) - margin;
  const high = Math.max(0, ...known) + margin;
  const at = (x: number) => (100 * (x - low)) / (high - low);
  return (
    <ol className="flex flex-col gap-3">
      {options.map((o, i) => {
        const answers = [...new Set(o.responses.map((r) => r.kind))].map((k) => [k, o.responses.reduce((s, r) => s + (r.kind === k ? r.probability : 0), 0)] as const).filter(([, p]) => p >= 0.005);
        const name = moveName(o.move, toCall);
        const best = i === verdict.pick;
        return (
          <li key={i} data-testid="line" className="flex flex-col gap-1">
            <div className={`flex items-baseline justify-between gap-2 text-sm ${best ? "font-semibold text-accent" : "text-ink"}`}>
              <span>{name.charAt(0).toUpperCase() + name.slice(1)}{chosen === i && <span className="text-xs font-normal text-muted"> · tú</span>}</span>
              <span className="tabular-nums" data-testid="ev">{o.ev === null ? <span className="text-xs font-normal text-muted">sin cifra</span> : show(o.ev)}</span>
            </div>
            {o.ev !== null && (
              <div className="relative h-3" title={`${show(o.ev)}, ± ${num(margin)}`}>
                <span className="absolute inset-y-0 w-px bg-ink/25" style={{ left: `${at(0)}%` }} />
                {o.move.kind !== "fold" && <span className={`absolute top-1 h-1 rounded-full ${best ? "bg-accent/50" : "bg-muted/50"}`} style={{ left: `${at(o.ev - margin)}%`, width: `${at(o.ev + margin) - at(o.ev - margin)}%` }} />}
                <span className={`absolute top-0.5 size-2 -translate-x-1/2 rounded-full ring-2 ring-panel ${best ? "bg-accent" : "bg-muted"}`} style={{ left: `${at(o.ev)}%` }} />
              </div>
            )}
            <p className="text-xs leading-relaxed text-muted">
              {o.purpose && <>{PURPOSES[o.purpose]}. </>}
              {answers.length > 0 && <>Él {answers.map(([k, p]) => `${ANSWERS[k]} ${pct(p)}`).join(", ")}. </>}
              {verdict.kind !== "none" && o.doubt !== "narrow" && <>Con esta mano, el equilibrio la juega {often(o.frequency)}. </>}
              {o.doubt && <>Sin cifra porque {DOUBTS[o.doubt]}.</>}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

export function Reasoning({ study, unit, chosen }: { study: Study; unit: string; chosen?: number }) {
  const { analysis: a, explanation: e } = study;
  const show = (x: number) => `${x > 0.05 ? "+" : ""}${num(x)}`;
  const { kind } = a.verdict;
  const second = secondOf(pricedOf(a));
  return (
    <section aria-label="Razonamiento" data-testid="reasoning" className="flex flex-col gap-4">
      <div className={`flex flex-col gap-3 rounded-2xl border bg-panel p-4 ${kind === "number" ? "border-accent/20" : "border-warn/40"}`}>
        {kind !== "number" && <p className="self-start rounded-full bg-warn/15 px-3 py-1 text-xs font-semibold text-warn" data-testid="abstention">{kind === "none" ? "Sin veredicto" : "Sin cifra fiable"}</p>}
        <h3 className={`text-xl font-bold leading-tight ${kind === "none" ? "text-warn" : "text-accent"}`} data-testid="headline">{e.headline}</h3>
        {e.thoughts.map((t, i) => <p key={i} className="text-[15px] leading-relaxed">{t}</p>)}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <h4 className="flex items-baseline justify-between gap-2 text-sm font-semibold">Mis opciones <span className="text-xs font-normal text-muted">EV en {unit}, frente a retirarme</span></h4>
        <Comparison analysis={a} chosen={chosen} show={show} />
        {second && <p className="border-t border-ink/10 pt-3 text-[15px] leading-relaxed" data-testid="second">{secondText(second, moveName(a.options[second.option].move, a.toCall))}</p>}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <h4 className="text-sm font-semibold">Con qué llega él</h4>
        <MixBar mix={a.mix.his} />
        <details>
          <summary className="min-h-11 py-2.5 text-sm text-accent">Ver su rango mano a mano</summary>
          <RangeGrid weights={a.ranges.his} name="Rango del rival ahora" />
        </details>
      </div>
      <details className="rounded-2xl bg-panel p-4 text-sm" data-testid="audit">
        <summary className="-my-1 min-h-11 py-2.5 font-semibold">Comprobar la decisión</summary>
        <dl className="flex flex-col gap-3 pt-1 leading-relaxed">
          <div><dt className="text-xs text-muted">Por qué</dt><dd>{e.audit.why}</dd></div>
          <div><dt className="text-xs text-muted">Contra qué rango</dt><dd>{e.audit.against}</dd></div>
          <div><dt className="text-xs text-muted">La cuenta</dt><dd>{e.audit.value}</dd></div>
          <div><dt className="text-xs text-muted">Qué la invalidaría</dt><dd><ul className="flex list-disc flex-col gap-1 pl-4">{e.audit.invalidates.map((t) => <li key={t}>{t}</li>)}</ul></dd></div>
          <div><dt className="text-xs text-muted">Cálculo</dt><dd>{a.stats.map((s) => `${STREETS[s.street]}: ${s.iterations} vueltas, a ${(100 * s.error).toLocaleString("es", { maximumFractionDigits: 2 })} % del bote del equilibrio, en ${(s.ms / 1000).toLocaleString("es", { maximumFractionDigits: 1 })} s`).join(". ")}.</dd></div>
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          La cifra sale de resolver este juego concreto: estos rangos supuestos, estos tamaños y este stack. No es una tabla GTO universal. Me aparto de la solución solo con {pct(ASSUMPTIONS.switchAt)} de confianza y {ASSUMPTIONS.minEvidence} decisiones suyas vistas, y entonces no doy cifra.
        </p>
      </details>
    </section>
  );
}
