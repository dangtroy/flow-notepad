import type { SupabaseClient } from "@supabase/supabase-js";

import { backfillEmbeddings, foldFeedback } from "./learning.server";

type Loose = SupabaseClient;

export type NightlyReport = {
  users: number;
  corrections: number;
  embedded: number;
  nudges: number;
};

/** Extra per-user steps added by later phases (nudge scans). */
const steps: Array<(admin: Loose, userId: string) => Promise<number>> = [];
export function addNightlyStep(step: (admin: Loose, userId: string) => Promise<number>) {
  steps.push(step);
}

/**
 * The daily job: for each user, fold corrections into memory, embed notes
 * that have no vector yet, then run any extra steps (nudges). Capped per user
 * so one run stays well inside Worker limits.
 */
export async function runNightly(admin: Loose): Promise<NightlyReport> {
  const { data } = await admin.from("user_preferences").select("user_id");
  const userIds = [
    ...new Set(((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id)),
  ];
  const report: NightlyReport = { users: userIds.length, corrections: 0, embedded: 0, nudges: 0 };
  for (const userId of userIds) {
    try {
      report.corrections += (await foldFeedback(admin, userId)).processed;
      report.embedded += await backfillEmbeddings(admin, userId, 40);
      for (const step of steps) report.nudges += await step(admin, userId);
    } catch (error) {
      console.error("[nightly] user failed", userId, error);
    }
  }
  return report;
}
