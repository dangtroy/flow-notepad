import type { SupabaseClient } from "@supabase/supabase-js";

import { chatCompletion, parseJsonObject } from "./ai.server";
import {
  type ListSection,
  NOTE_LIMITS,
  type PadChanges,
  type PadItem,
  type PadLimits,
  REBUILD_LIMITS,
  hasChanges,
  summarizeChanges,
  validatePadChanges,
} from "./pad-rules";

// The pad tables are newer than the generated types; use them untyped.
type Loose = SupabaseClient;

export type PadUpdate = {
  id: string;
  kind: "note" | "rebuild";
  summary: string;
  createdAt: string;
  undone: boolean;
};

type ItemRow = {
  id: string;
  section: PadItem["section"];
  body: string;
  tag_ids: string[];
  source_ids: string[];
  status: PadItem["status"];
  locked: boolean;
  updated_at: string;
  resolved_at: string | null;
};

const ITEM_COLUMNS =
  "id, section, body, tag_ids, source_ids, status, locked, updated_at, resolved_at";

function toItem(row: ItemRow): PadItem & { resolvedAt: string | null } {
  return {
    id: row.id,
    section: row.section,
    body: row.body,
    tagIds: row.tag_ids ?? [],
    sourceIds: row.source_ids ?? [],
    status: row.status,
    locked: row.locked,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
  };
}

async function loadItems(db: Loose, userId: string, notepadId: string, recentDoneDays = 0) {
  const open = await db
    .from("pad_items")
    .select(ITEM_COLUMNS)
    .eq("user_id", userId)
    .eq("conversation_id", notepadId)
    .eq("status", "open")
    .order("created_at", { ascending: true })
    .limit(300);
  if (open.error) throw open.error;
  const items = (open.data as ItemRow[]).map(toItem);
  if (!recentDoneDays) return items;
  const since = new Date(Date.now() - recentDoneDays * 86_400_000).toISOString();
  const done = await db
    .from("pad_items")
    .select(ITEM_COLUMNS)
    .eq("user_id", userId)
    .eq("conversation_id", notepadId)
    .eq("status", "done")
    .gte("resolved_at", since)
    .order("resolved_at", { ascending: false })
    .limit(30);
  return [...items, ...((done.data as ItemRow[] | null) ?? []).map(toItem)];
}

