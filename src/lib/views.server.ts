import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

import { isClientTag, outlineFlags, type OutlineFlag } from "./outline";
import { loadTaskTagIds } from "./tasks.server";

type Client = SupabaseClient<Database>;

export type OutlineItem = {
  id: string;
  content: string;
  isTask: boolean;
  isCompleted: boolean;
  dueAt: string | null;
  createdAt: string;
  flags: OutlineFlag[];
};

export type OutlineSection = {
  tag: { id: string; name: string; color: string | null };
  open: OutlineItem[];
  done: OutlineItem[];
};

const OUTLINE_LIMIT = 600;

/**
 * One section per client tag. Items are the notes carrying that tag; tasks get
 * a checkbox, done items collapse. A note with two client tags appears twice.
 */
export async function loadClientsOutline(
  supabase: Client,
  userId: string,
  notepadId: string,
): Promise<OutlineSection[]> {
  const [tagsRes, taskTagIds, groupsRes] = await Promise.all([
    supabase
      .from("tags")
      .select("id, name, color, is_client, group_id, sort_order, message_tags(count)")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId),
    loadTaskTagIds(supabase, userId, notepadId),
    supabase
      .from("tag_groups")
      .select("id, name")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId),
  ]);
  if (tagsRes.error) throw tagsRes.error;
  if (groupsRes.error) throw groupsRes.error;

  const taskGroupIds = new Set(
    (groupsRes.data ?? []).filter((g) => g.name.trim().toLowerCase() === "tasks").map((g) => g.id),
  );
  const taskTags = new Set(taskTagIds);
  const clients = (tagsRes.data ?? []).filter((tag) => {
    const count = (tag.message_tags as unknown as Array<{ count: number }> | null)?.[0]?.count ?? 0;
    return isClientTag(
      { is_client: tag.is_client, group_id: tag.group_id, message_count: count },
      taskGroupIds,
    );
  });
  if (!clients.length) return [];

  const clientIds = clients.map((tag) => tag.id);
  const profiles = await supabase
    .from("client_profiles" as never)
    .select("tag_id, linger_days")
    .eq("user_id", userId)
    .in("tag_id", clientIds);
  const lingerByTag = new Map<string, number>();
  for (const row of (
    profiles as { data: Array<{ tag_id: string; linger_days: number | null }> | null }
  ).data ?? []) {
    if (row.linger_days) lingerByTag.set(row.tag_id, row.linger_days);
  }

  const messages = await supabase
    .from("messages")
    .select(
      "id, content, is_completed, due_at, due_is_fuzzy, updated_at, created_at, message_tags!inner(tag_id), all_tags:message_tags(tag_id)",
    )
    .eq("user_id", userId)
    .eq("conversation_id", notepadId)
    .is("deleted_at", null)
    .is("parent_message_id", null)
    .in("message_tags.tag_id", clientIds)
    .order("created_at", { ascending: false })
    .limit(OUTLINE_LIMIT);
  if (messages.error) throw messages.error;

  const sections = new Map<string, OutlineSection>(
    clients.map((tag) => [
      tag.id,
      { tag: { id: tag.id, name: tag.name, color: tag.color }, open: [], done: [] },
    ]),
  );

  const now = Date.now();
  for (const row of messages.data ?? []) {
    const allTagIds = (
      (row as unknown as { all_tags: Array<{ tag_id: string }> }).all_tags ?? []
    ).map((t) => t.tag_id);
    const isTask = allTagIds.some((id) => taskTags.has(id));
    for (const tagId of allTagIds) {
      const section = sections.get(tagId);
      if (!section) continue;
      const item: OutlineItem = {
        id: row.id,
        content: row.content,
        isTask,
        isCompleted: row.is_completed,
        dueAt: row.due_at,
        createdAt: row.created_at,
        flags: outlineFlags(
          {
            content: row.content,
            isTask,
            isCompleted: row.is_completed,
            dueAt: row.due_at,
            dueIsFuzzy: Boolean(row.due_is_fuzzy),
            updatedAt: row.updated_at,
          },
          lingerByTag.get(tagId) ?? 14,
          now,
        ),
      };
      (row.is_completed ? section.done : section.open).push(item);
    }
  }

  // Open tasks with dates first (soonest first), then other open tasks, then notes.
  const rank = (item: OutlineItem) => (item.isTask ? (item.dueAt ? 0 : 1) : 2);
  for (const section of sections.values()) {
    section.open.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.dueAt && b.dueAt ? a.dueAt.localeCompare(b.dueAt) : 0) ||
        b.createdAt.localeCompare(a.createdAt),
    );
  }

  return [...sections.values()]
    .filter((section) => section.open.length + section.done.length > 0)
    .sort((a, b) => b.open.length - a.open.length || a.tag.name.localeCompare(b.tag.name));
}

export type SavedLink = { id: string; url: string; content: string; createdAt: string };

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/i;

/** Notes with a link that hasn't been opened from Flow yet, newest first. */
export async function loadUnreadLinks(
  supabase: Client,
  userId: string,
  notepadId: string,
): Promise<SavedLink[]> {
  const result = await supabase
    .from("messages")
    .select("id, content, created_at")
    .eq("user_id", userId)
    .eq("conversation_id", notepadId)
    .is("deleted_at", null)
    .is("link_opened_at", null)
    .ilike("content", "%http%")
    .order("created_at", { ascending: false })
    .limit(12);
  if (result.error) throw result.error;
  return (result.data ?? [])
    .map((row) => {
      const url = row.content.match(URL_PATTERN)?.[0];
      return url ? { id: row.id, url, content: row.content, createdAt: row.created_at } : null;
    })
    .filter((link): link is SavedLink => Boolean(link))
    .slice(0, 6);
}
