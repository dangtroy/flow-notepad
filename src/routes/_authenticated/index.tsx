import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";

import { Composer } from "@/components/flow/composer";
import { LinkCard } from "@/components/flow/link-card";
import { MaskedText } from "@/components/flow/masked-text";
import { NudgeList } from "@/components/flow/nudge-list";
import { getStreamPage, getTasks, setMessageCompletion } from "@/lib/flow.functions";
import type { FlowMessage } from "@/lib/flow.server";
import type { FlowTask } from "@/lib/tasks.server";
import { getUnreadLinks } from "@/lib/views.functions";
import { formatDue } from "@/lib/outline";
import { tagAccent } from "@/lib/tag-colors";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { useSendNote } from "@/lib/use-send-note";
import { useTaskTagIds } from "@/lib/use-tags";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/")({
  head: () => ({ meta: [{ title: "Today — Flow" }] }),
  component: TodayPage,
});

function greeting(now = new Date()) {
  const hour = now.getHours();
  if (hour < 5) return "Late night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function endOfToday() {
  const date = new Date();
  date.setHours(23, 59, 59, 999);
  return date.getTime();
}

function timeLabel(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Landing page: write first, then what needs you, then what you wrote lately. */
function TodayPage() {
  const notepadId = useActiveNotepadId();
  const { user } = Route.useRouteContext() as {
    user: { email?: string; user_metadata?: Record<string, unknown> };
  };
  const firstName =
    String(user?.user_metadata?.["full_name"] ?? user?.user_metadata?.["name"] ?? "").split(
      " ",
    )[0] || (user?.email ?? "").split("@")[0];
  const sendNote = useSendNote();

  const now = new Date();
  const dateLine = now.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-8 px-4 pb-16 pt-8 sm:pt-12">
        <header className="flex flex-col gap-1">
          <h1 className="text-[26px] font-semibold tracking-tight text-foreground">
            {greeting(now)}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="font-mono text-micro text-ai-muted">{dateLine}</p>
        </header>

        <div>
          <Composer
            variant="inline"
            onSend={(html, cleanup, tagIds, remindAt) =>
              void sendNote(html, cleanup, { tagIds, remindAt })
            }
          />
        </div>

        <section aria-label="Needs you" className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <DueTodayCard notepadId={notepadId} />
          <FlowNoticedCard />
          <SavedLinksCard notepadId={notepadId} />
        </section>

        <RecentNotes notepadId={notepadId} />
      </div>
    </div>
  );
}

