import { useSyncExternalStore } from "react";

/** Read a localStorage key without throwing (private mode, disabled storage). */
export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the value lives for this page only */
  }
}

export interface PersistedStore<T> {
  get: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
  use: () => T;
}

/**
 * A tiny persisted store on localStorage. Updates from other tabs arrive through the `storage` event.
 * `parse` must return the fallback for unknown or corrupt values.
 */
export function persistedStore<T>(
  key: string,
  fallback: T,
  parse: (raw: string) => T,
  serialise: (value: T) => string | null = (value) => String(value)
): PersistedStore<T> {
  const listeners = new Set<() => void>();
  const load = (): T => {
    const raw = readStorage(key);
    return raw === null ? fallback : parse(raw);
  };
  let current = load();

  const emit = () => listeners.forEach((l) => l());

  if (typeof window !== "undefined") {
    window.addEventListener("storage", (e) => {
      if (e.key !== key) return;
      current = load();
      emit();
    });
  }

  const store: PersistedStore<T> = {
    get: () => current,
    set: (next) => {
      const value = typeof next === "function" ? (next as (prev: T) => T)(current) : next;
      if (Object.is(value, current)) return;
      current = value;
      writeStorage(key, serialise(value));
      emit();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    use: () => useSyncExternalStore(store.subscribe, store.get, store.get),
  };
  return store;
}
