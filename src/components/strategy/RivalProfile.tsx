import type { Tilt } from "@/strategy/policy";
import { shownBets, trend, type Beliefs, type TrendKey } from "@/strategy/tendencies";
import { trendName, trendText } from "@/strategy/voice";

const ROWS: [TrendKey, string][] = [["fold", "Se retira"], ["raise", "Sube"], ["bluff", "Farolea"], ["value", "Apuesta lo bueno"]];
const EDGE = 2.4;
const at = (x: number) => `${50 + (50 * Math.max(-EDGE, Math.min(EDGE, x))) / EDGE}%`;

/** Lo que se cree de él: el punto es la media, la barra es donde estará 8 de cada 10 veces. */
export function RivalProfile({ beliefs, truth }: { beliefs: Beliefs; truth?: Tilt | null }) {
  const shown = shownBets(beliefs);
  return (
    <section aria-label="Lo que sé de él" data-testid="profile" className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
      <h3 className="flex items-baseline justify-between gap-2 font-semibold">Lo que sé de él<span className="text-xs font-normal text-muted">{beliefs.seen.length} decisiones vistas</span></h3>
      <div className="flex justify-between pl-28 text-[11px] text-muted" aria-hidden><span>menos</span><span>lo normal</span><span>más</span></div>
      {ROWS.map(([key, name]) => {
        const t = trend(beliefs, key);
        const text = trendText(beliefs, key);
        return (
          <div key={key} className="flex flex-col gap-1">
            <div className="flex items-center">
              <span className="w-28 shrink-0 text-sm">{name}</span>
              <div className="relative h-4 flex-1" role="img" aria-label={`${name}: ${Math.abs(t.mean) < 0.2 ? "como lo normal" : t.mean > 0 ? "más de lo normal" : "menos de lo normal"}`}>
                <span className="absolute inset-y-0 left-1/2 w-px bg-ink/25" />
                <span className="absolute top-1.5 h-1 rounded-full bg-accent/40" style={{ left: at(t.low), right: `calc(100% - ${at(t.high)})` }} />
                <span className="absolute top-1 size-2 -translate-x-1/2 rounded-full bg-accent ring-2 ring-panel" style={{ left: at(t.mean) }} />
                {truth && <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-warn" style={{ left: at(truth[key]) }} />}
              </div>
            </div>
            <p className="text-xs leading-relaxed text-muted">{text ?? "Todavía no he visto nada."}{truth && Math.abs(truth[key]) > 0.4 && <span className="text-warn"> En realidad {trendName(key, truth[key] > 0)}.</span>}</p>
          </div>
        );
      })}
      {shown.value + shown.bluff > 0 && <p className="text-xs text-muted">Apuestas que ha enseñado: {shown.value} por valor y {shown.bluff} de farol.</p>}
      {truth && <p className="text-xs text-warn">La marca naranja es cómo jugaba de verdad al final.</p>}
    </section>
  );
}
