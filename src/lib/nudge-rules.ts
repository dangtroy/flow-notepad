/**
 * "Flow noticed" rules. Pure functions in, nudge drafts out; the server
 * stores them (once each, by dedupe key) and ranks them.
 */

import { mentionsDate } from "./outline";
import { splitPii } from "./privacy";

export type NudgeKind =
  | "lingering"
  | "follow_up"
  | "missing_detail"
  | "duplicate_task"
  | "duplicate_tag"
  | "conflicting_dates";

export type NudgeDraft = {
  kind: NudgeKind;
  question: string;
  dedupeKey: string;
  score: number;
  messageId?: string | undefined;
  tagId?: string | undefined;
  relatedIds?: string[] | undefined;
  payload?: NudgePayload | undefined;
};

/** Plain values only, so nudges can travel from server to browser. */
export type NudgePayload = Record<string, string | number | boolean | null>;

const DAY = 86_400_000;

function snippet(text: string, max = 60) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Open tasks untouched for longer than their client's patience (default 14 days). */
export function lingeringNudges(
  tasks: Array<{
    id: string;
    content: string;
    updatedAt: string;
    clientTagIds: string[];
    isCompleted: boolean;
  }>,
  lingerByTag: Map<string, number>,
  now = Date.now(),
  defaultDays = 14,
): NudgeDraft[] {
  const out: NudgeDraft[] = [];
  for (const task of tasks) {
    if (task.isCompleted) continue;
    const limit = Math.min(
      ...(task.clientTagIds.length
        ? task.clientTagIds.map((id) => lingerByTag.get(id) ?? defaultDays)
        : [defaultDays]),
    );
    const days = Math.floor((now - new Date(task.updatedAt).getTime()) / DAY);
    if (days < limit) continue;
    const age = days < 14 ? `${days} d` : `${Math.round(days / 7)} wk`;
    out.push({
      kind: "lingering",
      question: `untouched ${age} — still on? “${snippet(task.content, 48)}”`,
      dedupeKey: `lingering:${task.id}`,
      score: Math.min(70, 30 + Math.round(days / 7) * 5),
      messageId: task.id,
      tagId: task.clientTagIds[0],
    });
  }
  return out;
}

const FOLLOW_UP =
  /\b(follow(?:ing)?[\s-]?up|check(?:ing)?[\s-]in|waiting (?:on|for)|ping|chase|circle back|hear back|get back to)\b/i;

