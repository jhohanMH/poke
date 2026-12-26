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
  /** La cuenta completa no cabe en este dispositivo. */
  failed?: boolean;
}
/** Lo que falta, sin decimales que bailen. */
function about(ms: number): string {
  const s = ms / 1000;
  return s < 10 ? `${Math.ceil(s)} s` : s < 95 ? `${5 * Math.round(s / 5)} s` : `${(Math.round(s / 30) / 2).toLocaleString("es")} min`;
}
const seconds = (ms: number) => `${(ms / 1000).toLocaleString("es", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

/** Cuánto ha tardado y cuánto falta. Si la jugada pasó del límite, se dice claro. */
export function PaceNote({ pace: { final, firstMs, totalMs, changed, failed }, left }: { pace: PaceInfo; left: number | null }) {
  const late = firstMs > BUDGET;
  return (
    <p className={`text-sm tabular-nums ${late ? "rounded-xl bg-warn/15 px-3 py-2 font-semibold text-warn" : "text-muted"}`}>
      <span role="status" data-testid="pace">
        {late ? `Lenta: la jugada tardó ${seconds(firstMs)}, más de los ${seconds(BUDGET)} previstos.` : `Jugada en ${seconds(firstMs)}.`}
        {failed ? " La cuenta completa no cabe en este dispositivo: te quedas con la jugada, sin cifra." : !final ? " La cifra se está calculando." : totalMs > firstMs + 50 ? ` Cifras en ${seconds(totalMs)}.` : ""}
        {changed && " Con la cuenta completa he cambiado de jugada."}
      </span>
      {/* Fuera del aviso, para que un lector de pantalla no lo repita cada segundo. */}
      {!final && left !== null && left > 2000 && <span aria-hidden> Faltan unos {about(left)}.</span>}
    </p>
  );
}
