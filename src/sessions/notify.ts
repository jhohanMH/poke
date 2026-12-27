/** Pide permiso para avisar. Tiene que salir de un toque. */
export function askToNotify() {
  if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission().catch(() => undefined);
}

/**
 * Aviso del sistema, para cuando se está en otra app. Android puede dormir el navegador en segundo plano; entonces
 * el aviso sale al volver, porque se cuenta desde la hora de inicio.
 */
export async function announce(title: string, body: string) {
  navigator.vibrate?.([200, 100, 200]);
  if (document.visibilityState === "visible" || !("Notification" in window) || Notification.permission !== "granted") return;
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  // `renotify` hace que un aviso nuevo suene aunque sustituya a otro.
  await registration?.showNotification(title, { body, tag: "sesion", icon: "/icons/icon-192.png", lang: "es", renotify: true } as NotificationOptions).catch(() => undefined);
}