/** The pad page: open lines, lines closed in the last few days, the latest update. */
export async function loadPad(db: Loose, userId: string, notepadId: string) {
  const [items, updates] = await Promise.all([
    loadItems(db, userId, notepadId, 3),
    db
      .from("pad_updates")
      .select("id, kind, summary, created_at, undone_at")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);
  const recent: PadUpdate[] = (
    (updates.data as Array<{
      id: string;
      kind: "note" | "rebuild";
      summary: string;
      created_at: string;
      undone_at: string | null;
    }> | null) ?? []
  ).map((u) => ({
    id: u.id,
    kind: u.kind,
    summary: u.summary,
    createdAt: u.created_at,
    undone: Boolean(u.undone_at),
  }));
  // The notes each line came from, so a line can show where it came from.
  const sourceIds = [...new Set(items.flatMap((item) => item.sourceIds))].slice(0, 150);
  const sources: Record<string, { content: string; createdAt: string }> = {};
  if (sourceIds.length) {
    const notes = await db
      .from("messages")
      .select("id, content, created_at")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .in("id", sourceIds);
    for (const n of (notes.data as Array<{
      id: string;
      content: string;
      created_at: string;
    }> | null) ?? []) {
      sources[n.id] = { content: n.content.slice(0, 300), createdAt: n.created_at };
    }
  }
  return { items, updates: recent, sources };
}

async function loadTagNames(db: Loose, userId: string, notepadId: string) {
  const res = await db
    .from("tags")
    .select("id, name")
    .eq("user_id", userId)
    .eq("conversation_id", notepadId);
  const rows = (res.data as Array<{ id: string; name: string }> | null) ?? [];
  return {
    byId: new Map(rows.map((t) => [t.id, t.name])),
    byName: new Map(rows.map((t) => [t.name.trim().toLowerCase(), t.id])),
  };
}

async function loadOpenTasks(db: Loose, userId: string, notepadId: string) {
  const res = await db
    .from("task_messages")
    .select("content, due_at, metadata")
    .eq("user_id", userId)
    .eq("conversation_id", notepadId)
    .eq("is_completed", false)
    .order("due_at", { ascending: true, nullsFirst: false })
    .limit(40);
  return (
    (res.data as Array<{ content: string; due_at: string | null; metadata: unknown }> | null) ?? []
  ).map((t) => {
    const label = (t.metadata as Record<string, unknown> | null)?.["task_label"];
    return {
      text: (typeof label === "string" && label.trim() ? label : t.content).slice(0, 160),
      due: t.due_at ? t.due_at.slice(0, 10) : null,
    };
  });
}

async function loadDismissed(db: Loose, userId: string, notepadId: string) {
  const res = await db
    .from("pad_items")
    .select("body")
    .eq("user_id", userId)
    .eq("conversation_id", notepadId)
    .eq("status", "dismissed")
    .order("updated_at", { ascending: false })
    .limit(25);
  return ((res.data as Array<{ body: string }> | null) ?? []).map((r) => r.body);
}

const SECTION_GUIDE = `Sections you maintain:
- questions: open decisions or unknowns the person still has to settle, written as a short question. Only when the notes clearly imply one.
- ideas: possibilities and someday thoughts that are not concrete tasks. Tasks are tracked elsewhere: never add a task here.
- reference: lasting facts worth finding later: order numbers, what a link is for, contacts, specs, prices, logins locations (never passwords). Keep identifiers exactly as written.
- about: lasting facts about the person: which stores and clients they work on and what they do for each (the tags are mostly their clients), colleagues and their roles, routines, preferences. Keep this section filled: one line per client they clearly work on, plus people and routines.
- now: one or two short plain sentences (under 35 words) on what matters most right now, using open tasks (with due dates) and recent notes. Name at most three things. No greetings, no hype.`;

const RULES = `Rules:
- Short lines in the person's own terms. Never invent facts, names, dates or numbers.
- Don't add a line that repeats an existing one: update that line instead.
- Don't add a question or idea that an open task already covers (see "open_tasks"): the task is enough.
- Resolve a question only when the notes answer it; resolve any line that is clearly finished or no longer true.
- Never re-add anything from "dismissed": the person removed those.
- Tag lines only with names from "tags" (usually the client or store it is about).
- Reply with JSON only: {"add":[{"section":"questions|ideas|reference|about","text":"…","tags":["name"],"sources":["n1"]}],"update":[{"id":"p3","text":"…","tags":["name"]}],"resolve":["p2"],"now":"…"}. Use [] for nothing.`;

type Shorthand = { toReal: Map<string, string>; toShort: Map<string, string> };

function shorthand(prefix: string, ids: string[]): Shorthand {
  const toReal = new Map<string, string>();
  const toShort = new Map<string, string>();
  ids.forEach((id, i) => {
    toReal.set(`${prefix}${i + 1}`, id);
    toShort.set(id, `${prefix}${i + 1}`);
  });
  return { toReal, toShort };
}

/** Swaps the short ids the model saw (p3, n12) back to real ones. */
function expandIds(raw: unknown, items: Shorthand, notes: Shorthand): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const reply = raw as Record<string, unknown>;
  const real = (s: unknown) => (typeof s === "string" ? (items.toReal.get(s) ?? s) : s);
  return {
    ...reply,
    resolve: Array.isArray(reply["resolve"]) ? reply["resolve"].map(real) : [],
    update: Array.isArray(reply["update"])
      ? reply["update"].map((u) =>
          u && typeof u === "object"
            ? { ...(u as object), id: real((u as Record<string, unknown>)["id"]) }
            : u,
        )
      : [],
    add: Array.isArray(reply["add"])
      ? reply["add"].map((a) => {
          if (!a || typeof a !== "object") return a;
          const sources = (a as Record<string, unknown>)["sources"];
          return {
            ...(a as object),
            sources: Array.isArray(sources)
              ? sources.map((s) => (typeof s === "string" ? (notes.toReal.get(s) ?? s) : s))
              : [],
          };
        })
      : [],
  };
}

function padForPrompt(items: PadItem[], tagNames: Map<string, string>, short: Shorthand) {
  return items
    .filter((item) => item.status === "open" && item.section !== "now")
    .map((item) => ({
      id: short.toShort.get(item.id),
      section: item.section,
      text: item.body,
      tags: item.tagIds.map((id) => tagNames.get(id)).filter(Boolean),
      ...(item.locked ? { written_by_person: true } : {}),
    }));
}

