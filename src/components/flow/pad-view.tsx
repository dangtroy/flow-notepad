import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Pencil, Plus, RefreshCw, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";

import { LinkCard } from "@/components/flow/link-card";
import { MaskedText } from "@/components/flow/masked-text";
import { NudgeList } from "@/components/flow/nudge-list";
import { getTasks, setMessageCompletion } from "@/lib/flow.functions";
import type { FlowTag } from "@/lib/flow.server";
import { formatDue } from "@/lib/outline";
import { usePadWorking } from "@/lib/pad-activity";
import type { ListSection, PadItem } from "@/lib/pad-rules";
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
  reference: { title: "Reference", empty: "nothing saved for later", doneLabel: "No longer true" },
  about: {
    title: "About you",
    empty: "Flow hasn't learned anything about you yet",
    doneLabel: "No longer true",
  },
};
const ORDER: ListSection[] = ["questions", "ideas", "reference", "about"];
const WEEK = 7 * 86_400_000;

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
      .sort((a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name))
      .slice(0, 14);
  }, [items, openTasks, tagsById, taskTagIds]);

  const matches = (tagIds: string[]) => !filter || tagIds.includes(filter);
  const visible = items.filter((item) => matches(item.tagIds));
  const now = items.find((item) => item.section === "now" && item.status === "open");
  const tasksShown = openTasks.filter((task) => matches(task.tags.map((t) => t.id)));
  const weekCutoff = Date.now() + WEEK;
  const thisWeek = tasksShown
    .filter((task) => task.due_at && new Date(task.due_at).getTime() <= weekCutoff)
    .sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? ""));
  const loops = tasksShown.filter(
    (task) => !task.due_at || new Date(task.due_at).getTime() > weekCutoff,
  );
  const latest = pad.data?.updates.find((u) => !u.undone);
  const isEmpty = !pad.isPending && items.filter((i) => i.status === "open").length === 0;
  const changed = useChangedIds(items);

  return (
    <div className="flex w-full flex-col gap-7">
      <header className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-[26px] font-semibold tracking-tight text-foreground">Pad</h1>
            <p className="font-mono text-micro text-ai-muted" aria-live="polite">
              {working > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-ai">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                  Flow is reading your note…
                </span>
              ) : latest ? (
                `Flow updated ${ago(latest.createdAt)} · ${latest.summary}`
              ) : (
                "Flow keeps this organised from your stream"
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
            <button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-[12.5px] text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground disabled:opacity-60 sm:h-8"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refresh.isPending && "animate-spin")} />
              {refresh.isPending ? "Reading your notes…" : "Tidy up"}
            </button>
          )}
        </div>

        {filterTags.length > 0 && (
          <div
            className="-mx-1 flex flex-wrap gap-1.5 px-1"
            role="group"
            aria-label="Filter by client"
          >
            <Chip active={!filter} onClick={() => setFilter(null)}>
              Everything
            </Chip>
            {filterTags.map(({ tag }) => (
              <Chip
                key={tag.id}
                active={filter === tag.id}
                onClick={() => setFilter(filter === tag.id ? null : tag.id)}
                color={tag.color}
              >
                {tag.name}
              </Chip>
            ))}
          </div>
        )}
      </header>

      {pad.isPending ? (
        <p className="font-mono text-micro text-ai-muted">loading…</p>
      ) : isEmpty ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-surface p-5">
          <p className="text-[15px] text-foreground">Your pad is empty.</p>
          <p className="text-[13.5px] text-muted-foreground">
            Flow can read your recent notes and set it up: questions you still need to settle,
            ideas, things worth keeping, and what it has learned about you. From then on it updates
            after every note.
          </p>
          <button
            type="button"
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-foreground disabled:opacity-70 sm:h-9"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refresh.isPending && "animate-spin")} />
            {refresh.isPending ? "Reading your notes… (up to a minute)" : "Build my pad"}
          </button>
        </div>
      ) : (
        <>
          <NowSection item={now} notepadId={notepadId} lit={Boolean(now && changed.has(now.id))} />

          <Section title="Flow noticed">
            <NudgeList limit={5} />
          </Section>

          <Section title="This week" count={thisWeek.length}>
            {thisWeek.length === 0 ? (
              <Empty>nothing due in the next 7 days</Empty>
            ) : (
              thisWeek.map((task) => (
                <TaskLine key={task.id} task={task} taskTagIds={taskTagIds} showDue />
              ))
            )}
          </Section>

          <LoopsSection tasks={loops} taskTagIds={taskTagIds} />

          {ORDER.map((section) => (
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

          <SavedLinks notepadId={notepadId} />
        </>
      )}
    </div>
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
        "inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors sm:h-7",
        active
          ? "border-primary/60 bg-primary/10 text-foreground"
          : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      {color !== undefined && (
        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: tagAccent(color) }} />
      )}
      {children}
    </button>
  );
}