/** Capitalised names after the first word, or names Flow already knows. */
export function mentionsPerson(text: string, knownPeople: string[] = []): boolean {
  const lower = text.toLowerCase();
  if (
    knownPeople.some(
      (name) =>
        name.length > 1 &&
        new RegExp(`\\b${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(
          lower,
        ),
    )
  ) {
    return true;
  }
  if (/@\w+/.test(text)) return true;
  const words = text.split(/\s+/).slice(1);
  return words.some(
    (w) =>
      /^\p{Lu}\p{Ll}{2,}[,.!?:]?$/u.test(w) &&
      !/^(I|I'm|I'll|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/i.test(
        w.replace(/[,.!?:]$/, ""),
      ),
  );
}

/** "need to follow up" with no person or no date: ask who and when. */
export function followUpNudge(
  note: { id: string; content: string; dueAt: string | null; remindAt: string | null },
  knownPeople: string[] = [],
): NudgeDraft | null {
  if (!FOLLOW_UP.test(note.content)) return null;
  const hasPerson = mentionsPerson(note.content, knownPeople);
  const hasDate = Boolean(note.dueAt || note.remindAt) || mentionsDate(note.content);
  if (hasPerson && hasDate) return null;
  const question =
    !hasPerson && !hasDate
      ? "follow up with who? when?"
      : !hasPerson
        ? "follow up with who?"
        : "when should you follow up?";
  return {
    kind: "follow_up",
    question: `${question} “${snippet(note.content, 40)}”`,
    dedupeKey: `follow_up:${note.id}`,
    score: 60,
    messageId: note.id,
    payload: { needsPerson: !hasPerson, needsDate: !hasDate },
  };
}

/** Details a note can carry, detected by pattern. */
export const DETAIL_DETECTORS: Record<string, { label: string; test: (text: string) => boolean }> =
  {
    size: {
      label: "a size",
      test: (t) => /\b(xxs|xs|xl|xxl|[2-5]xl|small|medium|large|size\s+\w+)\b/i.test(t),
    },
    address: { label: "an address", test: (t) => splitPii(t).some((s) => s.kind === "address") },
    amount: {
      label: "an amount",
      test: (t) => /[$€£]\s?\d|\b\d+(\.\d\d)?\s?(usd|dollars)\b/i.test(t),
    },
    date: { label: "a date", test: (t) => mentionsDate(t) },
    code: {
      label: "a code",
      test: (t) => /\b[A-Z0-9]{5,}\b/.test(t) && /\b(code|promo|coupon|discount)\b/i.test(t),
    },
    endDate: {
      label: "an end date",
      test: (t) => /\b(ends?|expires?|until|thru|through)\b/i.test(t) && mentionsDate(t),
    },
  };

/**
 * Compares a new note to its closest past notes: if most of them (60%+, at
 * least 3) carry a detail this one lacks, ask for it. One question per note.
 */
export function missingDetailNudge(
  note: { id: string; content: string },
  neighbours: Array<{ content: string; similarity: number }>,
  minSimilarity = 0.72,
): NudgeDraft | null {
  const close = neighbours.filter((n) => n.similarity >= minSimilarity);
  if (close.length < 3) return null;
  for (const [key, detector] of Object.entries(DETAIL_DETECTORS)) {
    if (detector.test(note.content)) continue;
    const share = close.filter((n) => detector.test(n.content)).length / close.length;
    if (share >= 0.6) {
      return {
        kind: "missing_detail",
        question: `similar notes usually include ${detector.label} — add one? “${snippet(note.content, 36)}”`,
        dedupeKey: `missing_detail:${note.id}:${key}`,
        score: 50,
        messageId: note.id,
        payload: { detail: key },
      };
    }
  }
  return null;
}

function tokens(text: string) {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(
      (w) => !["the", "and", "for", "need", "with"].includes(w),
    ),
  );
}

export function jaccard(a: string, b: string) {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both += 1;
  return both / (x.size + y.size - both);
}

/** The same open task logged twice; if their dates disagree, say so. */
export function duplicateTaskNudges(
  tasks: Array<{
    id: string;
    content: string;
    createdAt: string;
    dueAt: string | null;
    isCompleted: boolean;
  }>,
  threshold = 0.8,
): NudgeDraft[] {
  const open = tasks.filter((t) => !t.isCompleted);
  const out: NudgeDraft[] = [];
  const used = new Set<string>();
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const a = open[i]!;
      const b = open[j]!;
      if (used.has(a.id) || used.has(b.id)) continue;
      if (jaccard(a.content, b.content) < threshold) continue;
      const [older, newer] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
      const conflicting =
        older.dueAt && newer.dueAt && older.dueAt.slice(0, 10) !== newer.dueAt.slice(0, 10);
      used.add(a.id);
      used.add(b.id);
      out.push({
        kind: conflicting ? "conflicting_dates" : "duplicate_task",
        question: conflicting
          ? `same task, two due dates — merge? “${snippet(older.content, 40)}”`
          : `logged twice — merge? “${snippet(older.content, 44)}”`,
        dedupeKey: `duplicate_task:${[older.id, newer.id].sort().join(":")}`,
        score: conflicting ? 58 : 55,
        messageId: older.id,
        relatedIds: [newer.id],
      });
    }
  }
  return out;
}

/** A tag that shares a name with a group or another tag ("Global" in two places). */
export function duplicateTagNudges(
  tags: Array<{ id: string; name: string; groupId: string | null; messageCount: number }>,
  groups: Array<{ id: string; name: string }>,
  normalize: (name: string) => string,
): NudgeDraft[] {
  const out: NudgeDraft[] = [];
  const byName = new Map<string, typeof tags>();
  for (const tag of tags) {
    const key = normalize(tag.name);
    byName.set(key, [...(byName.get(key) ?? []), tag]);
  }
  for (const [key, same] of byName) {
    if (same.length > 1) {
      const [keep, ...rest] = [...same].sort((a, b) => b.messageCount - a.messageCount);
      out.push({
        kind: "duplicate_tag",
        question: `“${keep!.name}” exists ${same.length} times — merge them?`,
        dedupeKey: `duplicate_tag:${key}`,
        score: 40,
        tagId: keep!.id,
        relatedIds: rest.map((t) => t.id),
        payload: { mode: "tags" },
      });
    }
    const group = groups.find((g) => normalize(g.name) === key);
    const loose = same.find((t) => t.groupId !== group?.id);
    if (group && loose) {
      out.push({
        kind: "duplicate_tag",
        question: `“${loose.name}” is both a group and a tag — move the tag into the group?`,
        dedupeKey: `duplicate_tag:group:${key}`,
        score: 40,
        tagId: loose.id,
        payload: { mode: "group", groupId: group.id },
      });
    }
  }
  return out;
}

/** At most `limit` nudges, most important first; paused kinds and snoozes hidden. */
export function rankNudges<T extends { score: number; kind: string; snoozeUntil?: string | null }>(
  nudges: T[],
  pausedKinds: Record<string, string> = {},
  now = Date.now(),
  limit = 5,
  maxPerKind = 3,
): T[] {
  return (
    nudges
      .filter((n) => !n.snoozeUntil || new Date(n.snoozeUntil).getTime() <= now)
      .filter((n) => !pausedKinds[n.kind] || new Date(pausedKinds[n.kind]!).getTime() <= now)
      .sort((a, b) => b.score - a.score)
      // Variety: at most three of one kind, so one noisy rule can't fill the card.
      .filter(
        (
          (counts) => (n: T) =>
            (counts.set(n.kind, (counts.get(n.kind) ?? 0) + 1).get(n.kind) ?? 0) <= maxPerKind
        )(new Map<string, number>()),
      )
      .slice(0, limit)
  );
}