/** Writes a validated change set and records it so it can be undone. */
async function applyChanges(
  db: Loose,
  userId: string,
  notepadId: string,
  items: PadItem[],
  changes: PadChanges,
  meta: { kind: "note" | "rebuild"; sourceMessageId: string | null },
): Promise<PadUpdate | null> {
  if (!hasChanges(changes)) return null;
  const now = new Date().toISOString();
  const log: Array<Record<string, unknown>> = [];
  const byId = new Map(items.map((item) => [item.id, item]));

  if (changes.adds.length) {
    const rows = changes.adds.map((add) => ({
      user_id: userId,
      conversation_id: notepadId,
      section: add.section,
      body: add.body,
      tag_ids: add.tagIds,
      source_ids: meta.sourceMessageId ? [meta.sourceMessageId] : add.sourceIds,
    }));
    const inserted = await db.from("pad_items").insert(rows).select("id");
    if (inserted.error) throw inserted.error;
    for (const row of (inserted.data as Array<{ id: string }>) ?? [])
      log.push({ op: "add", itemId: row.id });
  }

  for (const edit of changes.updates) {
    const before = byId.get(edit.id)!;
    const sources = meta.sourceMessageId
      ? [...new Set([...before.sourceIds, meta.sourceMessageId])]
      : before.sourceIds;
    const res = await db
      .from("pad_items")
      .update({
        body: edit.body,
        tag_ids: edit.tagIds ?? before.tagIds,
        source_ids: sources,
        updated_at: now,
      })
      .eq("id", edit.id)
      .eq("user_id", userId)
      .eq("locked", false);
    if (!res.error) {
      log.push({
        op: "update",
        itemId: edit.id,
        before: { body: before.body, tag_ids: before.tagIds, source_ids: before.sourceIds },
      });
    }
  }

  if (changes.resolves.length) {
    const res = await db
      .from("pad_items")
      .update({ status: "done", resolved_at: now, updated_at: now })
      .in("id", changes.resolves)
      .eq("user_id", userId)
      .eq("locked", false);
    if (!res.error) for (const id of changes.resolves) log.push({ op: "resolve", itemId: id });
  }

  if (changes.now) {
    const current = items.find((item) => item.section === "now" && item.status === "open");
    if (current) {
      await db
        .from("pad_items")
        .update({ body: changes.now, updated_at: now })
        .eq("id", current.id)
        .eq("user_id", userId)
        .eq("locked", false);
      log.push({
        op: "update",
        itemId: current.id,
        before: { body: current.body, tag_ids: [], source_ids: [] },
      });
    } else {
      const inserted = await db
        .from("pad_items")
        .insert({ user_id: userId, conversation_id: notepadId, section: "now", body: changes.now })
        .select("id")
        .single();
      if (!inserted.error) log.push({ op: "add", itemId: (inserted.data as { id: string }).id });
    }
  }

  const summary = summarizeChanges(changes, items) || "updated";
  const saved = await db
    .from("pad_updates")
    .insert({
      user_id: userId,
      conversation_id: notepadId,
      source_message_id: meta.sourceMessageId,
      kind: meta.kind,
      summary,
      changes: log,
    })
    .select("id, created_at")
    .single();
  if (saved.error) throw saved.error;
  const row = saved.data as { id: string; created_at: string };
  return { id: row.id, kind: meta.kind, summary, createdAt: row.created_at, undone: false };
}

async function askModel(
  system: string,
  context: unknown,
  tier: "light" | "smart",
  timeoutMs: number,
): Promise<unknown> {
  const reply = await chatCompletion(
    [
      { role: "system", content: system },
      { role: "user", content: JSON.stringify(context) },
    ],
    { tier, timeoutMs },
  );
  return parseJsonObject(reply);
}

/**
 * After a note is saved: ask the model what, if anything, this note changes on
 * the pad. Most notes change nothing or one line.
 */
