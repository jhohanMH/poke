import type { StrategyStep } from "@/strategy/protocol";
import { stepText } from "./useStrategy";

export function Working({ step }: { step: StrategyStep | null }) {
  return (
    <div role="status" className="flex flex-col gap-2 rounded-2xl bg-panel p-4 text-sm">
      {stepText(step)}
      <progress aria-label="Avance del cálculo" max={1} value={step?.done ?? 0} className="h-1.5 w-full accent-accent" />
    </div>
  );
}

export function Segments<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-xl bg-panel p-1">
      {options.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)} className={`min-h-11 flex-1 rounded-lg px-2 text-sm ${value === id ? "bg-accent font-semibold text-felt" : "text-muted"}`}>
          {name}
        </button>
      ))}
    </div>
  );
}
