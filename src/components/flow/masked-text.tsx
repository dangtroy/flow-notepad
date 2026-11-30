import { useMemo, useState } from "react";

import { splitPii } from "@/lib/privacy";

const URLS = /https?:\/\/[^\s<>"')\]]+/gi;

/** Long URLs collapse to their domain in lists: "docs.google.com/…". */
function withShortLinks(text: string) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URLS)) {
    const start = match.index ?? 0;
    if (start > cursor) parts.push(text.slice(cursor, start));
    let label = match[0];
    try {
      const url = new URL(match[0]);
      label = url.hostname.replace(/^www\./, "") + (url.pathname.length > 1 ? "/…" : "");
    } catch {
      // Not a parseable URL: show it as written.
    }
    parts.push(
      <span key={start} title={match[0]} className="font-mono text-[0.85em] text-ai">
        {label}
      </span>,
    );
    cursor = start + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.length ? parts : text;
}

/**
 * Plain text for list views with customer details hidden: addresses and phone
 * numbers show as "address saved" / "phone saved" until tapped.
 */
export function MaskedText({ text, className }: { text: string; className?: string }) {
  const segments = useMemo(() => splitPii(text), [text]);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());

  return (
    <span className={className}>
      {segments.map((segment, index) =>
        !segment.kind || revealed.has(index) ? (
          <span key={index}>{withShortLinks(segment.text)}</span>
        ) : (
          <button
            key={index}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setRevealed((current) => new Set(current).add(index));
            }}
            title="Tap to show"
            className="mx-0.5 inline-flex items-center rounded border border-border px-1.5 py-px align-baseline font-mono text-micro text-ai-muted hover:text-foreground"
          >
            {segment.kind === "address" ? "address saved" : "phone saved"}
          </button>
        ),
      )}
    </span>
  );
}