export async function updatePadFromNote(
  db: Loose,
  userId: string,
  messageId: string,
): Promise<PadUpdate | null> {
  const note = await db
    .from("messages")
    .select("id, content, conversation_id, created_at, deleted_at, message_tags(tag_id)")
    .eq("id", messageId)
    .eq("user_id", userId)
    .maybeSingle();
  const row = note.data as {
    content: string;
    conversation_id: string;
    created_at: string;
    deleted_at: string | null;
    message_tags: Array<{ tag_id: string }> | null;
  } | null;
  if (!row || row.deleted_at || !row.content.trim()) return null;
  const notepadId = row.conversation_id;

  const [items, tags, tasks, dismissed] = await Promise.all([
    loadItems(db, userId, notepadId),
    loadTagNames(db, userId, notepadId),
    loadOpenTasks(db, userId, notepadId),
    loadDismissed(db, userId, notepadId),
  ]);
  const itemIds = shorthand(
    "p",
    items.map((i) => i.id),
  );
  const now = items.find((i) => i.section === "now");

  const raw = await askModel(
    `You keep one person's living notepad organised from the quick notes they write. A new note just arrived; decide what, if anything, it changes on the pad. Most notes change nothing or one line, and "now" only changes when priorities shift.\n\n${SECTION_GUIDE}\n\n${RULES}`,
    {
      today: new Date().toISOString().slice(0, 10),
      pad: padForPrompt(items, tags.byId, itemIds),
      now: now?.body ?? null,
      open_tasks: tasks,
      dismissed,
      tags: [...tags.byId.values()],
      note: {
        text: row.content.slice(0, 3000),
        tags: (row.message_tags ?? []).map((t) => tags.byId.get(t.tag_id)).filter(Boolean),
        written_at: row.created_at,
      },
    },
    "light",
    25_000,
  );
  const changes = validatePadChanges(
    expandIds(raw, itemIds, shorthand("n", [])),
    items,
    tags.byName,
    NOTE_LIMITS,
  );
  return applyChanges(db, userId, notepadId, items, changes, {
    kind: "note",
    sourceMessageId: messageId,
  });
}

/**
 * Reads the recent stream and brings the whole pad up to date: fills it the
 * first time, and each night merges duplicates, closes stale lines and
 * rewrites "Now".
 */
export async function rebuildPad(
  db: Loose,
  userId: string,
  notepadId: string,
  limits: PadLimits = REBUILD_LIMITS,
): Promise<PadUpdate | null> {
  const notesRes = await db
    .from("messages")
    .select("id, content, created_at, message_tags(tag_id)")
    .eq("user_id", userId)
    .eq("conversation_id", notepadId)
    .is("deleted_at", null)
    .is("parent_message_id", null)
    .order("created_at", { ascending: false })
    .limit(120);
  if (notesRes.error) throw notesRes.error;
  const notes = (
    notesRes.data as Array<{
      id: string;
      content: string;
      created_at: string;
      message_tags: Array<{ tag_id: string }> | null;
    }>
  ).filter((n) => n.content.trim());
  if (!notes.length) return null;

  const [items, tags, tasks, dismissed] = await Promise.all([
    loadItems(db, userId, notepadId),
    loadTagNames(db, userId, notepadId),
    loadOpenTasks(db, userId, notepadId),
    loadDismissed(db, userId, notepadId),
  ]);
  const itemIds = shorthand(
    "p",
    items.map((i) => i.id),
  );
  const noteIds = shorthand(
    "n",
    notes.map((n) => n.id),
  );
  const now = items.find((i) => i.section === "now");

  const raw = await askModel(
    `You keep one person's living notepad organised from the quick notes they write. Read their recent notes (newest first) and bring the pad up to date: add what is missing, merge duplicates (update one line, resolve the other), resolve lines that are answered or stale, and rewrite "now". Cite the notes each new line comes from in "sources". "clients" lists the tags they write about most: make sure "about" has one line for each client that has 2 or more notes and no line yet, saying what the person does for that client according to the notes.\n\n${SECTION_GUIDE}\n\n${RULES}`,
    {
      today: new Date().toISOString().slice(0, 10),
      pad: padForPrompt(items, tags.byId, itemIds),
      now: now?.body ?? null,
      open_tasks: tasks,
      dismissed,
      tags: [...tags.byId.values()],
      clients: clientCounts(notes, tags.byId),
      notes: notes.map((n) => ({
        id: noteIds.toShort.get(n.id),
        date: n.created_at.slice(0, 10),
        text: n.content.slice(0, 400),
        tags: (n.message_tags ?? []).map((t) => tags.byId.get(t.tag_id)).filter(Boolean),
      })),
    },
    "smart",
    45_000,
  );
  const changes = validatePadChanges(
    expandIds(raw, itemIds, noteIds),
    items,
    tags.byName,
    limits,
    new Set(notes.map((n) => n.id)),
  );
  return applyChanges(db, userId, notepadId, items, changes, {
    kind: "rebuild",
    sourceMessageId: null,
  });
}

