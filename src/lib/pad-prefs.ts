import { useCallback, useSyncExternalStore } from "react";

/**
 * How the person likes their pad laid out, kept on this device: which
 * sections are folded and which are hidden altogether.
 */
export const PAD_PANELS = [
  { id: "now", label: "Now" },
  { id: "todo", label: "To do" },
  { id: "noticed", label: "Flow noticed" },
  { id: "reminders", label: "Reminders" },
  { id: "pinned", label: "Pinned" },
  { id: "questions", label: "Questions" },
  { id: "ideas", label: "Ideas & someday" },
  { id: "reference", label: "Remember" },
  { id: "links", label: "Saved links" },
  { id: "about", label: "About you" },
] as const;
export type PadPanel = (typeof PAD_PANELS)[number]["id"];

type Prefs = { collapsed: PadPanel[]; hidden: PadPanel[] };

// v2: panels were merged into "todo"; old saved layouts no longer match.
const KEY = "flow:pad-layout-v2";
// Lean by default: to-dos, nudges and facts. The rest can be turned back on.
const DEFAULTS: Prefs = {
  collapsed: ["about"],
  hidden: ["now", "questions", "ideas", "links"],
};

const listeners = new Set<() => void>();
let cache: Prefs | null = null;

function read(): Prefs {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Prefs>) : {};
    cache = {
      collapsed: Array.isArray(parsed.collapsed) ? parsed.collapsed : DEFAULTS.collapsed,
      hidden: Array.isArray(parsed.hidden) ? parsed.hidden : DEFAULTS.hidden,
    };
  } catch {
    cache = DEFAULTS;
  }
  return cache;
}

function write(next: Prefs) {
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private mode: the layout just won't persist.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function toggle(list: PadPanel[], id: PadPanel) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

export function usePadPrefs() {
  const prefs = useSyncExternalStore(subscribe, read, () => DEFAULTS);
  const toggleCollapsed = useCallback(
    (id: PadPanel) => write({ ...read(), collapsed: toggle(read().collapsed, id) }),
    [],
  );
  const toggleHidden = useCallback(
    (id: PadPanel) => write({ ...read(), hidden: toggle(read().hidden, id) }),
    [],
  );
  const reset = useCallback(() => write(DEFAULTS), []);
  return {
    isCollapsed: (id: PadPanel) => prefs.collapsed.includes(id),
    isHidden: (id: PadPanel) => prefs.hidden.includes(id),
    toggleCollapsed,
    toggleHidden,
    reset,
  };
}
