import { describe, expect, it } from "vitest";

import {
  aliasCandidates,
  cadenceDays,
  glossaryFromEdits,
  nudgeAdjustments,
  peopleCandidates,
} from "./learning";
import { isClientTag, outlineFlags } from "./outline";
import { hasPii, splitPii } from "./privacy";

const NOW = new Date("2026-11-30T12:00:00Z").getTime();

describe("clients outline flags", () => {
  it("treats tags as clients unless they're task tags or the user said no", () => {
    const tasks = new Set(["g-tasks"]);
    expect(isClientTag({ is_client: null, group_id: null, message_count: 3 }, tasks)).toBe(true);
    expect(isClientTag({ is_client: null, group_id: "g-tasks", message_count: 3 }, tasks)).toBe(
      false,
    );
    expect(isClientTag({ is_client: false, group_id: null, message_count: 3 }, tasks)).toBe(false);
    expect(isClientTag({ is_client: true, group_id: null, message_count: 0 }, tasks)).toBe(true);
  });

  it("flags due, untouched, questions and dates that aren't tasks", () => {
    const task = outlineFlags(
      {
        content: "Coordinate QA drop",
        isTask: true,
        isCompleted: false,
        dueAt: "2026-08-30T00:00:00Z",
        dueIsFuzzy: true,
        updatedAt: "2026-10-01T00:00:00Z",
      },
      14,
      NOW,
    );
    expect(task.map((f) => f.kind)).toEqual(["due", "untouched"]);
    expect(task[0]).toMatchObject({ overdue: true });

    const note = outlineFlags(
      {
        content: "should we do the drop on sept 11?",
        isTask: false,
        isCompleted: false,
        dueAt: null,
        dueIsFuzzy: false,
        updatedAt: "2026-11-29T00:00:00Z",
      },
      14,
      NOW,
    );
    expect(note.map((f) => f.label)).toEqual(["question — decide", "dates, not a task"]);
  });

  it("gives done items no flags", () => {
    expect(
      outlineFlags(
        {
          content: "x?",
          isTask: true,
          isCompleted: true,
          dueAt: null,
          dueIsFuzzy: false,
          updatedAt: "2020-01-01T00:00:00Z",
        },
        14,
        NOW,
      ),
    ).toEqual([]);
  });
});

describe("privacy masking", () => {
  it("finds street addresses and phone numbers", () => {
    const segments = splitPii(
      "Ship to 1234 Main St, Austin, TX 78701 or call (512) 555-0172 thanks",
    );
    expect(segments.filter((s) => s.kind).map((s) => s.kind)).toEqual(["address", "phone"]);
    expect(segments.map((s) => s.text).join("")).toBe(
      "Ship to 1234 Main St, Austin, TX 78701 or call (512) 555-0172 thanks",
    );
  });

  it("leaves order numbers and plain counts alone", () => {
    expect(hasPii("check order #GMR82535 and 40 units")).toBe(false);
  });
});

describe("learning from corrections", () => {
  it("turns respellings into glossary entries", () => {
    const entries = glossaryFromEdits([
      { ai: "Send Fwfg the samples", user: "Send FWFG the samples" },
      { ai: "Ask Ely about it", user: "Ask Eli about it" },
      { ai: "totally different words here", user: "nothing in common now ok" },
    ]);
    expect(entries).toEqual(
      expect.arrayContaining([
        { term: "fwfg", expansion: "FWFG" },
        { term: "ely", expansion: "Eli" },
      ]),
    );
    expect(entries).toHaveLength(2);
  });

  it("learns aliases a client is called by", () => {
    const aliases = aliasCandidates(
      "CORB Lund",
      ["corb promo ends friday", "corb restock ask lane", "new corb hoodie mockups"],
      ["bini update", "gimme order", "falling in reverse qa"],
    );
    expect(aliases[0]).toBe("corb");
  });

  it("learns people who come up with a client", () => {
    expect(
      peopleCandidates("GIMME", [
        "Ask Adam about the sale",
        "Need Adam to confirm the details",
        "ok",
      ]),
    ).toEqual(["Adam"]);
  });

  it("measures cadence as the median gap", () => {
    expect(
      cadenceDays(
        ["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22"].map((d) => `${d}T00:00:00Z`),
      ),
    ).toBe(7);
    expect(cadenceDays(["2026-11-01T00:00:00Z"])).toBeNull();
  });

  it("adds patience after three dismissals and pauses noisy kinds", () => {
    const { linger, pauseKinds } = nudgeAdjustments(
      [
        { kind: "lingering", tagId: "gimme" },
        { kind: "lingering", tagId: "gimme" },
        { kind: "lingering", tagId: "gimme" },
        { kind: "follow_up", tagId: null },
      ],
      new Map([["gimme", 14]]),
    );
    expect(linger.get("gimme")).toBe(28);
    expect(pauseKinds).toEqual(["lingering"]);
  });
});