function Section({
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
    <section className="flex flex-col">
      <div className="mb-1.5 flex items-center gap-2 border-b border-border/70 pb-1.5">
        <h2 className="text-[14px] font-medium text-foreground">{title}</h2>
        {typeof count === "number" && (
          <span className="font-mono text-micro tabular-nums text-ai-muted">{count}</span>
        )}
        <span className="ml-auto">{action}</span>
      </div>
      <div className="flex flex-col">{children}</div>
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
        "group relative rounded-xl border bg-surface p-4 transition-colors duration-1000",
        lit ? "border-primary/60 bg-primary/10" : "border-border",
      )}
    >
      <div className="mb-1.5 flex items-center gap-2">
        <h2 className="text-[13px] font-medium text-foreground">Now</h2>
        {item?.locked && <span className="font-mono text-micro text-ai-muted">written by you</span>}
        {!editing && (
          <button
            type="button"
            onClick={() => {
              setDraft(item?.body ?? "");
              setEditing(true);
            }}
            aria-label="Edit Now"
            className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-elevated hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100"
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
          className="w-full resize-none rounded-md border border-border bg-background p-2 text-[14px] leading-relaxed text-foreground outline-none focus:border-primary/60"
        />
      ) : item ? (
        <p
          className={cn(
            "text-[14px] leading-relaxed",
            item.locked ? "text-foreground" : "font-mono text-[13px] text-ai",
          )}
        >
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
  showDue,
}: {
  task: FlowTask;
  taskTagIds: Set<string>;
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
      <span className="min-w-0 flex-1 text-[13.5px] leading-snug text-foreground">
        <MaskedText text={task.label ?? task.content} />
      </span>
      <TagDots tags={task.tags.filter((tag) => !taskTagIds.has(tag.id))} />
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

function LoopsSection({ tasks, taskTagIds }: { tasks: FlowTask[]; taskTagIds: Set<string> }) {
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, 8);
  return (
    <Section title="Open loops" count={tasks.length}>
      {tasks.length === 0 ? (
        <Empty>no other open tasks</Empty>
      ) : (
        <>
          {shown.map((task) => (
            <TaskLine key={task.id} task={task} taskTagIds={taskTagIds} showDue />
          ))}
          {tasks.length > shown.length && (
            <button
              type="button"
              onClick={() => setAll(true)}
              className="self-start py-1.5 font-mono text-micro text-ai-muted hover:text-foreground"
            >
              show {tasks.length - shown.length} more
            </button>
          )}
        </>
      )}
    </Section>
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

  return (
    <Section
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
        "group relative -mx-2 flex flex-col rounded-md px-2 py-1.5 transition-colors duration-1000",
        lit && "bg-primary/10",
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
            className="min-w-0 flex-1 resize-none rounded-md border border-border bg-background p-1.5 text-[13.5px] leading-snug text-foreground outline-none focus:border-primary/60"
          />
        ) : (
          <span
            className={cn(
              "min-w-0 flex-1 text-[13.5px] leading-snug",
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
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100">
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
            <p key={note.id} className="text-[12.5px] leading-snug text-muted-foreground">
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
      className="my-1 h-10 rounded-md border border-border bg-background px-2 text-[13.5px] text-foreground outline-none focus:border-primary/60 sm:h-8"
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
    <Section title="Saved links" count={list.length}>
      <div className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-2">
        {list.slice(0, 6).map((link) => (
          <LinkCard key={link.id} url={link.url} messageId={link.id} compact bare />
        ))}
      </div>
    </Section>
  );
}
