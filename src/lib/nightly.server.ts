import type { SupabaseClient } from "@supabase/supabase-js";

import { backfillEmbeddings, foldFeedback } from "./learning.server";

type Loose = SupabaseClient;

export type NightlyTask = "fold" | "embed" | "nudges" | "pad";

/** Extra per-user steps registered by later phases (the nudge scan). */
const steps: Array<(admin: Loose, userId: string) => Promise<number>> = [];
export function addNightlyStep(step: (admin: Loose, userId: string) => Promise<number>) {
  steps.push(step);
}

/**
 * One unit of background work for one user. Supabase's scheduler calls this
 * once per user and task, so each call stays inside the Worker's limit of 50
 * outgoing requests (Cloudflare's free plan): embeddings go 10 notes at a
 * time, every half hour, until all notes have one.
 */
export async function runTask(admin: Loose, userId: string, task: NightlyTask): Promise<number> {
  if (task === "fold") return (await foldFeedback(admin, userId)).processed;
  if (task === "embed") return backfillEmbeddings(admin, userId, 10);
  if (task === "pad") {
    const { refreshPads } = await import("./pad.server");
    return refreshPads(admin, userId);
  }
  let created = 0;
  for (const step of steps) created += await step(admin, userId);
  return created;
}
