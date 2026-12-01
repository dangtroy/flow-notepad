import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import {
  matchAction,
  normalizeBinding,
  resolveBindings,
  startsSequence,
  strokeFromEvent,
  worksWhileTyping,
} from "./shortcuts";

/** The person's changed keys, kept on this device: { actionId: binding | "" }. */
const KEY = "flow:shortcuts";
const listeners = new Set<() => void>();
let cache: Record<string, string> | null = null;
const EMPTY: Record<string, string> = {};

function readOverrides(): Record<string, string> {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    cache =
      parsed && typeof parsed === "object"
        ? Object.fromEntries(
            Object.entries(parsed as Record<string, unknown>).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : {};
  } catch {
    cache = {};
  }
  return cache;
}

function writeOverrides(next: Record<string, string>) {
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private mode: changes last for this visit only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let bindingsCache: { from: Record<string, string>; value: Record<string, string> } | null = null;
function currentBindings() {
  const overrides = readOverrides();
  if (bindingsCache?.from !== overrides) {
    bindingsCache = { from: overrides, value: resolveBindings(overrides) };
  }
  return bindingsCache.value;
}
const DEFAULT_BINDINGS = resolveBindings(EMPTY);

export function useShortcutBindings() {
  const bindings = useSyncExternalStore(subscribe, currentBindings, () => DEFAULT_BINDINGS);
  const setBinding = useCallback((id: string, binding: string) => {
    writeOverrides({ ...readOverrides(), [id]: normalizeBinding(binding) });
  }, []);
  const resetBinding = useCallback((id: string) => {
    const next = { ...readOverrides() };
    delete next[id];
    writeOverrides(next);
  }, []);
  const resetAll = useCallback(() => writeOverrides({}), []);
  return { bindings, setBinding, resetBinding, resetAll };
}

export function isMac() {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
  );
}

function isTyping(target: EventTarget | null) {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return (
    element.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName) ||
    Boolean(element.closest("[contenteditable='true']"))
  );
}

/** While true, the global listener stands aside (the Settings key recorder is listening). */
let paused = false;
export function pauseShortcuts(value: boolean) {
  paused = value;
}

const SEQUENCE_MS = 1200;

/**
 * One keydown listener for the whole app. Handlers are looked up by action id
 * at press time, so callers can pass a fresh object each render.
 */
export function useGlobalShortcuts(handlers: Record<string, () => void>) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    let previous: { stroke: string; at: number } | null = null;

    function onKeyDown(event: KeyboardEvent) {
      if (paused || event.isComposing || event.repeat) return;
      const stroke = strokeFromEvent(event);
      if (!stroke) return;
      const bindings = currentBindings();
      const typing = isTyping(event.target);
      // Inside dialogs, only ⌘/⌥ shortcuts apply, so typing "g" in a form never navigates.
      const inDialog = Boolean((event.target as HTMLElement | null)?.closest?.("[role='dialog']"));
      const prev = previous && Date.now() - previous.at < SEQUENCE_MS ? previous.stroke : null;
      const id = matchAction(bindings, stroke, prev);

      if (id && (!typing && !inDialog ? true : worksWhileTyping(bindings[id] ?? ""))) {
        const handler = handlersRef.current[id];
        if (handler) {
          event.preventDefault();
          previous = null;
          handler();
          return;
        }
      }
      previous =
        !typing && !inDialog && startsSequence(bindings, stroke)
          ? { stroke, at: Date.now() }
          : null;
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}
