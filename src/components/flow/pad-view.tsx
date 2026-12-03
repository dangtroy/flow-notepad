import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { LoadingRows } from "@/components/flow/loading-rows";
import { toast } from "sonner";

import { LinkCard } from "@/components/flow/link-card";
import { MaskedText } from "@/components/flow/masked-text";
import { AskDock } from "@/components/flow/ask-flow";
import { DOC_TODO_EVENT, docKey } from "@/components/flow/doc-view";
import { getDoc } from "@/lib/doc.functions";
import { NudgeList } from "@/components/flow/nudge-list";
import { Keys } from "@/components/flow/settings/shortcuts-section";
import { isMac, useShortcutBindings } from "@/lib/use-shortcuts";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Link } from "@tanstack/react-router";
import {
  getPinnedMessages,
  getReminders,
  getTasks,
  setMessageCompletion,
} from "@/lib/flow.functions";
import type { FlowMessage } from "@/lib/flow.server";
import type { FlowTag } from "@/lib/flow.server";
import { formatDue } from "@/lib/outline";
import { usePadWorking } from "@/lib/pad-activity";
import { type PadPanel, PAD_PANELS, usePadPrefs } from "@/lib/pad-prefs";
import { listNudges } from "@/lib/nudges.functions";
import { groupByClient, type ListSection, type PadItem } from "@/lib/pad-rules";
import {
  addPadItemFn,
  editPadItemFn,
  getPad,
  rebuildPadFn,
  undoPadUpdateFn,
} from "@/lib/pad.functions";
import { tagAccent } from "@/lib/tag-colors";
import type { FlowTask } from "@/lib/tasks.server";
import { getUnreadLinks } from "@/lib/views.functions";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { useTags, useTaskTagIds } from "@/lib/use-tags";
import { cn } from "@/lib/utils";

type Sources = Record<string, { content: string; createdAt: string }>;
type Line = PadItem & { resolvedAt: string | null };

const LIST_TITLES: Record<ListSection, { title: string; empty: string; doneLabel: string }> = {
  questions: {
    title: "Questions to think about",
    empty: "no open questions",
    doneLabel: "Answered",
  },
  ideas: { title: "Ideas & someday", empty: "no ideas yet", doneLabel: "Done" },
  reference: { title: "Remember", empty: "nothing saved for later", doneLabel: "No longer true" },
  about: {
    title: "About you",
    empty: "Flow hasn't learned anything about you yet",
    doneLabel: "No longer true",
  },
};
const ORDER: ListSection[] = ["questions", "ideas", "reference", "about"];

