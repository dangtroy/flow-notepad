/**
 * Turning a forwarded or labelled email into a Flow note: keep the part the
 * person wrote or received, drop quoted history, signatures and tracking
 * junk. Pure, so it's unit-tested.
 */

export type InboundEmail = {
  id: string;
  from: string;
  subject: string;
  text: string;
  date: string | null;
  link: string | null;
};

const MAX_BODY = 4000;

/** Cuts the reply chain and signature off an email body. */
export function cleanEmailBody(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    // Where the quoted history starts.
    if (/^On .{4,200}wrote:\s*$/i.test(trimmed)) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}$/i.test(trimmed)) {
      // A forwarded email's own content is what matters: keep going, skip the marker.
      continue;
    }
    if (
      /^From: .+$/i.test(trimmed) &&
      kept.length > 3 &&
      /^(Sent|Date): /im.test(lines.join("\n"))
    ) {
      // Outlook-style quoted header block.
      if (kept.some((k) => k.trim())) break;
    }
    if (trimmed === "--" || trimmed === "-- ") break;
    if (/^Sent from my (iPhone|iPad|Android|phone)/i.test(trimmed)) break;
    if (trimmed.startsWith(">")) continue;
    kept.push(line.replace(/\s+$/, ""));
  }
  return kept
    .join("\n")
    .replace(/<https?:\/\/[^>]+>/g, "") // "Click here<https://tracking...>" leftovers
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_BODY);
}

/** "Adam Smith <adam@gimme.com>" → "Adam Smith". */
export function senderName(from: string): string {
  const match = from.match(/^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/);
  if (match) return match[1]!.trim();
  return from.trim();
}

export function validateInbound(raw: unknown): InboundEmail | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const id = str(r["id"], 200).trim();
  const text = str(r["text"], 60_000);
  const subject = str(r["subject"], 500).trim();
  if (!id || (!text.trim() && !subject)) return null;
  const link = str(r["link"], 1000).trim();
  return {
    id,
    from: str(r["from"], 300).trim(),
    subject,
    text,
    date: str(r["date"], 60).trim() || null,
    link: /^https:\/\/mail\.google\.com\//.test(link) ? link : null,
  };
}

/** The note's plain text: subject, who it's from, the cleaned body, and a link back. */
export function emailNoteText(email: InboundEmail): string {
  const head = [`✉ ${email.subject || "(no subject)"}`];
  if (email.from) head.push(`from ${senderName(email.from)}`);
  const body = cleanEmailBody(email.text);
  return [head.join(" — "), body, email.link ? `Open in Gmail: ${email.link}` : ""]
    .filter(Boolean)
    .join("\n\n");
}
