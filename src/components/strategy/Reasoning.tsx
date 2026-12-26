import type { LineReport } from "@/strategy/analyse-spot";
import { ASSUMPTIONS } from "@/strategy/assumptions";
import type { Mix } from "@/strategy/read-line";
import type { Study } from "@/strategy/session";
import { moveName, num, pct } from "@/strategy/voice";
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

/** Mis opciones en una escala común: el punto es la media y la barra, 8 de cada 10 versiones del rival. */
function Comparison({ lines, pick, chosen, toCall, show, showTheory }: {
  lines: readonly LineReport[]; pick: number; chosen?: number; toCall: number; show: (x: number) => string; showTheory: boolean;
}) {
  const low = Math.min(0, ...lines.map((l) => l.low));
  const high = Math.max(0, ...lines.map((l) => l.high));
  const at = (x: number) => (high > low ? (100 * (x - low)) / (high - low) : 0);
  return (
    <ol className="flex flex-col gap-3">
      {lines.map((l, i) => {
        const answers = [...new Set(l.responses.map((r) => r.kind))].map((k) => [k, l.responses.reduce((s, r) => s + (r.kind === k ? r.probability : 0), 0)] as const).filter(([, p]) => p >= 0.005);
        const name = moveName(l.move, toCall);
        return (
          <li key={i} data-testid="line" className="flex flex-col gap-1">
            <div className={`flex items-baseline justify-between gap-2 text-sm ${i === pick ? "font-semibold text-accent" : "text-ink"}`}>
              <span>{name.charAt(0).toUpperCase() + name.slice(1)}{chosen === i && <span className="text-xs font-normal text-muted"> · tú</span>}</span>
              <span className="tabular-nums">{show(l.ev)}</span>
            </div>
            <div className="relative h-3" title={`Entre ${show(l.low)} y ${show(l.high)}`}>
              <span className="absolute inset-y-0 w-px bg-ink/25" style={{ left: `${at(0)}%` }} />
              <span className={`absolute top-1 h-1 rounded-full ${i === pick ? "bg-accent/50" : "bg-muted/50"}`} style={{ left: `${at(l.low)}%`, width: `${Math.max(1, at(l.high) - at(l.low))}%` }} />
              <span className={`absolute top-0.5 size-2 -translate-x-1/2 rounded-full ring-2 ring-panel ${i === pick ? "bg-accent" : "bg-muted"}`} style={{ left: `${at(l.ev)}%` }} />
            </div>
            <p className="text-xs leading-relaxed text-muted">
              {l.move.kind !== "fold" && <>Entre {show(l.low)} y {show(l.high)}. </>}
              {l.purpose && <>{PURPOSES[l.purpose]}. </>}
              {answers.length > 0 && <>Él {answers.map(([k, p]) => `${ANSWERS[k]} ${pct(p)}`).join(", ")}. </>}
              En equilibrio la usaría el {pct(l.frequency)}{showTheory && l.move.kind !== "fold" ? ` y daría ${num(l.theory)}` : ""}.
            </p>
          </li>
        );
      })}
    </ol>
  );
}

export function Reasoning({ study, unit, purse, chosen }: { study: Study; unit: string; purse?: number; chosen?: number }) {
  const { analysis: a, explanation: e } = study;
  const show = (x: number) => {
    if (a.unit !== "prize" || !purse) return `${x > 0.05 ? "+" : ""}${num(x)}`;
    const share = (100 * x) / purse;
    return `${share > 0.005 ? "+" : ""}${(Math.abs(share) < 0.005 ? 0 : share).toLocaleString("es", { maximumFractionDigits: 2 })} %`;
  };
  return (
    <section aria-label="Razonamiento" data-testid="reasoning" className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-accent/20 bg-panel p-4">
        <h3 className="text-xl font-bold leading-tight text-accent" data-testid="headline">{e.headline}</h3>
        {e.thoughts.map((t, i) => <p key={i} className="text-[15px] leading-relaxed">{t}</p>)}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <h4 className="flex items-baseline justify-between gap-2 text-sm font-semibold">Mis opciones <span className="text-xs font-normal text-muted">EV en {a.unit === "prize" ? "% de los premios" : unit}, frente a retirarme</span></h4>
        <Comparison lines={a.lines} pick={a.plan.pick} chosen={chosen} toCall={a.toCall} show={show} showTheory={a.unit === "chips"} />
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
          <div><dt className="text-xs text-muted">Qué la invalidaría</dt><dd><ul className="flex list-disc flex-col gap-1 pl-4">{e.audit.invalidates.length ? e.audit.invalidates.map((t) => <li key={t}>{t}</li>) : <li>Nada de lo que he movido: ni sus tendencias ni su rango cambian la jugada.</li>}</ul></dd></div>
          <div><dt className="text-xs text-muted">Cálculo</dt><dd>{a.stats.map((s) => `${STREETS[s.street]}: ${s.iterations} pasadas${s.exploitability === null ? "" : `, a ${(100 * s.exploitability).toLocaleString("es", { maximumFractionDigits: 2 })} % del bote del equilibrio`}${s.sampled ? ", con una muestra de cartas" : ""}`).join(". ")}.</dd></div>
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Es un equilibrio aproximado de este árbol, con estos tamaños y estos rangos supuestos; no una tabla GTO. Supongo que él sigue ese equilibrio y decide a ojo {pct(ASSUMPTIONS.byEyeAhead)} de las veces. Contra un desconocido elijo por equilibrio; me aparto solo con {pct(ASSUMPTIONS.switchAt)} de confianza y {ASSUMPTIONS.minEvidence} decisiones suyas vistas.
        </p>
      </details>
    </section>
  );
}
