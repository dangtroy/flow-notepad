import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import type { ReactNode } from "react";

import { getLinkPreview } from "@/lib/flow.functions";
import { markLinkOpened } from "@/lib/views.functions";
import { cn } from "@/lib/utils";

export const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/i;

export function firstLink(text: string): string | null {
  return text.match(URL_PATTERN)?.[0] ?? null;
}

function domainOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * A link as a card: favicon, page title and domain, with the page image when
 * there's room. Fetched once per session. Opening it marks the note's link as
 * read, which takes it off Today's Saved links card.
 */
export function LinkCard({
  url,
  messageId,
  fallback,
  compact = false,
  bare = false,
}: {
  url: string;
  messageId?: string;
  fallback?: ReactNode;
  compact?: boolean;
  /** Show a card even when the page has no preview (Today's Saved links). */
  bare?: boolean;
}) {
  const queryClient = useQueryClient();
  const fetchPreview = useServerFn(getLinkPreview);
  const markOpened = useServerFn(markLinkOpened);
  const { data, isPending } = useQuery({
    queryKey: ["link-preview", url],
    queryFn: () => fetchPreview({ data: { url } }),
    staleTime: Infinity,
    gcTime: 1000 * 60 * 60,
    retry: false,
  });
  const preview = data?.preview;
  if (!preview && (isPending || fallback || !bare)) return <>{fallback ?? null}</>;

  const title = preview?.title ?? url;
  const domain = domainOf(preview?.url ?? url);

  return (
    <a
      href={preview?.url ?? url}
      target="_blank"
      rel="noopener noreferrer"
      style={{ textDecoration: "none" }}
      onClick={(event) => {
        event.stopPropagation();
        if (messageId) {
          void markOpened({ data: { id: messageId } })
            .then(() => queryClient.invalidateQueries({ queryKey: ["today", "links"] }))
            .catch(() => undefined);
        }
      }}
      className={cn(
        "flow-link-card group/link flex max-w-md items-stretch overflow-hidden rounded-lg border border-border bg-surface/60 transition-colors duration-150 hover:border-border-strong hover:bg-surface",
        compact ? "mt-0" : "mt-1.5",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-2">
        <span className="flex min-w-0 items-center gap-2">
          {preview?.favicon && (
            <img
              src={preview.favicon}
              alt=""
              width={14}
              height={14}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-3.5 w-3.5 shrink-0 rounded-sm"
              onError={(event) => {
                event.currentTarget.style.display = "none";
              }}
            />
          )}
          <span className="truncate text-[13px] font-medium text-foreground">{title}</span>
        </span>
        <span className="truncate font-mono text-micro text-ai-muted">{domain}</span>
      </span>
      {!compact && preview?.image && (
        <img
          src={preview.image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-auto w-24 shrink-0 object-cover"
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      )}
    </a>
  );
}
