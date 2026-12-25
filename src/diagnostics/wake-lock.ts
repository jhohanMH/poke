/** Mantiene la pantalla encendida: con ella apagada, Android frena o detiene el análisis. */
export async function keepAwake(): Promise<() => void> {
  let lock: WakeLockSentinel | null = null;
  let active = true;
  const request = async () => {
    if (!active || document.visibilityState !== "visible") return;
    lock = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
  };
  // El sistema retira el bloqueo al cambiar de aplicación; se vuelve a pedir al regresar.
  document.addEventListener("visibilitychange", request);
  await request();
  return () => {
    active = false;
    document.removeEventListener("visibilitychange", request);
    void lock?.release().catch(() => undefined);
  };
}
