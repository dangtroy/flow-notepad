/**
 * Rules for the composer's three modes, kept free of I/O so they're tested:
 *
 * - Raw saves exactly what was typed.
 * - Light may fix spelling, punctuation, capitals and list formatting only.
 *   acceptLightCleanup() rejects any result that drops a link or a number or
 *   changes length enough to suggest the meaning moved.
 * - Smart restructures: splits thoughts, makes tasks, extracts dates and
 *   entities, files under clients. normalizeSmartNotes() makes sure nothing
 *   typed is lost and nothing is invented.
 */

export type CleanupMode = "raw" | "light" | "smart";

export const CLEANUP_MODES: Array<{ value: CleanupMode; label: string; hint: string }> = [
  { value: "raw", label: "Raw", hint: "Save exactly what you typed" },
  { value: "light", label: "Light", hint: "Fix spelling, punctuation and capitals only" },
  {
    value: "smart",
    label: "Smart",
    hint: "Split, make tasks, find dates and clients — preview before saving",
  },
];

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;
// Tokens worth protecting whole: order numbers (#GMR82998), amounts ($40.50),
// codes (SUMMER25), times (3:30) and counts. A lone single digit is ignored,
// since a spelling fix may reasonably write it as a word.
const NUMBER_RE = /[#$€£]?[\p{L}]*\d[\p{L}\p{N}.,:/-]*/gu;

function urls(text: string) {
  return (text.match(URL_RE) ?? []).map((u) => u.replace(/[.,;]+$/, ""));
}

function numbers(text: string) {
  return (text.replace(URL_RE, " ").match(NUMBER_RE) ?? [])
    .map((n) => n.replace(/[.,:/-]+$/, "").replace(/,/g, ""))
    .filter((n) => n.length >= 2 || /^[#$€£]/.test(n));
}

function multisetMissing(source: string[], target: string[]) {
  const pool = new Map<string, number>();
  for (const item of target) pool.set(item, (pool.get(item) ?? 0) + 1);
  return source.filter((item) => {
    const left = pool.get(item) ?? 0;
    if (!left) return true;
    pool.set(item, left - 1);
    return false;
  });
}

/** True when a Light cleanup kept every link and number and roughly its length. */
export function acceptLightCleanup(original: string, cleaned: string): boolean {
  const a = original.trim();
  const b = cleaned.trim();
  if (!b) return false;
  if (multisetMissing(urls(a), urls(b)).length) return false;
  if (multisetMissing(numbers(a), numbers(b)).length) return false;
  const ratio = b.length / Math.max(1, a.length);
  // Short notes get more room: "fwd to eli" -> "Forward to Eli." is fine.
  const [low, high] = a.length < 40 ? [0.5, 2.2] : [0.7, 1.5];
  return ratio >= low && ratio <= high;
}

export type SmartEntities = {
  people: string[];
  amounts: string[];
  orderNumbers: string[];
  codes: string[];
  urls: string[];
};

export type SmartNote = {
  text: string;
  isTask: boolean;
  dueAt: string | null;
  dueIsFuzzy: boolean;
  /** Client names as the model gave them, matched to tags by the caller. */
  clients: string[];
  entities: SmartEntities;
};

const MAX_NOTES = 8;

function stringList(value: unknown, max = 12): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, max);
}

/**
 * Turns the model's JSON into safe notes. Anything typed that the model
 * dropped (a link, a number) is appended to the last note, so Smart can never
 * lose a detail. If the output is unusable, the whole input comes back as one
 * plain note.
 */
export function normalizeSmartNotes(raw: unknown, input: string, now = new Date()): SmartNote[] {
  const fallback: SmartNote[] = [
    {
      text: input.trim(),
      isTask: false,
      dueAt: null,
      dueIsFuzzy: false,
      clients: [],
      entities: { people: [], amounts: [], orderNumbers: [], codes: [], urls: urls(input) },
    },
  ];
  const list = (raw as { notes?: unknown })?.notes;
  if (!Array.isArray(list) || list.length === 0) return fallback;

  const notes: SmartNote[] = [];
  for (const item of list.slice(0, MAX_NOTES)) {
    const value = item as Record<string, unknown>;
    const text = typeof value["text"] === "string" ? value["text"].trim() : "";
    if (!text) continue;
    let dueAt: string | null = null;
    if (typeof value["due_at"] === "string") {
      const parsed = new Date(value["due_at"]);
      // A due date more than a day in the past is a misread, not a plan.
      if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime() - 86_400_000) {
        dueAt = parsed.toISOString();
      }
    }
    const entities = (value["entities"] ?? {}) as Record<string, unknown>;
    notes.push({
      text: text.slice(0, 4000),
      isTask: value["is_task"] === true,
      dueAt,
      dueIsFuzzy: value["due_is_fuzzy"] === true,
      clients: stringList(value["clients"], 4),
      entities: {
        people: stringList(entities["people"]),
        amounts: stringList(entities["amounts"]),
        orderNumbers: stringList(entities["order_numbers"]),
        codes: stringList(entities["codes"]),
        urls: urls(text),
      },
    });
  }
  if (!notes.length) return fallback;

  // Nothing typed may disappear: missing links and numbers go back in. Times
  // and dates that became a due date ("fri 3pm" -> due_at) count as kept.
  const combined = notes.map((note) => note.text).join("\n");
  const hasDue = notes.some((note) => note.dueAt);
  const becameDue = (token: string) =>
    hasDue && /^(\d{1,2}(:\d{2})?(am|pm)?|\d{1,2}\/\d{1,2}(\/\d{2,4})?)$/i.test(token);
  const missing = [
    ...multisetMissing(urls(input), urls(combined)),
    ...multisetMissing(numbers(input), numbers(combined)).filter((token) => !becameDue(token)),
  ];
  if (missing.length) {
    const last = notes[notes.length - 1]!;
    last.text = `${last.text}\n${missing.join(" ")}`;
    last.entities.urls = urls(last.text);
  }
  return notes;
}

