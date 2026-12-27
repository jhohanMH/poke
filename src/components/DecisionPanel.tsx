import type { TableState } from "./TableInputs";
import type { Category } from "@/worker/evaluator";
import type { EquityResult } from "@/worker/protocol";

export const HAND_NAMES: Record<Category, string> = {
  highCard: "Carta alta",
  pair: "Pareja",
  twoPair: "Doble pareja",
  trips: "Trío",
  straight: "Escalera",
  flush: "Color",
  fullHouse: "Full",
  quads: "Póker",
  straightFlush: "Escalera de color",
};
const VERDICTS = {
  call: ["EV positivo", "text-accent"],
  fold: ["EV negativo", "text-warn"],
  close: ["Demasiado justo", "text-ink"],
  free: ["Sin apuesta por pagar", "text-ink"],
} as const;

const number = new Intl.NumberFormat("es", { maximumFractionDigits: 2 });
const percent = (x: number) => `${number.format(Math.round(x * 1000) / 10)} %`;

export function DecisionPanel({ result, error, table }: { table: TableState; result: EquityResult | null; error: string | null }) {
  if (error) return <p role="alert" className="rounded-2xl bg-panel p-4 text-warn">{error}</p>;
  if (!result) return <p className="rounded-2xl bg-panel p-4 text-muted">Elige tus dos cartas para calcular.</p>;
  const { decision } = result;
  const [text, tone] = VERDICTS[decision.verdict];
  const rows: [string, string][] = [
    ["Equity necesaria", decision.verdict === "free" ? "0 %" : percent(decision.requiredEquity)],
    [decision.verdict === "free" ? "Parte esperada del bote" : "EV de pagar", `${decision.evCall > 0 ? "+" : ""}${number.format(decision.evCall)}`],
    ["Stack / bote", Number.isFinite(result.spr) ? number.format(result.spr) : "Sin bote"],
    ["Empates", percent(result.tie)],
  ];
  return (
    <section aria-label="Resultado" aria-live="polite" className="rounded-2xl bg-panel p-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-4xl font-semibold tabular-nums" data-testid="equity">{percent(result.equity)}</p>
          <p className="text-sm text-muted">
            de equity{result.method === "exact" ? ", cálculo exacto" : `, ±${number.format(result.stdError * 196)} puntos`}
          </p>
        </div>
        <div className="text-right">
          <p className={`font-semibold ${tone}`}>{text}</p>
          <p className="text-sm text-muted">{HAND_NAMES[result.hand]}</p>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm leading-relaxed" data-testid="coach-note">
        {decision.verdict === "free"
          ? "No tienes que pagar en esta simulación. La equity por sí sola no decide si conviene apostar."
          : <>Arriesgas {number.format(table.toCall)} para disputar {number.format(table.pot + table.toCall)} en total. {decision.verdict === "close"
            ? "La ventaja es nula o comparable al error de la simulación."
            : <>Si tu equity {decision.verdict === "call" ? "baja" : "sube"} {number.format(Math.abs(result.equity - decision.requiredEquity) * 100)} puntos, pagar y retirarte valen lo mismo.</>}</>}
      </p>
      <p className="mt-3 text-xs text-muted">
        {table.opponents === 1 ? "Un rival" : table.opponents + " rivales con el mismo rango"} · {table.villain.kind === "random" ? "manos al azar" : "rango supuesto"}. Sin apuestas posteriores, comisión, ICM ni botes secundarios. El resultado depende del rango.
      </p>
    </section>
  );
}
