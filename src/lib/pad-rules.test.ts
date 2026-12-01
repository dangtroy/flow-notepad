import { describe, expect, it } from "vitest";

import {
  NOTE_LIMITS,
  type PadItem,
  hasChanges,
  similarity,
  summarizeChanges,
  validatePadChanges,
} from "./pad-rules";

const item = (over: Partial<PadItem>): PadItem => ({
  id: "x",
  section: "questions",
  body: "Which sale section layout should GIMME use?",
  tagIds: [],
  sourceIds: [],
  status: "open",
  locked: false,
  updatedAt: "2026-11-30T00:00:00Z",
  ...over,
});

const tags = new Map([
  ["gimme", "tag-gimme"],
  ["bini", "tag-bini"],
]);

describe("validatePadChanges", () => {
  it("adds lines to known sections and maps tag names to ids", () => {
    const out = validatePadChanges(
      {
        add: [
          {
            section: "questions",
            text: "Ask Adam about the sale section",
            tags: ["#GIMME", "nope"],
          },
        ],
      },
      [],
      tags,
    );
    expect(out.adds).toEqual([
      {
        section: "questions",
        body: "Ask Adam about the sale section",
        tagIds: ["tag-gimme"],
        sourceIds: [],
      },
    ]);
  });

  it("drops unknown sections, empty text and the now section as a list line", () => {
    const out = validatePadChanges(
      {
        add: [
          { section: "tasks", text: "Not a pad section" },
          { section: "ideas", text: " " },
          { section: "now", text: "Should not be a list line" },
        ],
      },
      [],
      tags,
    );
    expect(out.adds).toEqual([]);
  });

  it("never edits or resolves a locked line", () => {
    const locked = item({ id: "a", locked: true });
    const out = validatePadChanges(
      { update: [{ id: "a", text: "Rewritten" }], resolve: ["a"] },
      [locked],
      tags,
    );
    expect(out.updates).toEqual([]);
    expect(out.resolves).toEqual([]);
  });

  it("ignores ids that don't exist or are already closed", () => {
    const done = item({ id: "b", status: "done" });
    const out = validatePadChanges(
      { resolve: ["b", "ghost"], update: [{ id: "ghost", text: "x y z" }] },
      [done],
      tags,
    );
    expect(out.resolves).toEqual([]);
    expect(out.updates).toEqual([]);
  });

  it("skips an add that repeats an open line in the same section", () => {
    const existing = item({ id: "a" });
    const out = validatePadChanges(
      {
        add: [
          { section: "questions", text: "Which sale section layout should GIMME use" },
          { section: "ideas", text: "Which sale section layout should GIMME use" },
        ],
      },
      [existing],
      tags,
    );
    expect(out.adds.map((a) => a.section)).toEqual(["ideas"]);
  });

  it("skips repeats within the same reply", () => {
    const out = validatePadChanges(
      {
        add: [
          { section: "ideas", text: "TikTok shop for Hilary Duff tour items" },
          { section: "ideas", text: "TikTok shop for the Hilary Duff tour items" },
        ],
      },
      [],
      tags,
    );
    expect(out.adds).toHaveLength(1);
  });

  it("caps how much one note can change", () => {
    const topics = [
      "tiktok shop",
      "email flows",
      "halloween drop",
      "amazon listings",
      "vinyl bundle",
      "tour merch",
      "loyalty program",
      "restock alerts",
      "spreadsheet previews",
      "ugc creators",
    ];
    const add = topics.map((topic) => ({ section: "ideas", text: `Try ${topic} next month` }));
    const out = validatePadChanges({ add }, [], tags);
    expect(out.adds).toHaveLength(NOTE_LIMITS.adds);
  });

  it("trims long text", () => {
    const out = validatePadChanges(
      { add: [{ section: "questions", text: "word ".repeat(200) }] },
      [],
      tags,
    );
    expect(out.adds[0]!.body.length).toBeLessThanOrEqual(240);
    expect(out.adds[0]!.body.endsWith("…")).toBe(true);
  });

  it("keeps a locked Now paragraph", () => {
    const now = item({ id: "n", section: "now", body: "My own summary", locked: true });
    expect(validatePadChanges({ now: "Flow's summary" }, [now], tags).now).toBeNull();
    expect(
      validatePadChanges({ now: "Flow's summary" }, [{ ...now, locked: false }], tags).now,
    ).toBe("Flow's summary");
  });

  it("tolerates garbage", () => {
    expect(hasChanges(validatePadChanges(null, [], tags))).toBe(false);
    expect(hasChanges(validatePadChanges({ add: "nope", update: 3 }, [], tags))).toBe(false);
  });
});

it("keeps only cited sources that were offered", () => {
  const out = validatePadChanges(
    { add: [{ section: "reference", text: "GIMME order GMR82998", sources: ["n1", "n9", 4] }] },
    [],
    tags,
    NOTE_LIMITS,
    new Set(["n1", "n2"]),
  );
  expect(out.adds[0]!.sourceIds).toEqual(["n1"]);
});

describe("summarizeChanges", () => {
  it("describes a change set in a few words", () => {
    const q = item({ id: "q" });
    const ref = item({ id: "r", section: "reference", body: "Order GMR82998" });
    const text = summarizeChanges(
      {
        adds: [
          { section: "questions", body: "a b c", tagIds: [], sourceIds: [] },
          { section: "ideas", body: "d e f", tagIds: [], sourceIds: [] },
          { section: "ideas", body: "g h i", tagIds: [], sourceIds: [] },
        ],
        updates: [{ id: "r", body: "Order GMR82998 shipped", tagIds: null }],
        resolves: ["q"],
        now: null,
      },
      [q, ref],
    );
    expect(text).toBe("+1 question · +2 ideas · 1 answered · 1 updated");
  });

  it("mentions Now only when nothing else changed", () => {
    expect(summarizeChanges({ adds: [], updates: [], resolves: [], now: "x y z" }, [])).toBe(
      "refreshed Now",
    );
  });
});

describe("similarity", () => {
  it("is high for rewordings and low for different lines", () => {
    expect(similarity("Ask Adam about the sale", "ask adam about sale")).toBeGreaterThan(0.7);
    expect(similarity("Ask Adam about the sale", "Order BINI merch samples")).toBeLessThan(0.2);
  });
});
