/**
 * Pure rules for the living pad: what Flow may change after reading a note,
 * and how a change set is described. The model proposes; these rules decide.
 * No I/O here, so it's unit-tested.
 */

export const PAD_SECTIONS = ["now", "questions", "ideas", "reference", "about"] as const;
export type PadSection = (typeof PAD_SECTIONS)[number];
/** Sections Flow adds lines to. "now" is a single paragraph, set separately. */
export const LIST_SECTIONS = ["questions", "ideas", "reference", "about"] as const;
export type ListSection = (typeof LIST_SECTIONS)[number];

export type PadItem = {
  id: string;
  section: PadSection;
  body: string;
  tagIds: string[];
  sourceIds: string[];
  status: "open" | "done" | "dismissed";
  locked: boolean;
  updatedAt: string;
};

export type PadAdd = { section: ListSection; body: string; tagIds: string[]; sourceIds: string[] };
export type PadEdit = { id: string; body: string; tagIds: string[] | null };

export type PadChanges = {
  adds: PadAdd[];
  updates: PadEdit[];
  resolves: string[];
  /** New text for the "Now" paragraph, or null to leave it. */
  now: string | null;
};

export type PadLimits = { adds: number; updates: number; resolves: number };
export const NOTE_LIMITS: PadLimits = { adds: 4, updates: 4, resolves: 4 };
/** A doc re-read can catch up on several jots at once. */
export const DOC_LIMITS: PadLimits = { adds: 10, updates: 8, resolves: 8 };
export const REBUILD_LIMITS: PadLimits = { adds: 30, updates: 15, resolves: 15 };

const MAX_BODY: Record<ListSection, number> = {
  questions: 240,
  ideas: 280,
  reference: 400,
  about: 280,
};
const MAX_NOW = 600;

function isListSection(value: unknown): value is ListSection {
  return typeof value === "string" && (LIST_SECTIONS as readonly string[]).includes(value);
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length < 3) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
}

/** Word overlap (Jaccard) between two lines, 0..1. */
export function similarity(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / (wa.size + wb.size - shared);
}

const DUPLICATE = 0.7;

function tagIdsFrom(value: unknown, tagsByName: Map<string, string>): string[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  for (const name of value) {
    if (typeof name !== "string") continue;
    const id = tagsByName.get(name.replace(/^#/, "").trim().toLowerCase());
    if (id) ids.add(id);
  }
  return [...ids];
}

/**
 * Turns the model's reply into changes that are safe to apply:
 * - only known sections, non-empty text, trimmed to a sensible length;
 * - never edits or resolves a line the user wrote or edited (locked);
 * - never adds a line that repeats an open one in the same section;
 * - tags only by names that exist;
 * - capped, so one note can't rewrite the whole pad.
 */
export function validatePadChanges(
  raw: unknown,
  items: PadItem[],
  tagsByName: Map<string, string>,
  limits: PadLimits = NOTE_LIMITS,
  /** Note ids the model may cite as sources (a rebuild reads many notes). */
  allowedSources: Set<string> = new Set(),
): PadChanges {
  const out: PadChanges = { adds: [], updates: [], resolves: [], now: null };
  if (!raw || typeof raw !== "object") return out;
  const reply = raw as Record<string, unknown>;
  const open = items.filter((item) => item.status === "open");
  const editable = new Map(open.filter((item) => !item.locked).map((item) => [item.id, item]));
  const touched = new Set<string>();

  for (const entry of Array.isArray(reply["resolve"]) ? reply["resolve"] : []) {
    if (out.resolves.length >= limits.resolves) break;
    const id = typeof entry === "string" ? entry : null;
    if (!id || !editable.has(id) || touched.has(id)) continue;
    if (editable.get(id)!.section === "now") continue;
    touched.add(id);
    out.resolves.push(id);
  }

  for (const entry of Array.isArray(reply["update"]) ? reply["update"] : []) {
    if (out.updates.length >= limits.updates) break;
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const id = typeof e["id"] === "string" ? e["id"] : null;
    const item = id ? editable.get(id) : undefined;
    if (!id || !item || touched.has(id) || item.section === "now") continue;
    const body = cleanText(e["text"], MAX_BODY[item.section as ListSection] ?? 280);
    if (!body || body === item.body) continue;
    touched.add(id);
    out.updates.push({
      id,
      body,
      tagIds: Array.isArray(e["tags"]) ? tagIdsFrom(e["tags"], tagsByName) : null,
    });
  }

  const accepted: Array<{ section: ListSection; body: string }> = [];
  for (const entry of Array.isArray(reply["add"]) ? reply["add"] : []) {
    if (out.adds.length >= limits.adds) break;
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    if (!isListSection(e["section"])) continue;
    const section = e["section"];
    const body = cleanText(e["text"], MAX_BODY[section]);
    if (!body) continue;
    const repeats = [...open, ...accepted.map((a) => ({ ...a, status: "open" as const }))].some(
      (other) => other.section === section && similarity(other.body, body) >= DUPLICATE,
    );
    if (repeats) continue;
    accepted.push({ section, body });
    const sourceIds = Array.isArray(e["sources"])
      ? [
          ...new Set(
            e["sources"].filter((s): s is string => typeof s === "string" && allowedSources.has(s)),
          ),
        ]
      : [];
    out.adds.push({ section, body, tagIds: tagIdsFrom(e["tags"], tagsByName), sourceIds });
  }

  const now = cleanText(reply["now"], MAX_NOW);
  const current = open.find((item) => item.section === "now");
  if (now && (!current || (!current.locked && current.body !== now))) out.now = now;

  return out;
}

const NOUN: Record<ListSection, [string, string]> = {
  questions: ["question", "questions"],
  ideas: ["idea", "ideas"],
  reference: ["reference line", "reference lines"],
  about: ["fact about you", "facts about you"],
};

/** "+1 question · 2 ideas · 1 answered · 1 updated", for the update strip. */
export function summarizeChanges(changes: PadChanges, items: PadItem[]): string {
  const parts: string[] = [];
  for (const section of LIST_SECTIONS) {
    const n = changes.adds.filter((a) => a.section === section).length;
    if (n) parts.push(`+${n} ${NOUN[section][n === 1 ? 0 : 1]}`);
  }
  const answered = changes.resolves.filter(
    (id) => items.find((item) => item.id === id)?.section === "questions",
  ).length;
  const closed = changes.resolves.length - answered;
  if (answered) parts.push(`${answered} answered`);
  if (closed) parts.push(`${closed} closed`);
  if (changes.updates.length) parts.push(`${changes.updates.length} updated`);
  if (changes.now && !parts.length) parts.push("refreshed Now");
  return parts.join(" · ");
}

export function hasChanges(changes: PadChanges): boolean {
  return Boolean(
    changes.adds.length || changes.updates.length || changes.resolves.length || changes.now,
  );
}

/**
 * Groups rows under their client, biggest group first, rows without a client
 * last. Order inside a group is kept.
 */
export function groupByClient<T>(
  rows: T[],
  clientOf: (row: T) => string | null,
): Array<{ client: string | null; rows: T[] }> {
  const groups = new Map<string | null, T[]>();
  for (const row of rows) {
    const key = clientOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups]
    .map(([client, list]) => ({ client, rows: list }))
    .sort(
      (a, b) =>
        Number(a.client === null) - Number(b.client === null) || b.rows.length - a.rows.length,
    );
}
