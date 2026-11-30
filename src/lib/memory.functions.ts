import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { foldFeedback } from "./learning.server";
import { resolveNotepad } from "./notepads.server";
import { isClientTag } from "./outline";

type Loose = SupabaseClient;

const list = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

function cleanList(values: string[] | undefined, max = 20): string[] | undefined {
  if (!values) return undefined;
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))].slice(0, max);
}

/** Settings → What Flow knows: every tag with its client status and profile, plus the glossary. */
export const getMemory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { notepadId?: string | null }) => ({
    notepadId: input?.notepadId ?? null,
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const loose = supabase as unknown as Loose;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    const [tags, groups, profiles, glossary, pending] = await Promise.all([
      supabase
        .from("tags")
        .select("id, name, color, is_client, group_id, message_tags(count)")
        .eq("user_id", userId)
        .eq("conversation_id", notepadId)
        .order("name"),
      supabase
        .from("tag_groups")
        .select("id, name")
        .eq("user_id", userId)
        .eq("conversation_id", notepadId),
      loose.from("client_profiles").select("*").eq("user_id", userId),
      loose
        .from("glossary")
        .select("id, term, expansion, kind, tag_id, source, hits")
        .eq("user_id", userId)
        .order("term"),
      loose
        .from("ai_feedback")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .is("processed_at", null),
    ]);
    const taskGroupIds = new Set(
      (groups.data ?? []).filter((g) => g.name.trim().toLowerCase() === "tasks").map((g) => g.id),
    );
    const profileByTag = new Map(
      ((profiles.data ?? []) as Array<Record<string, unknown>>).map((p) => [
        String(p["tag_id"]),
        p,
      ]),
    );
    return {
      tags: (tags.data ?? [])
        .filter((tag) => !(tag.group_id && taskGroupIds.has(tag.group_id)))
        .map((tag) => {
          const count =
            (tag.message_tags as unknown as Array<{ count: number }> | null)?.[0]?.count ?? 0;
          const profile = profileByTag.get(tag.id) ?? {};
          return {
            tagId: tag.id,
            name: tag.name,
            color: tag.color,
            noteCount: count,
            isClient: isClientTag(
              { is_client: tag.is_client, group_id: tag.group_id, message_count: count },
              taskGroupIds,
            ),
            aliases: list(profile["aliases"]),
            people: list(profile["people"]),
            products: list(profile["products"]),
            recurringTasks: list(profile["recurring_tasks"]),
            cadenceDays: (profile["cadence_days"] as number | null) ?? null,
            lingerDays: (profile["linger_days"] as number | null) ?? null,
          };
        }),
      glossary: (glossary.data ?? []) as Array<{
        id: string;
        term: string;
        expansion: string;
        kind: string;
        tag_id: string | null;
        source: string;
        hits: number;
      }>,
      pendingCorrections: pending.count ?? 0,
    };
  });

/** Edit a client's profile. Lists replace what was there; omitted fields stay. */
export const saveClientProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      tagId: string;
      aliases?: string[];
      people?: string[];
      products?: string[];
      lingerDays?: number | null;
    }) => {
      if (!input?.tagId) throw new Error("Missing client");
      const linger =
        input.lingerDays == null
          ? input.lingerDays
          : Math.max(1, Math.min(365, Math.round(input.lingerDays)));
      return {
        tagId: input.tagId,
        aliases: cleanList(input.aliases),
        people: cleanList(input.people),
        products: cleanList(input.products),
        lingerDays: linger,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const loose = context.supabase as unknown as Loose;
    const patch: Record<string, unknown> = {};
    if (data.aliases) patch["aliases"] = data.aliases;
    if (data.people) patch["people"] = data.people;
    if (data.products) patch["products"] = data.products;
    if (data.lingerDays !== undefined) patch["linger_days"] = data.lingerDays;
    const { data: existing } = await loose
      .from("client_profiles")
      .select("id")
      .eq("tag_id", data.tagId)
      .maybeSingle();
    const result = existing
      ? await loose.from("client_profiles").update(patch).eq("tag_id", data.tagId)
      : await loose
          .from("client_profiles")
          .insert({ user_id: context.userId, tag_id: data.tagId, ...patch });
    if (result.error) throw result.error;
    return { ok: true };
  });

/** Add or edit a glossary entry. The user's own entries are never overwritten by learning. */
export const saveGlossaryEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      id?: string;
      term: string;
      expansion: string;
      kind?: string;
      tagId?: string | null;
    }) => {
      const term = String(input?.term ?? "")
        .trim()
        .slice(0, 60);
      const expansion = String(input?.expansion ?? "")
        .trim()
        .slice(0, 120);
      if (!term || !expansion)
        throw new Error("A glossary entry needs both a word and what it means");
      const kind = input.kind === "client" || input.kind === "person" ? input.kind : "shorthand";
      return { id: input.id ?? null, term, expansion, kind, tagId: input.tagId ?? null };
    },
  )
  .handler(async ({ data, context }) => {
    const loose = context.supabase as unknown as Loose;
    const row = {
      term: data.term,
      expansion: data.expansion,
      kind: data.kind,
      tag_id: data.tagId,
      source: "user",
      updated_at: new Date().toISOString(),
    };
    // Same word (any capitalisation) updates the existing entry.
    const existingId =
      data.id ??
      (
        (
          await loose
            .from("glossary")
            .select("id")
            .eq("user_id", context.userId)
            .ilike("term", data.term)
            .maybeSingle()
        ).data as { id: string } | null
      )?.id;
    const result = existingId
      ? await loose.from("glossary").update(row).eq("id", existingId)
      : await loose.from("glossary").insert({ user_id: context.userId, ...row });
    if (result.error) throw result.error;
    return { ok: true };
  });

export const deleteGlossaryEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => {
    if (!input?.id) throw new Error("Missing entry");
    return { id: input.id };
  })
  .handler(async ({ data, context }) => {
    const loose = context.supabase as unknown as Loose;
    const { error } = await loose
      .from("glossary")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw error;
    return { ok: true };
  });

/** "Learn now": fold this user's pending corrections immediately. */
export const learnNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    foldFeedback(context.supabase as unknown as Loose, context.userId),
  );
