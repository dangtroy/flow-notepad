import { useSyncExternalStore } from "react";

/**
 * Notes Flow is still reading for the pad (organizing, then updating it).
 * Lets the pad say "Flow is reading your note…" while that happens.
 */
const pending = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function padWorkStart(id: string) {
  pending.add(id);
  emit();
  // Never leave the indicator stuck if something upstream forgets to end it.
  setTimeout(() => padWorkEnd(id), 90_000);
}

export function padWorkEnd(id: string) {
  if (pending.delete(id)) emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePadWorking(): number {
  return useSyncExternalStore(
    subscribe,
    () => pending.size,
    () => 0,
  );
}
