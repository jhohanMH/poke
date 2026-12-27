"use client";

import { useEffect, useRef } from "react";

interface CloseWatcherLike {
  onclose: (() => void) | null;
  destroy(): void;
}

/** En Android, el gesto de volver cierra lo que hay encima en vez de salir de la app. */
export function useBack(onBack: () => void) {
  const back = useRef(onBack);
  useEffect(() => {
    back.current = onBack;
  }, [onBack]);
  useEffect(() => {
    const Watcher = (window as { CloseWatcher?: new () => CloseWatcherLike }).CloseWatcher;
    if (!Watcher) return;
    const watcher = new Watcher();
    watcher.onclose = () => back.current();
    return () => watcher.destroy();
  }, []);
}
