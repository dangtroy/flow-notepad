import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState, useSyncExternalStore } from "react";

import { Composer, type CleanupMeta } from "@/components/flow/composer";
import { PadView } from "@/components/flow/pad-view";
import { MaskedText } from "@/components/flow/masked-text";
import { getStreamPage } from "@/lib/flow.functions";
import type { FlowMessage } from "@/lib/flow.server";
import { tagAccent } from "@/lib/tag-colors";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { useSendNote } from "@/lib/use-send-note";
import { useTaskTagIds } from "@/lib/use-tags";
import { cn } from "@/lib/utils";
import { LoadingRows } from "@/components/flow/loading-rows";

export const Route = createFileRoute("/_authenticated/")({
  head: () => ({ meta: [{ title: "Pad — Flow" }] }),
  component: HomePage,
});

function greeting(now = new Date()) {
  const hour = now.getHours();
  if (hour < 5) return "Late night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function timeLabel(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const WIDE = "(min-width: 1024px)";

/** True on screens wide enough for the side-by-side layout (Tailwind's lg). */
function useWide() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

/**
 * Home: write on the left, watch the pad update on the right. On phones the
 * pad fills the screen and the note box is pinned to the bottom.
 */
function HomePage() {
  const notepadId = useActiveNotepadId();
  const { user } = Route.useRouteContext() as {
    user: { email?: string; user_metadata?: Record<string, unknown> };
  };
  const firstName =
    String(user?.user_metadata?.["full_name"] ?? user?.user_metadata?.["name"] ?? "").split(
      " ",
    )[0] || (user?.email ?? "").split("@")[0];
  const sendNote = useSendNote();
  // Only one note box at a time: two editors would fight over the saved draft.
  const wide = useWide();
  const onSend = (html: string, cleanup: CleanupMeta, tagIds: string[], remindAt: string | null) =>
    void sendNote(html, cleanup, { tagIds, remindAt });

  const now = new Date();
  const dateLine = now.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <aside
        aria-label="Write"
        className="hidden min-h-0 w-[42%] max-w-[560px] shrink-0 flex-col overflow-y-auto border-r border-border/70 lg:flex"
      >
        <div className="flex flex-col gap-6 px-6 pb-12 pt-10 xl:px-8">
          {/* A quiet line, not a second page title: the Pad is the page. */}
          <header className="flex items-baseline justify-between gap-3">
            <p className="text-ui text-muted-foreground">
              {greeting(now)}
              {firstName ? `, ${firstName}` : ""}
            </p>
            <p className="font-mono text-micro text-ai-muted">{dateLine}</p>
          </header>
          {wide && <Composer variant="inline" onSend={onSend} />}
          <RecentNotes notepadId={notepadId} />
        </div>
      </aside>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[760px] px-4 pb-16 pt-8 sm:pt-10 lg:px-8">
          <PadView />
        </div>
      </main>

      {!wide && (
        <div className="lg:hidden">
          <Composer onSend={onSend} />
        </div>
      )}
    </div>
  );
}

function RecentNotes({ notepadId }: { notepadId: string | null }) {
  const navigate = useNavigate();
  const fetchPage = useServerFn(getStreamPage);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const recent = useQuery({
    queryKey: ["today", "recent", notepadId ?? "none", tagFilter ?? "all"],
    queryFn: () =>
      fetchPage({ data: { notepadId, limit: 20, tagIds: tagFilter ? [tagFilter] : [] } }),
    enabled: Boolean(notepadId),
  });
  const messages = useMemo(
    () => [...(recent.data?.messages ?? [])].reverse().filter((m) => !m.parent_message_id),
    [recent.data],
  );

  // Chips: the tags that appear most in the unfiltered recent notes (cached).
  const allRecent = useQuery({
    queryKey: ["today", "recent", notepadId ?? "none", "all"],
    queryFn: () => fetchPage({ data: { notepadId, limit: 20, tagIds: [] } }),
    enabled: Boolean(notepadId),
  });
  const taskTagIds = useTaskTagIds();
  const chips = useMemo(() => {
    const counts = new Map<string, { id: string; name: string; color: string | null; n: number }>();
    for (const message of (allRecent.data?.messages ?? []) as FlowMessage[]) {
      for (const tag of message.tags) {
        // "Task" is a status, not a topic: it never becomes a filter chip.
        if (taskTagIds.has(tag.id)) continue;
        const entry = counts.get(tag.id) ?? { ...tag, n: 0 };
        entry.n += 1;
        counts.set(tag.id, entry);
      }
    }
    return [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 8);
  }, [allRecent.data, taskTagIds]);

  return (
    <section aria-label="Recent" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="text-ui font-medium text-foreground">Recent</h2>
        <Link
          to="/stream"
          className="ml-auto font-mono text-micro text-ai-muted hover:text-foreground"
        >
          open stream
        </Link>
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <Chip active={!tagFilter} onClick={() => setTagFilter(null)}>
            all
          </Chip>
          {chips.map((chip) => (
            <Chip
              key={chip.id}
              active={tagFilter === chip.id}
              onClick={() => setTagFilter(tagFilter === chip.id ? null : chip.id)}
            >
              <span
                aria-hidden
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: tagAccent(chip.color) }}
              />
              {chip.name}
            </Chip>
          ))}
        </div>
      )}
      <div className="-mx-2 flex flex-col">
        {recent.isPending ? (
          <LoadingRows rows={5} className="px-2" />
        ) : messages.length === 0 ? (
          <div className="px-2 py-2">
            <Empty>nothing here yet</Empty>
          </div>
        ) : (
          messages.slice(0, 12).map((message) => (
            <Link
              key={message.id}
              to="/stream"
              search={message.id.startsWith("temp-") ? {} : { focus: message.id }}
              className={cn(
                "flex min-h-11 items-baseline gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-elevated/60 sm:min-h-0",
                message.id.startsWith("temp-") && "animate-flow-in",
              )}
            >
              <span className="w-14 shrink-0 font-mono text-micro tabular-nums text-ai-muted">
                {timeLabel(message.created_at)}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-body-sm text-foreground",
                  message.is_completed && "text-muted-foreground line-through",
                )}
              >
                <MaskedText text={message.content} />
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {message.tags.slice(0, 3).map((tag) => (
                  <span
                    key={tag.id}
                    title={tag.name}
                    aria-label={tag.name}
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: tagAccent(tag.color) }}
                  />
                ))}
              </span>
            </Link>
          ))
        )}
      </div>
    </section>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 font-mono text-micro transition-colors sm:h-6",
        active
          ? "border-primary/60 bg-accent-quiet text-foreground"
          : "border-border text-ai-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-2 font-mono text-micro text-ai-muted">{children}</p>;
}