function ago(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/**
 * Lines whose content changed since the last render (new, edited, closed),
 * for a few seconds after each pad refresh. Nothing lights up on first load.
 */
function useChangedIds(items: Line[]): Set<string> {
  const previous = useRef<Map<string, string> | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  useEffect(() => {
    const current = new Map(items.map((item) => [item.id, `${item.updatedAt}|${item.status}`]));
    const before = previous.current;
    previous.current = current;
    if (!before || !items.length) return;
    const fresh = new Set([...current].filter(([id, v]) => before.get(id) !== v).map(([id]) => id));
    if (!fresh.size) return;
    setChanged(fresh);
    const timer = setTimeout(() => setChanged(new Set()), 4500);
    return () => clearTimeout(timer);
  }, [items]);
  return changed;
}

/** One living document Flow keeps organised from the stream. */
export function PadView() {
  const notepadId = useActiveNotepadId();
  const queryClient = useQueryClient();
  const fetchPad = useServerFn(getPad);
  const fetchTasks = useServerFn(getTasks);
  const rebuild = useServerFn(rebuildPadFn);
  const undo = useServerFn(undoPadUpdateFn);
  const tagsQuery = useTags();
  const taskTagIds = useTaskTagIds();
  const [filter, setFilter] = useState<string | null>(null);
  const working = usePadWorking();
  const prefs = usePadPrefs();

  const pad = useQuery({
    queryKey: ["pad", notepadId ?? "none"] as const,
    queryFn: () => fetchPad({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });
  const tasks = useQuery({
    queryKey: ["tasks", notepadId ?? "none"] as const,
    queryFn: () => fetchTasks({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });

  const refresh = useMutation({
    mutationFn: () => rebuild({ data: { notepadId } }),
    onSuccess: ({ update }) => {
      void queryClient.invalidateQueries({ queryKey: ["pad"] });
      toast(update ? `Pad updated · ${update.summary}` : "Your pad is already up to date");
    },
    onError: () => toast.error("Couldn't update the pad. Try again in a minute."),
  });

  const tagsById = useMemo(
    () => new Map((tagsQuery.data ?? []).map((tag) => [tag.id, tag as FlowTag])),
    [tagsQuery.data],
  );
  const items = useMemo(() => (pad.data?.items ?? []) as Line[], [pad.data]);
  const sources = (pad.data?.sources ?? {}) as Sources;
  const openTasks = useMemo(
    () => (tasks.data?.tasks ?? []).filter((task) => !task.is_completed),
    [tasks.data],
  );

  // Clients to filter by: tags that appear on pad lines or open tasks (not task tags).
  const filterTags = useMemo(() => {
    const counts = new Map<string, number>();
    const bump = (id: string) => {
      if (!taskTagIds.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
    };
    for (const item of items) if (item.status === "open") item.tagIds.forEach(bump);
    for (const task of openTasks) task.tags.forEach((tag) => bump(tag.id));
    return [...counts]
      .map(([id, count]) => ({ tag: tagsById.get(id), count }))
      .filter((entry): entry is { tag: FlowTag; count: number } => Boolean(entry.tag))
      .sort((a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name));
  }, [items, openTasks, tagsById, taskTagIds]);

  const matches = (tagIds: string[]) => !filter || tagIds.includes(filter);
  const visible = items.filter((item) => matches(item.tagIds));
  const now = items.find((item) => item.section === "now" && item.status === "open");
  const tasksShown = openTasks.filter((task) => matches(task.tags.map((t) => t.id)));
  // Dated tasks first, soonest on top; undated after, as they came.
  const todo = [...tasksShown].sort(
    (a, b) =>
      (a.due_at ? 0 : 1) - (b.due_at ? 0 : 1) || (a.due_at ?? "").localeCompare(b.due_at ?? ""),
  );
  const latest = pad.data?.updates.find((u) => !u.undone);
  const isEmpty = !pad.isPending && items.filter((i) => i.status === "open").length === 0;
  const changed = useChangedIds(items);

  const show = (id: PadPanel) => !prefs.isHidden(id);
  const tidy = refresh.mutate;

  // The "Tidy up" shortcut.
  useEffect(() => {
    const onTidy = () => tidy();
    window.addEventListener("flow:pad-tidy", onTidy);
    return () => window.removeEventListener("flow:pad-tidy", onTidy);
  }, [tidy]);

  return (
    <div className="flex w-full flex-col gap-8">
      <header className="flex flex-col gap-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-display text-foreground">Pad</h1>
            <p className="font-mono text-micro text-ai-muted" aria-live="polite">
              {working > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-ai">
                  <span className="h-1.5 w-1.5 rounded-full bg-ai motion-safe:animate-pulse" />
                  Flow is reading your note…
                </span>
              ) : latest ? (
                `Updated ${ago(latest.createdAt)} · ${latest.summary}`
              ) : (
                "Flow keeps this organised from your notes"
              )}
              {latest && working === 0 && (
                <button
                  type="button"
                  onClick={() =>
                    void undo({ data: { id: latest.id } }).then(() =>
                      queryClient.invalidateQueries({ queryKey: ["pad"] }),
                    )
                  }
                  className="ml-2 underline decoration-dotted underline-offset-2 hover:text-foreground"
                >
                  undo
                </button>
              )}
            </p>
          </div>
          {!isEmpty && !pad.isPending && (
            <>
              <button
                type="button"
                onClick={() => refresh.mutate()}
                disabled={refresh.isPending}
                title="Re-read recent notes: merge repeats, close stale lines"
                className="pressable inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-ui text-muted-foreground hover:bg-elevated hover:text-foreground disabled:opacity-60 sm:h-8"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", refresh.isPending && "animate-spin")} />
                {refresh.isPending ? "Tidying…" : "Tidy up"}
              </button>
              <CustomizeMenu prefs={prefs} />
            </>
          )}
        </div>

        {filterTags.length > 0 && (
          <ClientFilter
            tags={filterTags.map((entry) => entry.tag)}
            value={filter}
            onChange={setFilter}
          />
        )}
      </header>

      <AskDock scopeTagId={filter} />

      {pad.isPending ? (
        <PadSkeleton />
      ) : isEmpty ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-surface p-5">
          <p className="text-body text-foreground">Your pad is empty.</p>
          <p className="text-body-sm text-muted-foreground">
            Flow can read your recent notes and set it up: questions you still need to settle,
            ideas, things worth keeping, and what it has learned about you. From then on it updates
            after every note.
          </p>
          <button
            type="button"
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending}
            className="pressable inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-4 text-ui font-medium text-primary-foreground disabled:opacity-70 sm:h-9"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refresh.isPending && "animate-spin")} />
            Build my pad
          </button>
          {refresh.isPending && (
            <p aria-live="polite" className="font-mono text-micro text-ai-muted">
              reading your notes… up to a minute
            </p>
          )}
        </div>
      ) : (
        <>
          {show("now") && (
            <NowSection
              item={now}
              notepadId={notepadId}
              lit={Boolean(now && changed.has(now.id))}
            />
          )}

          {show("todo") && (
            <TodoSection
              notepadId={notepadId}
              tasks={todo}
              taskTagIds={taskTagIds}
              clients={filterTags.map((entry) => entry.tag)}
              filtered={Boolean(filter)}
            />
          )}

          {show("noticed") && <NoticedSection notepadId={notepadId} />}

          {show("reminders") && <RemindersSection notepadId={notepadId} />}

          {show("pinned") && <PinnedSection notepadId={notepadId} />}

          {ORDER.filter((section) => show(section)).map((section) => (
            <ListSectionView
              key={section}
              section={section}
              items={visible.filter((item) => item.section === section)}
              sources={sources}
              tagsById={tagsById}
              notepadId={notepadId}
              changed={changed}
            />
          ))}

          {show("links") && <SavedLinks notepadId={notepadId} />}
        </>
      )}
    </div>
  );
}

/** Top clients as chips; everyone else is one search away, however many tags there are. */
function ClientFilter({
  tags,
  value,
  onChange,
}: {
  tags: FlowTag[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const top = tags.slice(0, 4);
  const selected = value ? tags.find((t) => t.id === value) : undefined;
  const chips = selected && !top.some((t) => t.id === selected.id) ? [...top, selected] : top;
  const rest = tags.filter((t) => t.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by client">
      <Chip active={!value} onClick={() => onChange(null)}>
        Everything
      </Chip>
      {chips.map((tag) => (
        <Chip
          key={tag.id}
          active={value === tag.id}
          onClick={() => onChange(value === tag.id ? null : tag.id)}
          color={tag.color}
        >
          {tag.name}
        </Chip>
      ))}
      {tags.length > top.length && (
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setQuery("");
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1 rounded-full px-2.5 text-ui text-muted-foreground transition-colors hover:text-foreground sm:h-7"
            >
              {tags.length - top.length} more
              <ChevronDown className="h-3 w-3" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-60 p-1.5">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a client"
              className="mb-1 h-9 w-full rounded-md border border-border bg-background px-2 text-ui text-foreground outline-none focus:border-primary/60 sm:h-8"
            />
            <div className="max-h-64 overflow-y-auto">
              {rest.length === 0 ? (
                <p className="px-2 py-2 font-mono text-micro text-ai-muted">no match</p>
              ) : (
                rest.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => {
                      onChange(tag.id);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={cn(
                      "flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-ui transition-colors hover:bg-elevated sm:h-8",
                      value === tag.id ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: tagAccent(tag.color) }}
                    />
                    <span className="truncate">{tag.name}</span>
                    {value === tag.id && <Check className="ml-auto h-3.5 w-3.5" />}
                  </button>
                ))
              )}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

/** Choose which parts of the pad show. Kept on this device. */
function CustomizeMenu({ prefs }: { prefs: ReturnType<typeof usePadPrefs> }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Customize pad"
          title="Customize pad"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground sm:h-8 sm:w-8"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-1.5">
        <p className="px-2 pb-1 pt-0.5 font-mono text-micro text-ai-muted">Show on your pad</p>
        {PAD_PANELS.map((panel) => {
          const on = !prefs.isHidden(panel.id);
          return (
            <button
              key={panel.id}
              type="button"
              role="menuitemcheckbox"
              aria-checked={on}
              onClick={() => prefs.toggleHidden(panel.id)}
              className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-ui text-foreground transition-colors hover:bg-elevated sm:h-8"
            >
              <span
                className={cn(
                  "inline-flex h-4 w-4 items-center justify-center rounded-[4px] border",
                  on
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/50",
                )}
              >
                {on && <Check className="h-3 w-3" />}
              </span>
              {panel.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={prefs.reset}
          className="mt-1 w-full rounded-md px-2 py-1.5 text-left font-mono text-micro text-ai-muted hover:text-foreground"
        >
          reset layout
        </button>
      </PopoverContent>
    </Popover>
  );
}

/** Folded by default: one quiet line with a count, opens to the full list. */
function NoticedSection({ notepadId }: { notepadId: string | null }) {
  const fetchNudges = useServerFn(listNudges);
  const nudges = useQuery({
    queryKey: ["nudges", notepadId ?? "none"],
    queryFn: () => fetchNudges({ data: { notepadId, scan: true } }),
    enabled: Boolean(notepadId),
    staleTime: 60_000,
  });
  const count = nudges.data?.nudges?.length ?? 0;
  return (
    <Section panel="noticed" title="Flow noticed" count={count}>
      <NudgeList limit={5} />
    </Section>
  );
}

function Chip({
  active,
  onClick,
  color,
  children,
}: {
  active: boolean;
  onClick: () => void;
  color?: string | null;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-9 max-w-[180px] items-center gap-1.5 rounded-full border px-3 text-ui transition-colors sm:h-7",
        active
          ? "border-primary/60 bg-primary/10 text-foreground"
          : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      {color !== undefined && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: tagAccent(color) }}
        />
      )}
      <span className="truncate">{children}</span>
    </button>
  );
}

/** A pad section: a quiet heading that folds and unfolds, then its lines. */
function Section({
  panel,
  title,
  count,
  children,
  action,
}: {
  panel: PadPanel;
  title: string;
  count?: number;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  const prefs = usePadPrefs();
  const folded = prefs.isCollapsed(panel);
  // An empty section with nothing to add is just noise; it comes back when it has lines.
  if (count === 0 && !action) return null;
  return (
    <section className="flex flex-col">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => prefs.toggleCollapsed(panel)}
          aria-expanded={!folded}
          className="-ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-left sm:min-h-8"
        >
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 text-ai-muted transition-transform duration-150",
              !folded && "rotate-90",
            )}
          />
          <h2 className="text-ui font-medium text-muted-foreground">{title}</h2>
          {typeof count === "number" && count > 0 && (
            <span className="font-mono text-micro tabular-nums text-ai-muted">{count}</span>
          )}
        </button>
        {!folded && <span className="ml-auto">{action}</span>}
      </div>
      {!folded && <div className="flex flex-col pl-5 pt-0.5">{children}</div>}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-2 font-mono text-micro text-ai-muted">{children}</p>;
}

function TagDots({ tags }: { tags: Array<FlowTag | undefined> }) {
  const shown = tags.filter((t): t is FlowTag => Boolean(t)).slice(0, 2);
  if (!shown.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5 pt-[3px]">
      {shown.map((tag) => (
        <span
          key={tag.id}
          className="inline-flex items-center gap-1 font-mono text-micro text-ai-muted"
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: tagAccent(tag.color) }}
          />
          <span className="max-w-[90px] truncate">{tag.name}</span>
        </span>
      ))}
    </span>
  );
}

function NowSection({
  item,
  notepadId,
  lit,
}: {
  item: Line | undefined;
  notepadId: string | null;
  lit: boolean;
}) {
  const queryClient = useQueryClient();
  const add = useServerFn(addPadItemFn);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  async function save() {
    const body = draft.trim();
    setEditing(false);
    if (!body || body === item?.body) return;
    try {
      await add({ data: { notepadId, section: "now", body } });
      void queryClient.invalidateQueries({ queryKey: ["pad"] });
    } catch {
      toast.error("Couldn't save that");
    }
  }

  return (
    <section
      className={cn(
        "group relative -mx-3 rounded-lg px-3 py-2.5 transition-colors",
        // A change lights up at once, then fades slowly so you see what moved.
        lit ? "bg-accent-quiet duration-0" : "duration-[1200ms] ease-out",
      )}
    >
      <div className="mb-1 flex items-center gap-2">
        <h2 className="font-mono text-micro text-ai-muted">Now</h2>
        {item?.locked && <span className="font-mono text-micro text-ai-muted">written by you</span>}
        {!editing && (
          <button
            type="button"
            onClick={() => {
              setDraft(item?.body ?? "");
              setEditing(true);
            }}
            aria-label="Edit Now"
            className="ml-auto -my-1 inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-elevated hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {editing ? (
        <textarea
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void save();
            }
            if (event.key === "Escape") setEditing(false);
          }}
          rows={3}
          aria-label="Edit Now"
          className="w-full resize-none rounded-md border border-border bg-background p-2 text-body text-foreground outline-none focus:border-primary/60"
        />
      ) : item ? (
        <p className="font-display text-title text-foreground text-pretty">
          <MaskedText text={item.body} />
        </p>
      ) : (
        <Empty>Flow will write a short read on your day after your next note.</Empty>
      )}
    </section>
  );
}

function useCompleteTask() {
  const queryClient = useQueryClient();
  const complete = useServerFn(setMessageCompletion);
  return async (task: FlowTask) => {
    queryClient.setQueriesData<{ tasks: FlowTask[] }>({ queryKey: ["tasks"] }, (current) =>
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
  };
}

function TaskLine({
  task,
  taskTagIds,
  hideTagId,
  showDue,
}: {
  task: FlowTask;
  taskTagIds: Set<string>;
  /** The client heading this line sits under; its tag would repeat it. */
  hideTagId?: string | null;
  showDue?: boolean;
}) {
  const completeTask = useCompleteTask();
  const overdue = task.due_at
    ? new Date(task.due_at).getTime() < Date.now() - 12 * 3600_000
    : false;
  return (
    <div className="flex min-h-11 items-start gap-2.5 py-1.5 sm:min-h-0">
      <button
        type="button"
        role="checkbox"
        aria-checked={false}
        aria-label={`Mark "${task.label ?? task.content}" done`}
        onClick={() => void completeTask(task)}
        className="mt-[3px] inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border border-muted-foreground/50 text-transparent transition-colors hover:border-foreground hover:text-muted-foreground/60 max-sm:h-5 max-sm:w-5"
      >
        <Check className="h-2.5 w-2.5 [stroke-width:2.4]" />
      </button>
      <span className="min-w-0 flex-1 text-body-sm leading-snug text-foreground">
        <MaskedText text={task.label ?? task.content} />
      </span>
      <TagDots tags={task.tags.filter((tag) => !taskTagIds.has(tag.id) && tag.id !== hideTagId)} />
      {showDue && task.due_at && (
        <span
          className={`shrink-0 pt-0.5 font-mono text-micro tabular-nums ${overdue ? "text-destructive" : "text-ai-muted"}`}
        >
          {formatDue(task.due_at, task.due_is_fuzzy)}
        </span>
      )}
    </div>
  );
}

/** Unchecked checkbox lines in the doc, read from its saved HTML. */
function docTodos(html: string): string[] {
  if (!html || typeof DOMParser === "undefined") return [];
  const dom = new DOMParser().parseFromString(html, "text/html");
  return [...dom.querySelectorAll('li[data-type="taskItem"]')]
    .filter((li) => li.getAttribute("data-checked") !== "true")
    .map((li) => (li.querySelector(":scope > div > p")?.textContent ?? "").trim())
    .filter(Boolean);
}

/**
 * One to-do list: the doc's checkboxes (doc mode) and tasks from notes.
 * Ticking either kind here closes it at its source.
 */
type TodoRow = { kind: "doc"; text: string } | { kind: "task"; task: FlowTask };

function TodoSection({
  notepadId,
  tasks,
  taskTagIds,
  clients,
  filtered,
}: {
  notepadId: string | null;
  tasks: FlowTask[];
  taskTagIds: Set<string>;
  clients: FlowTag[];
  filtered: boolean;
}) {
  const fetchDoc = useServerFn(getDoc);
  const doc = useQuery({
    queryKey: docKey(notepadId),
    queryFn: () => fetchDoc({ data: { notepadId } }),
    enabled: Boolean(notepadId),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [all, setAll] = useState(false);
  const docItems = useMemo(() => docTodos(doc.data?.html ?? ""), [doc.data?.html]);
  // Doc lines carry no client tags, so a client filter shows only tagged tasks.
  const fromDoc = doc.data?.mode === "doc" && !filtered ? docItems : [];
  const rows: TodoRow[] = [
    ...fromDoc.map((text) => ({ kind: "doc" as const, text })),
    ...tasks.map((task) => ({ kind: "task" as const, task })),
  ];
  const byClient = groupByClient(rows, (row) => {
    if (row.kind === "task") return row.task.tags.find((t) => !taskTagIds.has(t.id))?.id ?? null;
    // A doc line belongs to the first client it names.
    const text = row.text.toLowerCase();
    return clients.find((c) => text.includes(c.name.toLowerCase()))?.id ?? null;
  });
  // A heading for one line is noise: singles go under "Other" with their tag.
  const single = byClient.filter((g) => g.client === null || g.rows.length < 2);
  const groups = [
    ...byClient.filter((g) => !single.includes(g)),
    ...(single.length ? [{ client: null, rows: single.flatMap((g) => g.rows) }] : []),
  ];
  const names = new Map(clients.map((c) => [c.id, c.name]));
  for (const t of tasks) for (const tag of t.tags) names.set(tag.id, tag.name);
  let budget = all ? Infinity : 8;
  const shownGroups = groups
    .map((g) => {
      const take = g.rows.slice(0, Math.max(0, budget));
      budget -= take.length;
      return { ...g, rows: take };
    })
    .filter((g) => g.rows.length);
  const hidden = rows.length - shownGroups.reduce((n, g) => n + g.rows.length, 0);
  const headed = groups.length > 1;
  return (
    <Section panel="todo" title="To do" count={rows.length}>
      {shownGroups.map((group) => (
        <div key={group.client ?? "other"} className="flex flex-col">
          {headed && (
            <h3 className="pt-2 pb-0.5 font-mono text-micro text-ai-muted">
              {group.client ? (names.get(group.client) ?? "Other") : "Other"}
            </h3>
          )}
          {group.rows.map((row, i) =>
            row.kind === "task" ? (
              <TaskLine
                key={row.task.id}
                task={row.task}
                taskTagIds={taskTagIds}
                hideTagId={headed ? group.client : null}
                showDue
              />
            ) : (
              <DocTodoLine key={`${i}-${row.text}`} text={row.text} />
            ),
          )}
        </div>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="self-start py-1.5 font-mono text-micro text-ai-muted hover:text-foreground"
        >
          show {hidden} more
        </button>
      )}
    </Section>
  );
}

function DocTodoLine({ text }: { text: string }) {
  return (
    <div className="flex min-h-11 items-start gap-2.5 py-1.5 sm:min-h-0">
      <button
        type="button"
        role="checkbox"
        aria-checked={false}
        aria-label={`Mark "${text}" done`}
        onClick={() => window.dispatchEvent(new CustomEvent(DOC_TODO_EVENT, { detail: { text } }))}
        className="mt-[3px] inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border border-muted-foreground/50 text-transparent transition-colors hover:border-foreground hover:text-muted-foreground/60 max-sm:h-5 max-sm:w-5"
      >
        <Check className="h-2.5 w-2.5 [stroke-width:2.4]" />
      </button>
      <span className="min-w-0 flex-1 text-body-sm leading-snug text-foreground">
        <MaskedText text={text} />
      </span>
    </div>
  );
}

function ListSectionView({
  section,
  items,
  sources,
  tagsById,
  notepadId,
  changed,
}: {
  section: ListSection;
  items: Line[];
  sources: Sources;
  tagsById: Map<string, FlowTag>;
  notepadId: string | null;
  changed: Set<string>;
}) {
  const meta = LIST_TITLES[section];
  const open = items.filter((item) => item.status === "open");
  const done = items.filter((item) => item.status === "done");
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  // Empty sections stay out of the way; "Customize" still lists them.
  if (!open.length && !done.length && !adding) return null;

  return (
    <Section
      panel={section}
      title={meta.title}
      count={open.length}
      action={
        <button
          type="button"
          onClick={() => setAdding(true)}
          aria-label={`Add to ${meta.title}`}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      }
    >
      {open.length === 0 && !adding && <Empty>{meta.empty}</Empty>}
      {open.map((item) => (
        <PadLine
          key={item.id}
          lit={changed.has(item.id)}
          item={item}
          sources={sources}
          tagsById={tagsById}
          doneLabel={meta.doneLabel}
        />
      ))}
      {adding && (
        <AddLine section={section} notepadId={notepadId} onClose={() => setAdding(false)} />
      )}
      {done.length > 0 && (
        <button
          type="button"
          onClick={() => setShowDone((v) => !v)}
          className="self-start py-1.5 font-mono text-micro text-ai-muted hover:text-foreground"
        >
          {showDone ? "hide" : "show"} {done.length} closed recently
        </button>
      )}
      {showDone &&
        done.map((item) => (
          <PadLine
            key={item.id}
            item={item}
            sources={sources}
            tagsById={tagsById}
            doneLabel={meta.doneLabel}
          />
        ))}
    </Section>
  );
}

function PadLine({
  item,
  sources,
  tagsById,
  doneLabel,
  lit = false,
}: {
  lit?: boolean;
  item: Line;
  sources: Sources;
  tagsById: Map<string, FlowTag>;
  doneLabel: string;
}) {
  const queryClient = useQueryClient();
  const edit = useServerFn(editPadItemFn);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.body);
  const [showSources, setShowSources] = useState(false);
  const closed = item.status !== "open";
  const notes = item.sourceIds.map((id) => ({ id, ...sources[id] })).filter((n) => n.content);

  async function change(
    patch: { body?: string; status?: "open" | "done" | "dismissed" },
    message?: string,
  ) {
    try {
      await edit({ data: { id: item.id, ...patch } });
      void queryClient.invalidateQueries({ queryKey: ["pad"] });
      if (message && patch.status) {
        toast(message, {
          action: {
            label: "Undo",
            onClick: () => {
              void edit({ data: { id: item.id, status: "open" } }).then(() =>
                queryClient.invalidateQueries({ queryKey: ["pad"] }),
              );
            },
          },
        });
      }
    } catch {
      toast.error("Couldn't update that line");
    }
  }

  function save() {
    setEditing(false);
    const body = draft.trim();
    if (body && body !== item.body) void change({ body });
  }

  return (
    <div
      className={cn(
        "group relative -mx-2 flex flex-col rounded-md px-2 py-1.5 transition-colors",
        lit ? "bg-accent-quiet duration-0" : "duration-[1200ms] ease-out",
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className={cn(
            "mt-[8px] h-1 w-1 shrink-0 rounded-full",
            closed ? "bg-muted-foreground/40" : "bg-muted-foreground",
          )}
        />
        {editing ? (
          <textarea
            autoFocus
            value={draft}
            rows={Math.min(5, Math.ceil(draft.length / 70) + 1)}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                save();
              }
              if (event.key === "Escape") {
                setDraft(item.body);
                setEditing(false);
              }
            }}
            className="min-w-0 flex-1 resize-none rounded-md border border-border bg-background p-1.5 text-body-sm leading-snug text-foreground outline-none focus:border-primary/60"
          />
        ) : (
          <span
            className={cn(
              "min-w-0 flex-1 text-body-sm leading-snug",
              closed
                ? "text-muted-foreground line-through decoration-muted-foreground/40"
                : "text-foreground",
            )}
          >
            <MaskedText text={item.body} />
            {notes.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSources((v) => !v)}
                className="ml-2 font-mono text-micro text-ai-muted hover:text-foreground"
              >
                {notes.length === 1 ? "1 note" : `${notes.length} notes`}
              </button>
            )}
            {item.locked && <span className="ml-2 font-mono text-micro text-ai-muted">yours</span>}
          </span>
        )}
        <TagDots tags={item.tagIds.map((id) => tagsById.get(id))} />
        {/* Controls float over the row's end so hovering never shifts the text. */}
        {!editing && (
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
            {closed ? (
              <IconButton label="Reopen" onClick={() => void change({ status: "open" })}>
                <RotateCcw className="h-3.5 w-3.5" />
              </IconButton>
            ) : (
              <>
                <IconButton
                  label={doneLabel}
                  onClick={() => void change({ status: "done" }, doneLabel)}
                >
                  <Check className="h-3.5 w-3.5" />
                </IconButton>
                <IconButton
                  label="Edit"
                  onClick={() => {
                    setDraft(item.body);
                    setEditing(true);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </IconButton>
                <IconButton
                  label="Remove"
                  onClick={() => void change({ status: "dismissed" }, "Removed")}
                >
                  <X className="h-3.5 w-3.5" />
                </IconButton>
              </>
            )}
          </div>
        )}
      </div>
      {showSources && (
        <div className="ml-3.5 mt-1.5 flex flex-col gap-1 border-l border-border pl-3">
          {notes.map((note) => (
            <p key={note.id} className="text-ui leading-snug text-muted-foreground">
              <span className="mr-2 font-mono text-micro text-ai-muted">
                {new Date(note.createdAt!).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}
              </span>
              <MaskedText text={note.content!} />
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground max-sm:h-9 max-sm:w-9"
    >
      {children}
    </button>
  );
}

function AddLine({
  section,
  notepadId,
  onClose,
}: {
  section: ListSection;
  notepadId: string | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const add = useServerFn(addPadItemFn);
  const [text, setText] = useState("");
  const saving = useRef(false);

  async function save() {
    const body = text.trim();
    if (!body || saving.current) return onClose();
    saving.current = true;
    try {
      await add({ data: { notepadId, section, body } });
      void queryClient.invalidateQueries({ queryKey: ["pad"] });
    } catch {
      toast.error("Couldn't add that");
    }
    onClose();
  }

  return (
    <input
      autoFocus
      value={text}
      placeholder="Write a line, Enter to add"
      onChange={(event) => setText(event.target.value)}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.key === "Enter") void save();
        if (event.key === "Escape") onClose();
      }}
      className="my-1 h-10 rounded-md border border-border bg-background px-2 text-body-sm text-foreground outline-none focus:border-primary/60 sm:h-8"
    />
  );
}

function SavedLinks({ notepadId }: { notepadId: string | null }) {
  const fetchLinks = useServerFn(getUnreadLinks);
  const links = useQuery({
    queryKey: ["today", "links", notepadId ?? "none"],
    queryFn: () => fetchLinks({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });
  const list = links.data?.links ?? [];
  if (!list.length) return null;
  return (
    <Section panel="links" title="Saved links" count={list.length}>
      <div className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-2">
        {list.slice(0, 6).map((link) => (
          <LinkCard key={link.id} url={link.url} messageId={link.id} compact bare />
        ))}
      </div>
    </Section>
  );
}

/** Looks like a search box; opens Ask Flow, scoped to the client being viewed. */
function shortWhen(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  const tomorrow = new Date(today.getTime() + 86_400_000).toDateString() === date.toDateString();
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (sameDay) return time;
  if (tomorrow) return `tmrw ${time}`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Upcoming and overdue reminders; the full list lives in Stream → Tasks → Reminders. */
function RemindersSection({ notepadId }: { notepadId: string | null }) {
  const fetchReminders = useServerFn(getReminders);
  const reminders = useQuery({
    queryKey: ["reminders-all", notepadId ?? "none"],
    queryFn: () => fetchReminders({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });
  const list = ((reminders.data?.messages ?? []) as FlowMessage[]).filter(
    (m) => m.remind_at && !m.is_completed,
  );
  if (!list.length) return null;
  return (
    <Section
      panel="reminders"
      title="Reminders"
      count={list.length}
      action={<OpenLink view="reminders" />}
    >
      {list.slice(0, 5).map((message) => {
        const late = new Date(message.remind_at!).getTime() < Date.now();
        return (
          <div key={message.id} className="flex min-h-11 items-start gap-2.5 py-1.5 sm:min-h-0">
            <span
              className={`w-16 shrink-0 pt-0.5 font-mono text-micro tabular-nums ${late ? "text-destructive" : "text-ai-muted"}`}
            >
              {shortWhen(message.remind_at!)}
            </span>
            <span className="min-w-0 flex-1 text-body-sm leading-snug text-foreground">
              <MaskedText text={message.content} />
            </span>
          </div>
        );
      })}
    </Section>
  );
}

/** Notes you pinned to keep in view; the rest of Saved lives in Stream → Saved. */
function PinnedSection({ notepadId }: { notepadId: string | null }) {
  const fetchPinned = useServerFn(getPinnedMessages);
  const pinned = useQuery({
    queryKey: ["pinned", notepadId ?? "none"],
    queryFn: () => fetchPinned({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });
  const list = (pinned.data?.messages ?? []) as FlowMessage[];
  if (!list.length) return null;
  return (
    <Section panel="pinned" title="Pinned" count={list.length} action={<OpenLink view="pinned" />}>
      {list.slice(0, 5).map((message) => (
        <div key={message.id} className="flex items-start gap-2.5 py-1.5">
          <span
            aria-hidden
            className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-muted-foreground"
          />
          <span className="line-clamp-2 min-w-0 flex-1 text-body-sm leading-snug text-foreground">
            <MaskedText text={message.content} />
          </span>
        </div>
      ))}
    </Section>
  );
}

function OpenLink({ view }: { view: "reminders" | "pinned" }) {
  return (
    <Link
      to="/stream"
      search={{ view }}
      className="font-mono text-micro text-ai-muted hover:text-foreground"
    >
      see all
    </Link>
  );
}

/** The pad's shape while it loads: a Now block, then two short lists. */
function PadSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      <LoadingRows rows={2} />
      <LoadingRows rows={3} marker />
      <LoadingRows rows={4} marker />
    </div>
  );
}
