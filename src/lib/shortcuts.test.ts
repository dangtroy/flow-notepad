import { describe, expect, it } from "vitest";

import {
  findConflict,
  formatBinding,
  matchAction,
  normalizeBinding,
  resolveBindings,
  startsSequence,
  strokeFromEvent,
  worksWhileTyping,
} from "./shortcuts";

const press = (
  key: string,
  mods: Partial<{ meta: boolean; ctrl: boolean; alt: boolean; shift: boolean; code: string }> = {},
) => ({
  key,
  code: mods.code,
  metaKey: Boolean(mods.meta),
  ctrlKey: Boolean(mods.ctrl),
  altKey: Boolean(mods.alt),
  shiftKey: Boolean(mods.shift),
});

describe("strokeFromEvent", () => {
  it("reads plain keys, modifiers and symbols", () => {
    expect(strokeFromEvent(press("n"))).toBe("n");
    expect(strokeFromEvent(press("J", { meta: true, shift: true }))).toBe("mod+shift+j");
    expect(strokeFromEvent(press("k", { ctrl: true }))).toBe("mod+k");
    // "?" is typed with shift; shift is not part of the stroke.
    expect(strokeFromEvent(press("?", { shift: true }))).toBe("?");
    expect(strokeFromEvent(press("/", { shift: true }))).toBe("?");
  });

  it("reads the physical key when Option changes the character", () => {
    expect(strokeFromEvent(press("∆", { alt: true, code: "KeyJ" }))).toBe("alt+j");
  });

  it("ignores bare modifier presses", () => {
    expect(strokeFromEvent(press("Shift", { shift: true }))).toBeNull();
  });
});

describe("normalizeBinding", () => {
  it("orders modifiers and lowercases", () => {
    expect(normalizeBinding("Shift+Mod+J")).toBe("mod+shift+j");
    expect(normalizeBinding("  G   P ")).toBe("g p");
    expect(normalizeBinding("shift+?")).toBe("?");
  });
});

describe("matchAction", () => {
  const bindings = resolveBindings({});

  it("matches single strokes", () => {
    expect(matchAction(bindings, "mod+j", null)).toBe("ask");
    expect(matchAction(bindings, "n", null)).toBe("new-note");
  });

  it("matches two-stroke sequences", () => {
    expect(matchAction(bindings, "p", "g")).toBe("go-pad");
    expect(matchAction(bindings, "p", null)).toBeNull();
    expect(startsSequence(bindings, "g")).toBe(true);
  });

  it("respects turned-off actions", () => {
    expect(matchAction(resolveBindings({ ask: "" }), "mod+j", null)).toBeNull();
  });

  it("uses custom keys", () => {
    expect(matchAction(resolveBindings({ ask: "alt+space" }), "alt+space", null)).toBe("ask");
  });
});

describe("findConflict", () => {
  const bindings = resolveBindings({});
  it("finds an action already on that key", () => {
    expect(findConflict(bindings, "Mod+K", "ask")).toBe("search");
    expect(findConflict(bindings, "mod+l", "ask")).toBeNull();
  });
  it("blocks a single key that starts a sequence", () => {
    expect(findConflict(bindings, "g", "ask")).not.toBeNull();
  });
});

describe("formatBinding", () => {
  it("shows Mac symbols or PC names", () => {
    expect(formatBinding("mod+shift+j", true)).toEqual([["⌘", "⇧", "J"]]);
    expect(formatBinding("mod+j", false)).toEqual([["Ctrl", "J"]]);
    expect(formatBinding("g p", true)).toEqual([["G"], ["P"]]);
  });
});

describe("worksWhileTyping", () => {
  it("is true only for ⌘/Ctrl or ⌥ bindings", () => {
    expect(worksWhileTyping("mod+j")).toBe(true);
    expect(worksWhileTyping("n")).toBe(false);
    expect(worksWhileTyping("g p")).toBe(false);
  });
});