/** Mono annotation shown in the Smart preview: "→ task · GIMME · Fri 3pm". */
export function smartAnnotation(note: SmartNote, now = new Date()): string {
  const parts: string[] = [];
  if (note.isTask) parts.push("task");
  parts.push(...note.clients);
  if (note.dueAt) {
    const due = new Date(note.dueAt);
    const days = Math.round((due.getTime() - now.getTime()) / 86_400_000);
    const day =
      days <= 0 && due.toDateString() === now.toDateString()
        ? "today"
        : days < 6
          ? due.toLocaleDateString(undefined, { weekday: "short" })
          : due.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const hasTime = !note.dueIsFuzzy && (due.getHours() !== 0 || due.getMinutes() !== 0);
    const time = hasTime
      ? ` ${due.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(":00", "").toLowerCase().replace(" ", "")}`
      : "";
    parts.push(`${note.dueIsFuzzy ? "~" : ""}${day}${time}`);
  }
  const extras = [...note.entities.orderNumbers, ...note.entities.amounts].slice(0, 2);
  parts.push(...extras);
  return parts.length ? `→ ${parts.join(" · ")}` : "→ note";
}

export type HintTerm = { term: string; label: string };

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Which clients a draft will land on, from tag names, aliases and glossary
 * terms matched as whole words. Runs in the browser on every pause in typing;
 * no AI involved.
 */
export function liveClientHint(text: string, terms: HintTerm[]): string[] {
  if (!text.trim()) return [];
  const found: string[] = [];
  for (const { term, label } of terms) {
    const cleaned = term.trim();
    if (cleaned.length < 2 || found.includes(label)) continue;
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}])${escapeRegExp(cleaned)}([^\\p{L}\\p{N}]|$)`,
      "iu",
    );
    if (pattern.test(text)) found.push(label);
  }
  return found.slice(0, 3);
}
