import { describe, expect, it } from "vitest";

import {
  duplicateTagNudges,
  duplicateTaskNudges,
  followUpNudge,
  lingeringNudges,
  missingDetailNudge,
  rankNudges,
} from "./nudge-rules";

const NOW = new Date("2026-11-30T12:00:00Z").getTime();
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

describe("lingering", () => {
  it("flags open tasks untouched past the default 14 days", () => {
    const nudges = lingeringNudges(
      [
        {
          id: "a",
          content: "Update Superstore product titles",
          updatedAt: daysAgo(40),
          clientTagIds: [],
          isCompleted: false,
        },
        { id: "b", content: "fresh", updatedAt: daysAgo(3), clientTagIds: [], isCompleted: false },
        { id: "c", content: "done", updatedAt: daysAgo(60), clientTagIds: [], isCompleted: true },
      ],
      new Map(),
      NOW,
    );
    expect(nudges.map((n) => n.messageId)).toEqual(["a"]);
    expect(nudges[0]!.question).toMatch(/untouched 6 wk/);
    expect(nudges[0]!.dedupeKey).toBe("lingering:a");
  });

  it("respects a client's own patience", () => {
    const tasks = [
      {
        id: "a",
        content: "x",
        updatedAt: daysAgo(20),
        clientTagIds: ["gimme"],
        isCompleted: false,
      },
    ];
    expect(lingeringNudges(tasks, new Map([["gimme", 30]]), NOW)).toHaveLength(0);
    expect(lingeringNudges(tasks, new Map([["gimme", 7]]), NOW)).toHaveLength(1);
  });
});

describe("follow-up", () => {
  it("asks who and when when neither is there", () => {
    const nudge = followUpNudge({
      id: "n",
      content: "need to follow up",
      dueAt: null,
      remindAt: null,
    });
    expect(nudge?.question).toMatch(/^follow up with who\? when\?/);
    expect(nudge?.payload).toEqual({ needsPerson: true, needsDate: true });
  });

  it("asks only when if a person is named", () => {
    expect(
      followUpNudge({
        id: "n",
        content: "need to follow up with Kyle",
        dueAt: null,
        remindAt: null,
      })?.question,
    ).toMatch(/^when should you follow up\?/);
  });

  it("uses known people too", () => {
    const nudge = followUpNudge(
      { id: "n", content: "waiting on eli friday", dueAt: null, remindAt: null },
      ["Eli"],
    );
    expect(nudge).toBeNull();
  });

  it("stays quiet for notes that aren't follow-ups", () => {
    expect(
      followUpNudge({ id: "n", content: "the pack shots look great", dueAt: null, remindAt: null }),
    ).toBeNull();
  });

  it("is satisfied by a reminder", () => {
    expect(
      followUpNudge({ id: "n", content: "check in with Adam", dueAt: null, remindAt: daysAgo(-1) }),
    ).toBeNull();
  });
});

describe("missing detail", () => {
  const neighbours = [
    { content: "Fan package for Maria, size L, 1234 Main St, Austin, TX 78701", similarity: 0.82 },
    { content: "Fan package for Joe size M 55 W 3rd Avenue", similarity: 0.8 },
    { content: "Fan package — XL — 9 Oak Lane", similarity: 0.78 },
  ];

  it("asks for a detail most similar notes have", () => {
    const nudge = missingDetailNudge({ id: "n", content: "Fan package for Sam" }, neighbours);
    expect(nudge?.kind).toBe("missing_detail");
    expect(nudge?.question).toMatch(/usually include a size/);
  });

  it("stays quiet when the note already has it", () => {
    const nudge = missingDetailNudge(
      { id: "n", content: "Fan package for Sam size S, 12 Pine Rd" },
      neighbours,
    );
    expect(nudge).toBeNull();
  });

  it("needs at least three close neighbours", () => {
    expect(
      missingDetailNudge({ id: "n", content: "Fan package" }, neighbours.slice(0, 2)),
    ).toBeNull();
    expect(
      missingDetailNudge(
        { id: "n", content: "Fan package" },
        neighbours.map((n) => ({ ...n, similarity: 0.5 })),
      ),
    ).toBeNull();
  });
});

describe("duplicates", () => {
  it("pairs the same task logged twice, oldest first", () => {
    const nudges = duplicateTaskNudges([
      {
        id: "new",
        content: "Update Global back in stock email flows",
        createdAt: daysAgo(1),
        dueAt: null,
        isCompleted: false,
      },
      {
        id: "old",
        content: "update global back-in-stock email flows",
        createdAt: daysAgo(30),
        dueAt: null,
        isCompleted: false,
      },
      {
        id: "x",
        content: "Cancel Hinge subscription",
        createdAt: daysAgo(2),
        dueAt: null,
        isCompleted: false,
      },
    ]);
    expect(nudges).toHaveLength(1);
    expect(nudges[0]!.messageId).toBe("old");
    expect(nudges[0]!.relatedIds).toEqual(["new"]);
  });

  it("calls out conflicting dates", () => {
    const nudges = duplicateTaskNudges([
      {
        id: "a",
        content: "Review the August AMEX report",
        createdAt: daysAgo(10),
        dueAt: "2026-12-01T00:00:00Z",
        isCompleted: false,
      },
      {
        id: "b",
        content: "review the august amex report",
        createdAt: daysAgo(2),
        dueAt: "2026-12-05T00:00:00Z",
        isCompleted: false,
      },
    ]);
    expect(nudges[0]!.kind).toBe("conflicting_dates");
  });

  it("finds a tag that shares a group's name, and same-name tags", () => {
    const normalize = (s: string) => s.trim().toLowerCase();
    const nudges = duplicateTagNudges(
      [
        { id: "t1", name: "Global", groupId: null, messageCount: 3 },
        { id: "t2", name: "global ", groupId: null, messageCount: 1 },
        { id: "t3", name: "BINI", groupId: "g1", messageCount: 3 },
      ],
      [{ id: "g1", name: "Global" }],
      normalize,
    );
    const modes = nudges.map((n) => n.payload?.["mode"]);
    expect(modes).toContain("tags");
    expect(modes).toContain("group");
    expect(nudges.find((n) => n.payload?.["mode"] === "tags")!.tagId).toBe("t1");
  });
});

describe("ranking", () => {
  it("shows at most five, highest first, hiding snoozed and paused kinds", () => {
    const list = [
      { id: "1", kind: "lingering", score: 40 },
      { id: "2", kind: "follow_up", score: 60 },
      { id: "3", kind: "duplicate_tag", score: 40 },
      { id: "4", kind: "missing_detail", score: 50 },
      { id: "5", kind: "lingering", score: 70 },
      { id: "6", kind: "lingering", score: 35 },
      { id: "7", kind: "follow_up", score: 99, snoozeUntil: daysAgo(-3) },
    ];
    const ranked = rankNudges(list, { duplicate_tag: daysAgo(-10) }, NOW);
    expect(ranked.map((n) => n.id)).toEqual(["5", "2", "4", "1", "6"]);
  });

  it("shows at most three of one kind", () => {
    const list = Array.from({ length: 6 }, (_, i) => ({
      id: `l${i}`,
      kind: "lingering",
      score: 70 - i,
    }));
    const ranked = rankNudges([...list, { id: "f", kind: "follow_up", score: 10 }], {}, NOW);
    expect(ranked.map((n) => n.id)).toEqual(["l0", "l1", "l2", "f"]);
  });
});