/** How many recent notes carry each tag, most first. */
function clientCounts(
  notes: Array<{ message_tags: Array<{ tag_id: string }> | null }>,
  names: Map<string, string>,
) {
  const counts = new Map<string, number>();
  for (const note of notes) {
    for (const t of note.message_tags ?? []) {
      const name = names.get(t.tag_id);
      if (name && name.toLowerCase() !== "task") counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([name, count]) => ({ name, notes: count }));
}

/** Reverses one change set: removes added lines, restores edited ones, reopens closed ones. */
export async function undoPadUpdate(db: Loose, userId: string, updateId: string) {
  const res = await db
    .from("pad_updates")
    .select("id, changes, undone_at")
    .eq("id", updateId)
    .eq("user_id", userId)
    .maybeSingle();
  const update = res.data as {
    changes: Array<Record<string, unknown>>;
    undone_at: string | null;
  } | null;
  if (!update || update.undone_at) return { ok: false };
  const now = new Date().toISOString();
  for (const change of [...(update.changes ?? [])].reverse()) {
    const itemId = String(change["itemId"] ?? "");
    if (!itemId) continue;
    if (change["op"] === "add") {
      await db
        .from("pad_items")
        .delete()
        .eq("id", itemId)
        .eq("user_id", userId)
        .eq("locked", false);
    } else if (change["op"] === "resolve") {
      await db
        .from("pad_items")
        .update({ status: "open", resolved_at: null, updated_at: now })
        .eq("id", itemId)
        .eq("user_id", userId);
    } else if (change["op"] === "update") {
      const before = (change["before"] ?? {}) as Record<string, unknown>;
      if (typeof before["body"] !== "string") continue;
      await db
        .from("pad_items")
        .update({
          body: before["body"],
          ...(Array.isArray(before["tag_ids"]) ? { tag_ids: before["tag_ids"] } : {}),
          ...(Array.isArray(before["source_ids"]) ? { source_ids: before["source_ids"] } : {}),
          updated_at: now,
        })
        .eq("id", itemId)
        .eq("user_id", userId)
        .eq("locked", false);
    }
  }
  await db.from("pad_updates").update({ undone_at: now }).eq("id", updateId).eq("user_id", userId);
  return { ok: true };
}

/** The person edits, closes, dismisses or reopens a line. Edited lines are theirs from then on. */
export async function editPadItem(
  db: Loose,
  userId: string,
  input: { id: string; body?: string; status?: PadItem["status"] },
) {
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { updated_at: now };
  if (typeof input.body === "string") {
    const body = input.body.replace(/\s+/g, " ").trim().slice(0, 2000);
    if (!body) throw new Error("A line can't be empty");
    patch["body"] = body;
    patch["locked"] = true;
  }
  if (input.status) {
    patch["status"] = input.status;
    patch["resolved_at"] = input.status === "open" ? null : now;
  }
  const res = await db.from("pad_items").update(patch).eq("id", input.id).eq("user_id", userId);
  if (res.error) throw res.error;
  return { ok: true };
}

export async function addPadItem(
  db: Loose,
  userId: string,
  notepadId: string,
  input: { section: ListSection | "now"; body: string },
) {
  const body = input.body.replace(/\s+/g, " ").trim().slice(0, 2000);
  if (!body) throw new Error("A line can't be empty");
  if (input.section === "now") {
    const existing = await db
      .from("pad_items")
      .select("id")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId)
      .eq("section", "now")
      .eq("status", "open")
      .maybeSingle();
    const current = existing.data as { id: string } | null;
    if (current) return editPadItem(db, userId, { id: current.id, body });
  }
  const res = await db.from("pad_items").insert({
    user_id: userId,
    conversation_id: notepadId,
    section: input.section,
    body,
    locked: true,
  });
  if (res.error) throw res.error;
  return { ok: true };
}

/**
 * Nightly: tidy each notepad that has new notes since its last tidy-up.
 * At most three notepads per user, to stay inside one Worker call's limits.
 */
export async function refreshPads(db: Loose, userId: string): Promise<number> {
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const active = await db
    .from("messages")
    .select("conversation_id, created_at")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(300);
  const latestByPad = new Map<string, string>();
  for (const row of (active.data as Array<{
    conversation_id: string;
    created_at: string;
  }> | null) ?? []) {
    if (!latestByPad.has(row.conversation_id)) latestByPad.set(row.conversation_id, row.created_at);
  }
  let done = 0;
  for (const [notepadId, latest] of [...latestByPad].slice(0, 3)) {
    const last = await db
      .from("pad_updates")
      .select("created_at")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId)
      .eq("kind", "rebuild")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const lastAt = (last.data as { created_at: string } | null)?.created_at;
    if (lastAt && lastAt > latest) continue;
    try {
      if (await rebuildPad(db, userId, notepadId)) done++;
    } catch (error) {
      console.warn("[pad] nightly rebuild failed", error);
    }
  }
  return done;
}
