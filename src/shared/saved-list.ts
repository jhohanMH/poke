/** Lista guardada en este dispositivo, con aviso a quien la enseña. Ni se envía ni entra en el diagnóstico. */
export interface SavedList<T> {
  read: () => readonly T[];
  write: (next: readonly T[]) => void;
  /** Al compilar no hay dispositivo: la página sale vacía. */
  onServer: () => readonly T[];
  subscribe: (listener: () => void) => () => void;
}

export function savedList<T>(key: string, valid: (x: Partial<T> | null) => boolean): SavedList<T> {
  let list: readonly T[] | null = null;
  const none: readonly T[] = [];
  const listeners = new Set<() => void>();
  const read = (): readonly T[] => {
    if (list) return list;
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      list = Array.isArray(saved) ? (saved as T[]).filter(valid) : none;
    } catch {
      list = none;
    }
    return list;
  };
  return {
    read,
    onServer: () => none,
    write(next) {
      list = next;
      try {
        if (next.length) localStorage.setItem(key, JSON.stringify(next));
        else localStorage.removeItem(key);
      } catch {
        // Sin sitio o en modo privado: vale para esta visita.
      }
      listeners.forEach((l) => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      // Otra pestaña puede haber anotado algo.
      const other = (e: StorageEvent) => {
        if (e.key !== key) return;
        list = null;
        listener();
      };
      window.addEventListener("storage", other);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", other);
      };
    },
  };
}
