import { describe, expect, it } from "vitest";

import {
  acceptLightCleanup,
  liveClientHint,
  normalizeSmartNotes,
  smartAnnotation,
} from "./cleanup-modes";

describe("Light cleanup guard", () => {
  it("accepts spelling, punctuation and capital fixes", () => {
    expect(
      acceptLightCleanup(
        "need to send kyle the updated numbers before friday",
        "Need to send Kyle the updated numbers before Friday.",
      ),
    ).toBe(true);
    expect(acceptLightCleanup("fwd to eli", "Forward to Eli.")).toBe(true);
  });

  it("rejects a cleanup that drops a link", () => {
    expect(
      acceptLightCleanup(
        "check this https://example.com/order/12 asap",
        "Check this as soon as possible.",
      ),
    ).toBe(false);
  });

  it("rejects a cleanup that changes a number", () => {
    expect(acceptLightCleanup("order #GMR82535 for 40 units", "Order #GMR82535 for 4 units.")).toBe(
      false,
    );
  });

  it("rejects a cleanup that grows into a rewrite", () => {
    const original = "need to follow up with the artist about the drop timing and samples";
    const rewritten =
      "I need to follow up with the artist regarding the timing of the upcoming drop, and I should also confirm the status of the samples we discussed previously.";
    expect(acceptLightCleanup(original, rewritten)).toBe(false);
  });

  it("rejects an empty result", () => {
    expect(acceptLightCleanup("hello", "  ")).toBe(false);
  });
});

describe("Smart result normalisation", () => {
  const now = new Date("2026-11-30T12:00:00Z");

  it("falls back to the raw text as one note when the output is unusable", () => {
    const notes = normalizeSmartNotes(null, "fwfg sample check https://x.co/a", now);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.text).toBe("fwfg sample check https://x.co/a");
    expect(notes[0]!.isTask).toBe(false);
  });

  it("keeps split notes, tasks and future due dates", () => {
    const notes = normalizeSmartNotes(
      {
        notes: [
          {
            text: "Email Eli the FWFG samples",
            is_task: true,
            due_at: "2026-12-04T15:00:00-08:00",
            clients: ["FWFG"],
          },
          { text: "CORB Lund promo looked good", is_task: false },
        ],
      },
      "email eli fwfg samples fri 3pm. corb promo looked good",
      now,
    );
    expect(notes).toHaveLength(2);
    expect(notes[0]!.isTask).toBe(true);
    expect(notes[0]!.dueAt).toBe("2026-12-04T23:00:00.000Z");
    expect(notes[0]!.clients).toEqual(["FWFG"]);
  });

  it("drops a due date far in the past (a misread)", () => {
    const notes = normalizeSmartNotes(
      { notes: [{ text: "x", is_task: true, due_at: "2026-01-01T00:00:00Z" }] },
      "x",
      now,
    );
    expect(notes[0]!.dueAt).toBeNull();
  });

  it("puts back links and numbers the model dropped", () => {
    const notes = normalizeSmartNotes(
      { notes: [{ text: "Check the order" }] },
      "check order #GMR82998 https://gimmeradio.monopile.com/order/view/8371681",
      now,
    );
    const text = notes.map((n) => n.text).join(" ");
    expect(text).toContain("#GMR82998");
    expect(text).toContain("https://gimmeradio.monopile.com/order/view/8371681");
  });

  it("doesn't re-append a time that became a due date", () => {
    const notes = normalizeSmartNotes(
      {
        notes: [
          {
            text: "Check GIMME restock with Adam.",
            is_task: true,
            due_at: "2026-12-04T15:00:00-08:00",
          },
          { text: "BINI merch looks good." },
        ],
      },
      "gimme restock check w adam fri 3pm. bini merch looks good",
      now,
    );
    expect(notes[1]!.text).toBe("BINI merch looks good.");
  });

  it("caps the number of notes", () => {
    const many = { notes: Array.from({ length: 20 }, (_, i) => ({ text: `n${i}` })) };
    expect(normalizeSmartNotes(many, "x", now).length).toBeLessThanOrEqual(8);
  });
});

describe("Smart preview annotation", () => {
  it("reads like '→ task · client · day'", () => {
    const now = new Date("2026-11-30T12:00:00");
    const annotation = smartAnnotation(
      {
        text: "Email Eli",
        isTask: true,
        dueAt: new Date("2026-12-04T15:00:00").toISOString(),
        dueIsFuzzy: false,
        clients: ["CORB Lund"],
        entities: { people: [], amounts: [], orderNumbers: [], codes: [], urls: [] },
      },
      now,
    );
    expect(annotation.startsWith("→ task · CORB Lund · ")).toBe(true);
    expect(annotation).toMatch(/3pm/);
  });
});

describe("Live client hint", () => {
  const terms = [
    { term: "FWFG", label: "FWFG" },
    { term: "fwfg merch", label: "FWFG" },
    { term: "corb", label: "CORB Lund" },
    { term: "Global", label: "Global" },
  ];

  it("matches whole words, case-insensitive, without duplicates", () => {
    expect(liveClientHint("ask fwfg about the fwfg merch restock", terms)).toEqual(["FWFG"]);
    expect(liveClientHint("corb promo ends friday", terms)).toEqual(["CORB Lund"]);
  });

  it("doesn't match inside other words", () => {
    expect(liveClientHint("globally speaking", terms)).toEqual([]);
  });

  it("returns nothing for an empty draft", () => {
    expect(liveClientHint("   ", terms)).toEqual([]);
  });
});
