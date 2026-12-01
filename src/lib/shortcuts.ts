/**
 * Keyboard shortcuts: the actions, their default keys, and how a key press is
 * read and shown. Pure, so it's unit-tested; the listener lives in
 * use-shortcuts.tsx.
 *
 * A binding is one or two strokes separated by a space: "n", "mod+j", "g p".
 * "mod" is ⌘ on a Mac and Ctrl elsewhere.
 */

export type ShortcutGroup = "Write & ask" | "Go to" | "Pad" | "App";

export type ShortcutAction = {
  id: string;
  label: string;
  group: ShortcutGroup;
  defaultBinding: string;
};

export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  { id: "new-note", label: "Write a note", group: "Write & ask", defaultBinding: "n" },
  { id: "voice", label: "Record a voice note", group: "Write & ask", defaultBinding: "alt+v" },
  { id: "ask", label: "Ask Flow", group: "Write & ask", defaultBinding: "mod+j" },
  { id: "search", label: "Search & commands", group: "Write & ask", defaultBinding: "mod+k" },
  { id: "go-pad", label: "Pad", group: "Go to", defaultBinding: "g p" },
  { id: "go-clients", label: "Clients", group: "Go to", defaultBinding: "g c" },
  { id: "go-stream", label: "Stream", group: "Go to", defaultBinding: "g s" },
  { id: "go-tasks", label: "Tasks", group: "Go to", defaultBinding: "g t" },
  { id: "go-reminders", label: "Reminders", group: "Go to", defaultBinding: "g r" },
  { id: "go-pinned", label: "Pinned & saved", group: "Go to", defaultBinding: "g b" },
  { id: "pad-tidy", label: "Tidy up the pad", group: "Pad", defaultBinding: "shift+t" },
  { id: "settings", label: "Settings", group: "App", defaultBinding: "mod+," },
  { id: "shortcuts", label: "Show shortcuts", group: "App", defaultBinding: "?" },
];

const MODIFIERS = ["mod", "alt", "shift"] as const;

/** Keys whose shifted form is its own character: "?" is typed with shift, so shift isn't part of it. */
function isSymbol(key: string) {
  return key.length === 1 && !/[a-z0-9]/.test(key);
}

/** Normalises one stroke so equal strokes compare equal: modifiers in a fixed order, key lowercased. */
export function normalizeStroke(stroke: string): string {
  const parts = stroke
    .toLowerCase()
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  // "shift++" style input: the last "+" is the key.
  if (stroke.endsWith("++")) parts.push("+");
  const key = parts.filter((p) => !(MODIFIERS as readonly string[]).includes(p)).pop() ?? "";
  const mods = MODIFIERS.filter((m) => parts.includes(m) && !(m === "shift" && isSymbol(key)));
  return [...mods, key].join("+");
}

export function normalizeBinding(binding: string): string {
  return binding.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(normalizeStroke).join(" ");
}

type KeyLike = {
  key: string;
  code?: string | undefined;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

/** The stroke a key press stands for, or null for a bare modifier press. */
export function strokeFromEvent(event: KeyLike): string | null {
  let key = event.key;
  if (["Meta", "Control", "Alt", "Shift", "CapsLock"].includes(key)) return null;
  // Option on a Mac turns letters into symbols (⌥J is "∆"): read the physical key instead.
  if (event.altKey && event.code) {
    if (event.code.startsWith("Key")) key = event.code.slice(3);
    else if (event.code.startsWith("Digit")) key = event.code.slice(5);
  }
  if (key === " ") key = "space";
  // Some keyboards report Shift+/ instead of "?".
  if (key === "/" && event.shiftKey) key = "?";
  key = key.length === 1 ? key.toLowerCase() : key.toLowerCase();
  const parts: string[] = [];
  if (event.metaKey || event.ctrlKey) parts.push("mod");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey && !isSymbol(key)) parts.push("shift");
  parts.push(key);
  return parts.join("+");
}

/** True when the binding uses ⌘/Ctrl or ⌥, so it may fire while typing in a field. */
export function worksWhileTyping(binding: string): boolean {
  return /(^|\s|\+)(mod|alt)\+/.test(normalizeBinding(binding));
}

/**
 * Which action, if any, the latest stroke completes. `previous` is the stroke
 * before it, if it came within the sequence window. Two-stroke bindings win
 * over single ones, so "g p" isn't stolen by a single "p".
 */
export function matchAction(
  bindings: Record<string, string>,
  stroke: string,
  previous: string | null,
): string | null {
  let single: string | null = null;
  for (const [id, binding] of Object.entries(bindings)) {
    if (!binding) continue;
    const strokes = binding.split(" ");
    if (strokes.length === 2 && previous && strokes[0] === previous && strokes[1] === stroke) {
      return id;
    }
    if (strokes.length === 1 && strokes[0] === stroke) single = single ?? id;
  }
  return single;
}

/** True when this stroke could be the start of a two-stroke binding. */
export function startsSequence(bindings: Record<string, string>, stroke: string): boolean {
  return Object.values(bindings).some(
    (b) => b.split(" ").length === 2 && b.split(" ")[0] === stroke,
  );
}

/** The action already using this binding (or a clashing prefix), other than `exceptId`. */
export function findConflict(
  bindings: Record<string, string>,
  binding: string,
  exceptId: string,
): string | null {
  const target = normalizeBinding(binding);
  if (!target) return null;
  const first = target.split(" ")[0];
  for (const [id, other] of Object.entries(bindings)) {
    if (id === exceptId || !other) continue;
    if (other === target) return id;
    // A single key that is also the first stroke of a sequence would make the sequence unreachable.
    const otherFirst = other.split(" ")[0];
    if (target.split(" ").length === 1 && other.split(" ").length === 2 && otherFirst === target)
      return id;
    if (target.split(" ").length === 2 && other.split(" ").length === 1 && other === first)
      return id;
  }
  return null;
}

const NAMES: Record<string, string> = {
  space: "Space",
  enter: "↵",
  escape: "Esc",
  backspace: "⌫",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  tab: "Tab",
};

/** Keys as people read them: "mod+j" → ["⌘", "J"] on a Mac. Sequences come back as two groups. */
export function formatBinding(binding: string, mac: boolean): string[][] {
  if (!binding) return [];
  return binding.split(" ").map((stroke) =>
    stroke.split("+").map((part, index, all) => {
      if (index < all.length - 1 || (all.length > 1 && part === "")) {
        if (part === "mod") return mac ? "⌘" : "Ctrl";
        if (part === "alt") return mac ? "⌥" : "Alt";
        if (part === "shift") return mac ? "⇧" : "Shift";
      }
      return NAMES[part] ?? (part.length === 1 ? part.toUpperCase() : part);
    }),
  );
}

/** Default bindings merged with the person's changes ("" means turned off). */
export function resolveBindings(overrides: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const action of SHORTCUT_ACTIONS) {
    const custom = overrides[action.id];
    out[action.id] = normalizeBinding(custom ?? action.defaultBinding);
  }
  return out;
}
