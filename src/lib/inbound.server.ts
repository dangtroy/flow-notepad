import type { SupabaseClient } from "@supabase/supabase-js";

import { emailNoteText, type InboundEmail } from "./inbound-rules";
import { resolveNotepad } from "./notepads.server";
import { organizeMessage } from "./organize.server";
import { textToHtml } from "./rich-text";

type Loose = SupabaseClient;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A new private key for this person; any older key stops working. Shown once. */
export async function createInboundKey(db: Loose, userId: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const key = `flw_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const { error } = await db.from("inbound_keys").upsert(
    {
      user_id: userId,
      key_hash: await sha256(key),
      key_hint: key.slice(-4),
      created_at: new Date().toISOString(),
      last_used_at: null,
    },
    { onConflict: "user_id" },
  );
  if (error) throw error;
  return key;
}

export async function revokeInboundKey(db: Loose, userId: string) {
  const { error } = await db.from("inbound_keys").delete().eq("user_id", userId);
  if (error) throw error;
}

export async function inboundStatus(db: Loose, userId: string) {
  const { data } = await db
    .from("inbound_keys")
    .select("key_hint, created_at, last_used_at")
    .eq("user_id", userId)
    .maybeSingle();
  const row = data as { key_hint: string; created_at: string; last_used_at: string | null } | null;
  return row
    ? { hint: row.key_hint, createdAt: row.created_at, lastUsedAt: row.last_used_at }
    : null;
}

/** Who a key belongs to, or null. Uses the service client: the caller isn't signed in. */
export async function userForKey(admin: Loose, key: string): Promise<string | null> {
  if (!/^flw_[0-9a-f]{48}$/.test(key)) return null;
  const { data } = await admin
    .from("inbound_keys")
    .select("user_id")
    .eq("key_hash", await sha256(key))
    .maybeSingle();
  return (data as { user_id: string } | null)?.user_id ?? null;
}

const HOURLY_LIMIT = 60;

/**
 * Adds one email as a note in the person's main notepad, then organises it.
 * The same email (by Gmail id) is only ever added once.
 */
export async function ingestEmail(
  admin: Loose,
  userId: string,
  email: InboundEmail,
): Promise<{ status: "added" | "duplicate" | "limited"; id?: string }> {
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const recent = await admin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", hourAgo)
    .not("metadata->>email_id", "is", null);
  if ((recent.count ?? 0) >= HOURLY_LIMIT) return { status: "limited" };

  const notepadId = await resolveNotepad(admin as never, userId, null);
  const text = emailNoteText(email);
  const { data, error } = await admin
    .from("messages")
    .insert({
      user_id: userId,
      conversation_id: notepadId,
      type: "stream",
      content: text.slice(0, 20000),
      content_html: textToHtml(text),
      metadata: {
        source: "email",
        email_id: email.id,
        email_from: email.from,
        email_date: email.date,
      },
    })
    .select("id")
    .single();
  if (error) {
    // Unique index on the Gmail id: already added.
    if (error.code === "23505") return { status: "duplicate" };
    throw error;
  }
  const id = (data as { id: string }).id;
  await admin
    .from("inbound_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("user_id", userId);

  // Tag it (client, task, due date) and fold it into the pad. Both optional.
  await organizeMessage(admin as never, userId, id).catch(() => undefined);
  try {
    const { updatePadFromNote } = await import("./pad.server");
    await updatePadFromNote(admin, userId, id);
  } catch {
    // The hourly tidy-up will pick it up.
  }
  return { status: "added", id };
}
