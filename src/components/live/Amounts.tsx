import { useState } from "react";
import { RIVALS, type LiveTable, type Rival } from "@/vision/live-table";
import { resolveTable, type Corrections } from "./money";

const fields = { blind: "Ciega grande", pot: "Bote total", call: "A pagar", stack: "Mi stack", opponent: "Stack rival", put: "Mi apuesta previa en esta calle" };
type Input = keyof typeof fields | Rival;

export function Amounts({ fixed, read, blind, focus, onChange, onSave, onClose, children }: {
  fixed: Corrections; blind?: number; focus?: "pot" | "call"; read: LiveTable | null; onChange: (values: Corrections) => void; onSave: (values: Corrections) => void; onClose: () => void; children: React.ReactNode;
}) {
  const { rival } = fixed;
  const [values, setValues] = useState<Partial<Record<Input, string>>>(() =>
    Object.fromEntries(Object.entries(fixed.amounts).map(([k, n]) => [k, String(n)])));
  const [error, setError] = useState("");
  const auto = resolveTable(read, { amounts: {}, rival });
  function save() {
    const amounts: Corrections["amounts"] = {};
    for (const k of Object.keys(values) as Input[]) {
      const text = values[k]?.trim();
      if (!text) continue;
      const n = Number(text.replace(",", "."));
      if (!/^\d+([.,]\d+)?$/.test(text) || !Number.isFinite(n) || n > Number.MAX_SAFE_INTEGER ||
          (n === 0 && (k === "blind" || k === "pot" || k === "stack"))) {
        setError("Revisa el campo «" + (k in fields ? fields[k as keyof typeof fields] : "Stack " + k) + "»");
        return;
      }
      amounts[k] = n;
    }
    onSave({ ...fixed, rival, amounts });
  }
  return <div role="dialog" aria-label="Datos de la mesa" className="fixed inset-0 z-30 overflow-y-auto bg-felt p-4">
    <div className="mx-auto flex max-w-md flex-col gap-3 pb-8 pt-4">
      <h2 className="text-2xl font-bold">Posición manual</h2>
      <p className="text-sm text-muted">Los asientos A a I van en sentido horario desde tu izquierda. La decisión es contra un solo rival.</p>
      <label>Rival en la mano
        <select className="mt-1 block h-11 w-full rounded-lg bg-panel px-2" value={rival ?? ""}
          onChange={e => onChange({ ...fixed, rival: (e.target.value || undefined) as Rival | undefined, him: undefined })}>
          <option value="">Automático · {read?.holding.join(", ") || "sin identificar"}</option>
          {RIVALS.map(r => <option key={r} value={r}>{r} · {values[r] || (read?.amounts[r] ?? "—")}</option>)}
        </select>
      </label>
      {children}
      <h2 className="text-xl font-bold">Importes de la mesa</h2>
      <p className="text-sm text-muted">En «Bote total» escribe el Total amarillo. En «A pagar» escribe la cifra de Igualar, o 0 solo si aparece Pasar. Una corrección manda hasta la próxima mano. Deja el campo vacío para usar la lectura.</p>
      {(Object.keys(fields) as (keyof typeof fields)[]).map(k => {
        const field = k === "opponent" && auto.rival && !values.opponent ? auto.rival : k;
        const seen = k === "blind" ? blind : k === "opponent" ? auto.opponent : auto.amounts[k];
        return <label key={k} className="flex items-center justify-between gap-3">
          {fields[k]}
          <input autoFocus={k === focus} className="h-12 w-32 rounded-lg bg-panel px-3 text-right text-xl tabular-nums focus:ring-2 focus:ring-accent" inputMode="decimal"
            value={values[field] ?? ""} placeholder={seen === undefined ? "—" : String(seen)}
            onChange={e => setValues({ ...values, [field]: e.target.value })} />
        </label>;
      })}
      {error && <p role="alert" className="text-warn">{error}</p>}
      <div className="flex gap-3">
        <button type="button" className="min-h-12 flex-1 rounded-xl bg-panel" onClick={onClose}>Cancelar</button>
        <button type="button" className="min-h-12 flex-1 rounded-xl bg-accent font-bold text-felt" onClick={save}>Aplicar</button>
      </div>
    </div>
  </div>;
}
