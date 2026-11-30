/**
 * Pure rules for the Clients outline: which tags count as clients, and the
 * small mono flags shown beside each item. No I/O here, so it's unit-tested.
 */

export type OutlineFlag =
  | { kind: "due"; label: string; overdue: boolean }
  | { kind: "untouched"; label: string }
  | { kind: "question"; label: string }
  | { kind: "dates"; label: string };

export type OutlineItemInput = {
  content: string;
  isTask: boolean;
  isCompleted: boolean;
  dueAt: string | null;
  dueIsFuzzy: boolean;
  updatedAt: string;
};

const DAY = 86_400_000;

/** A tag is a client unless the user said otherwise or it is a task tag. */
export function isClientTag(
  tag: { is_client: boolean | null; group_id: string | null; message_count: number },
  taskGroupIds: Set<string>,
): boolean {
  if (tag.is_client !== null) return tag.is_client;
  if (tag.group_id && taskGroupIds.has(tag.group_id)) return false;
  return tag.message_count > 0;
}

const QUESTION = /\?\s*$|\?\s|\b(decide|should we|which one|or should|thoughts on)\b/i;

/** Dates written in the text: "sept 11", "9/14", "friday", "next week", "EOD". */
const DATE_WORDS =
  /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b|\b(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?\b|\b(tomorrow|next week|end of (the )?(week|month)|eod|eow)\b/i;

export function mentionsDate(text: string): boolean {
  return DATE_WORDS.test(text);
}

export function formatDue(iso: string, fuzzy: boolean, now = Date.now()): string {
  const due = new Date(iso);
  const days = Math.round((due.getTime() - now) / DAY);
  const prefix = fuzzy ? "~" : "";
  if (days === 0) return `${prefix}today`;
  if (days === 1) return `${prefix}tomorrow`;
  if (days > 1 && days < 6)
    return `${prefix}${due.toLocaleDateString(undefined, { weekday: "short" })}`;
  return `${prefix}${due.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

/** "untouched 3 wk" once an open task has sat for lingerDays or more. */
export function untouchedLabel(
  updatedAt: string,
  lingerDays: number,
  now = Date.now(),
): string | null {
  const days = Math.floor((now - new Date(updatedAt).getTime()) / DAY);
  if (days < lingerDays) return null;
  if (days < 14) return `untouched ${days} d`;
  return `untouched ${Math.round(days / 7)} wk`;
}

export function outlineFlags(
  item: OutlineItemInput,
  lingerDays = 14,
  now = Date.now(),
): OutlineFlag[] {
  if (item.isCompleted) return [];
  const flags: OutlineFlag[] = [];
  if (item.isTask && item.dueAt) {
    flags.push({
      kind: "due",
      label: formatDue(item.dueAt, item.dueIsFuzzy, now),
      overdue: new Date(item.dueAt).getTime() < now - DAY / 2,
    });
  }
  if (item.isTask) {
    const untouched = untouchedLabel(item.updatedAt, lingerDays, now);
    if (untouched) flags.push({ kind: "untouched", label: untouched });
  }
  if (QUESTION.test(item.content)) flags.push({ kind: "question", label: "question — decide" });
  if (!item.isTask && mentionsDate(item.content)) {
    flags.push({ kind: "dates", label: "dates, not a task" });
  }
  return flags;
}
