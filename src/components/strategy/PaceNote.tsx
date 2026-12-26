/** Lo que puede tardar una jugada en llegar a la pantalla. */
export const BUDGET = 1500;
/** Tiempo que se le da al cálculo: lo que falta hasta el límite es ir y volver del worker y pintar. */
export const QUICK = 1000;

export interface PaceInfo {
  /** Ya lleva las cifras que puede llevar. */
  final: boolean;
  /** Lo que tardó en saberse la jugada y lo que lleva, o tardó, el cálculo entero. */
  firstMs: number;
  totalMs: number;
  /** La cuenta completa ha cambiado la primera respuesta. */
  changed?: boolean;
}
const seconds = (ms: number) => `${(ms / 1000).toLocaleString("es", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

/** Cuánto ha tardado. Si la jugada pasó del límite, se dice claro. */
export function PaceNote({ pace: { final, firstMs, totalMs, changed } }: { pace: PaceInfo }) {
  const late = firstMs > BUDGET;
  return (
    <p role="status" data-testid="pace" className={`text-sm tabular-nums ${late ? "rounded-xl bg-warn/15 px-3 py-2 font-semibold text-warn" : "text-muted"}`}>
      {late ? `Lenta: la jugada tardó ${seconds(firstMs)}, más de los ${seconds(BUDGET)} previstos.` : `Jugada en ${seconds(firstMs)}.`}
      {!final ? " La cifra se está calculando." : totalMs > firstMs + 50 ? ` Cifras en ${seconds(totalMs)}.` : ""}
      {changed && " Con la cuenta completa he cambiado de jugada."}
    </p>
  );
}