function Card({
  title,
  count,
  children,
  action,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-border bg-surface p-3.5">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-[13px] font-medium text-foreground">{title}</h2>
        {typeof count === "number" && (
          <span className="font-mono text-micro tabular-nums text-ai-muted">{count}</span>
        )}
        <span className="ml-auto">{action}</span>
      </div>
      <div className="flex min-w-0 flex-col">{children}</div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-2 font-mono text-micro text-ai-muted">{children}</p>;
}

function DueTodayCard({ notepadId }: { notepadId: string | null }) {
  const queryClient = useQueryClient();
  const fetchTasks = useServerFn(getTasks);
  const complete = useServerFn(setMessageCompletion);
  const tasks = useQuery({
    queryKey: ["tasks", notepadId ?? "none"] as const,
    queryFn: () => fetchTasks({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });
  const cutoff = endOfToday();
  const due = (tasks.data?.tasks ?? [])
    .filter(
      (task) => !task.is_completed && task.due_at && new Date(task.due_at).getTime() <= cutoff,
    )
    .sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? ""));

  async function toggle(task: FlowTask) {
    queryClient.setQueryData<{ tasks: FlowTask[] }>(["tasks", notepadId ?? "none"], (current) =>
      current
        ? {
            ...current,
            tasks: current.tasks.map((t) => (t.id === task.id ? { ...t, is_completed: true } : t)),
          }
        : current,
    );
    try {
      await complete({ data: { id: task.id, completed: true } });
      toast("Done", {
        action: {
          label: "Undo",
          onClick: () => {
            void complete({ data: { id: task.id, completed: false } }).then(() =>
              queryClient.invalidateQueries({ queryKey: ["tasks"] }),
            );
          },
        },
      });
    } catch {
      toast.error("Couldn't update that task");
    }
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["stream"] });
  }

  return (
    <Card
      title="Due today"
      count={due.length}
      action={
        <Link
          to="/stream"
          search={{ view: "tasks" }}
          className="font-mono text-micro text-ai-muted hover:text-foreground"
        >
          all tasks
        </Link>
      }
    >
      {tasks.isPending ? (
        <Empty>loading…</Empty>
      ) : due.length === 0 ? (
        <Empty>nothing due today</Empty>
      ) : (
        due.slice(0, 6).map((task) => {
          const overdue = new Date(task.due_at!).getTime() < Date.now() - 12 * 3600_000;
          return (
            <div key={task.id} className="flex min-h-11 items-start gap-2.5 py-1.5 sm:min-h-0">
              <button
                type="button"
                role="checkbox"
                aria-checked={false}
                aria-label={`Mark "${task.label ?? task.content}" done`}
                onClick={() => void toggle(task)}
                className="mt-[3px] inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border border-muted-foreground/50 text-transparent transition-colors hover:border-foreground hover:text-muted-foreground/60 max-sm:h-5 max-sm:w-5"
              >
                <Check className="h-2.5 w-2.5 [stroke-width:2.4]" />
              </button>
              <span className="min-w-0 flex-1 text-[13.5px] leading-snug text-foreground">
                <MaskedText text={task.label ?? task.content} />
              </span>
              {/* Plain string, not cn(): tailwind-merge would drop the size class. */}
              <span
                className={`shrink-0 pt-0.5 font-mono text-micro tabular-nums ${overdue ? "text-destructive" : "text-ai-muted"}`}
              >
                {formatDue(task.due_at!, task.due_is_fuzzy)}
              </span>
            </div>
          );
        })
      )}
    </Card>
  );
}

function FlowNoticedCard() {
  return (
    <Card title="Flow noticed">
      <NudgeList limit={5} />
    </Card>
  );
}

function SavedLinksCard({ notepadId }: { notepadId: string | null }) {
  const fetchLinks = useServerFn(getUnreadLinks);
  const links = useQuery({
    queryKey: ["today", "links", notepadId ?? "none"],
    queryFn: () => fetchLinks({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });
  const list = links.data?.links ?? [];
  return (
    <Card title="Saved links" count={list.length}>
      {links.isPending ? (
        <Empty>loading…</Empty>
      ) : list.length === 0 ? (
        <Empty>no unread links</Empty>
      ) : (
        <div className="flex flex-col gap-1.5">
          {list.slice(0, 4).map((link) => (
            <LinkCard key={link.id} url={link.url} messageId={link.id} compact bare />
          ))}
        </div>
      )}
    </Card>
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
        <h2 className="text-[13px] font-medium text-foreground">Recent</h2>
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
      <div className="flex flex-col divide-y divide-border/50 rounded-xl border border-border bg-surface/40">
        {recent.isPending ? (
          <div className="px-3.5 py-3">
            <Empty>loading…</Empty>
          </div>
        ) : messages.length === 0 ? (
          <div className="px-3.5 py-3">
            <Empty>nothing here yet</Empty>
          </div>
        ) : (
          messages.slice(0, 12).map((message) => (
            <button
              key={message.id}
              type="button"
              onClick={() => void navigate({ to: "/stream" })}
              className="flex min-h-11 items-baseline gap-3 px-3.5 py-2 text-left transition-colors hover:bg-surface sm:min-h-0"
            >
              <span className="w-14 shrink-0 font-mono text-micro tabular-nums text-ai-muted">
                {timeLabel(message.created_at)}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-[13.5px] text-foreground",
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
            </button>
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
