import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { clearCache } from "@/lib/query-cache";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bookmark,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Inbox,
  LogOut,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Pin,
  PinOff,
  Search,
  Settings,
  Sun,
  ArrowDownUp,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useEffect, useMemo, useState } from "react";

import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import {
  clearCompleted,
  getReminders,
  getTasks,
  getViewCounts,
  reorderTags,
  saveTag,
  saveTagGroup,
} from "@/lib/flow.functions";
import { FlowLogo } from "@/components/flow/flow-logo";
import type { FlowTagDetail, FlowTagGroup } from "@/lib/flow.server";
import { tagsKey, tagGroupsKey, useTagGroups, useTags } from "@/lib/use-tags";
import { tagAccent } from "@/lib/tag-colors";
import { tagIdsFrom, tagsParam, toggleTagId } from "@/lib/tag-filter";
import {
  TAG_SORTS,
  buildTagSections,
  moveTagWithin,
  sortTags,
  type TagSection,
} from "@/lib/tag-organization";
import { useAppearance } from "@/lib/use-appearance";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { useSettingsDialog } from "@/lib/use-settings-dialog";
import type { StreamView } from "./stream-top-bar";
import { NotepadSwitcher } from "./notepad-switcher";
import { SuggestionsBell } from "./suggestions-bell";

import { cn } from "@/lib/utils";

const itemClass =
  "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";

const sectionLabelClass =
  "px-2.5 pb-1 pt-4 text-[10px] font-medium uppercase tracking-[0.09em] text-muted-foreground/50";

/**
 * Three places, not seven. Stream is everything; Tasks holds to-dos and
 * reminders; Saved holds pinned notes and references. Each page switches
 * between its two kinds at the top.
 */
const PLACES: Array<{
  value: StreamView;
  label: string;
  icon: typeof Inbox;
  covers: StreamView[];
}> = [
  { value: "all", label: "Stream", icon: MessageSquare, covers: ["all", "today"] },
  { value: "tasks", label: "Tasks", icon: CheckSquare, covers: ["tasks", "reminders"] },
  { value: "pinned", label: "Saved", icon: Bookmark, covers: ["pinned", "reference"] },
];

/** Navigation, not a dashboard: All, pinned tags, the user's groups, then ungrouped. */
export function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as {
    tags?: string;
    mode?: "or" | "and";
    view?: StreamView;
    q?: string;
  };
  const notepadId = useActiveNotepadId();
  const tags = useTags();
  const groups = useTagGroups();
  const { appearance, update, mode: themeMode } = useAppearance();
  const { openSettings } = useSettingsDialog();
  const sort = appearance.tagSort;

  const clearDone = useServerFn(clearCompleted);
  const persistTag = useServerFn(saveTag);
  const persistGroup = useServerFn(saveTagGroup);
  const persistOrder = useServerFn(reorderTags);
  const fetchCounts = useServerFn(getViewCounts);
  const fetchTasks = useServerFn(getTasks);
  const fetchReminders = useServerFn(getReminders);

  const [sortOpen, setSortOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [dragTagId, setDragTagId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // Views and search live here now, so the stream keeps a clean header.
  const activeView: StreamView = search.view ?? "all";
  const urlQuery = search.q ?? "";
  const [queryInput, setQueryInput] = useState(urlQuery);
  useEffect(() => {
    setQueryInput(urlQuery);
  }, [urlQuery]);
  useEffect(() => {
    const next = queryInput.trim();
    if (next === urlQuery) return;
    const timer = window.setTimeout(() => {
      void navigate({
        to: "/stream",
        search: (prev: Record<string, unknown>) => ({ ...prev, q: next || undefined }),
        replace: true,
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [queryInput, urlQuery, navigate]);

  /** Local midnight, matching the stream's own "Today" boundary. */
  const todaySince = useMemo(() => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    return date.toISOString();
  }, []);

  const { data: countsData } = useQuery({
    queryKey: ["view-counts", notepadId ?? "none", todaySince] as const,
    queryFn: () => fetchCounts({ data: { notepadId, since: todaySince } }),
    enabled: Boolean(notepadId),
  });
  const { data: tasksData } = useQuery({
    queryKey: ["tasks", notepadId ?? "none"] as const,
    queryFn: () => fetchTasks({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });

  const { data: remindersData } = useQuery({
    queryKey: ["reminders-all", notepadId ?? "none"] as const,
    queryFn: () => fetchReminders({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });

  const viewCounts: Record<StreamView, number> = {
    all: countsData?.all ?? 0,
    today: countsData?.today ?? 0,
    tasks: (tasksData?.tasks ?? []).filter((task) => !task.is_completed).length,
    reminders: (remindersData?.messages ?? []).length,
    pinned: countsData?.pinned ?? 0,
    reference: countsData?.reference ?? 0,
  };

  // Re-evaluated on each render; the reminders query refetches every minute.
  const dueReminderCount = (remindersData?.messages ?? []).filter(
    (message) => message.remind_at && new Date(message.remind_at).getTime() <= Date.now(),
  ).length;

  function goView(value: StreamView) {
    onNavigate?.();
    void navigate({
      to: "/stream",
      search: {
        ...(value === "all" ? {} : { view: value }),
        ...(urlQuery ? { q: urlQuery } : {}),
      },
    });
  }

  async function handleClearDone() {
    try {
      const { deleted } = await clearDone({ data: { notepadId } });
      void queryClient.invalidateQueries({ queryKey: ["stream"] });
      void queryClient.invalidateQueries({ queryKey: tagsKey(notepadId) });
      toast.success(
        deleted > 0
          ? `Cleared ${deleted} done ${deleted === 1 ? "note" : "notes"}`
          : "Nothing marked done",
      );
    } catch {
      toast.error("Could not clear done notes");
    }
  }

  const selected = tagIdsFrom(search.tags);
  const mode = search.mode === "and" ? "and" : "or";
  const list = tags.data ?? [];
  // A tag with nothing in it is noise: it only appears once a note uses it.
  const visible = list.filter((tag) => tag.message_count > 0);
  // Tasks live in their own top tab, so their group is not repeated here.
  const taskGroupIds = new Set(
    (groups.data ?? [])
      .filter((group) => group.name.trim().toLowerCase() === "tasks")
      .map((g) => g.id),
  );
  const sections = buildTagSections(
    visible.filter((tag) => !tag.group_id || !taskGroupIds.has(tag.group_id)),
    (groups.data ?? []).filter((group) => !taskGroupIds.has(group.id)),
    sort,
  );

  async function signOut() {
    await supabase.auth.signOut();
    await clearCache(queryClient);
    navigate({ to: "/auth" });
  }

  function applyTag(id: string) {
    const next = toggleTagId(selected, id);
    onNavigate?.();
    void navigate({
      to: "/stream",
      search: { tags: tagsParam(next), mode: next.length > 1 ? mode : undefined },
    });
  }

  /** A group filters to any of its child tags — the group itself never tags a note. */
  function applyGroup(section: TagSection) {
    const ids = section.tags.map((tag) => tag.id);
    if (!ids.length) return;
    const same = ids.length === selected.length && ids.every((id) => selected.includes(id));
    onNavigate?.();
    void navigate({
      to: "/stream",
      search: same ? {} : { tags: tagsParam(ids), mode: undefined },
    });
  }

  async function togglePin(tag: FlowTagDetail) {
    queryClient.setQueryData<FlowTagDetail[]>(tagsKey(notepadId), (current) =>
      (current ?? []).map((row) =>
        row.id === tag.id ? { ...row, is_pinned: !row.is_pinned } : row,
      ),
    );
    try {
      queryClient.setQueryData(
        tagsKey(notepadId),
        await persistTag({ data: { id: tag.id, isPinned: !tag.is_pinned, notepadId } }),
      );
    } catch {
      toast.error("Could not update that tag");
      void queryClient.invalidateQueries({ queryKey: tagsKey(notepadId) });
    }
  }

  async function toggleCollapsed(section: TagSection) {
    if (!section.group) return;
    const group = section.group;
    const next = !group.is_collapsed;
    // Collapse instantly; the server catches up behind the UI.
    queryClient.setQueryData<FlowTagGroup[]>(tagGroupsKey(notepadId), (current) =>
      (current ?? []).map((row) => (row.id === group.id ? { ...row, is_collapsed: next } : row)),
    );
    try {
      await persistGroup({ data: { id: group.id, isCollapsed: next, notepadId } });
    } catch {
      toast.error("Could not update that group");
      void queryClient.invalidateQueries({ queryKey: tagGroupsKey(notepadId) });
    }
  }

  /** Manual sorting: a drag sets both the order and the group it landed in. */
  async function handleDrop(section: TagSection, beforeId: string | null) {
    const id = dragTagId;
    setDragTagId(null);
    setDropTarget(null);
    if (!id) return;

    const targetGroupId = section.kind === "group" ? (section.group?.id ?? null) : null;
    const dragged = list.find((tag) => tag.id === id);
    if (!dragged) return;

    const membersOfTarget = sortTags(
      list.filter((tag) => (tag.group_id ?? null) === targetGroupId && tag.id !== id),
      sort,
    );
    const ordered = moveTagWithin([...membersOfTarget, dragged], id, beforeId);
    const items = ordered.map((tagId, index) => ({
      id: tagId,
      sortOrder: index,
      ...(tagId === id ? { groupId: targetGroupId } : {}),
    }));

    // Dragging is a manual statement of order, so say so out loud when it switches.
    if (sort !== "manual") {
      update({ tagSort: "manual" });
      toast("Switched to manual sort order");
    }
    try {
      queryClient.setQueryData(
        tagsKey(notepadId),
        await persistOrder({ data: { items, notepadId } }),
      );
    } catch {
      toast.error("Could not move that tag");
      void queryClient.invalidateQueries({ queryKey: tagsKey(notepadId) });
    }
  }

  function tagRow(tag: FlowTagDetail, section: TagSection) {
    const isActive = selected.includes(tag.id);
    return (
      <div
        key={`${section.kind}-${section.group?.id ?? "none"}-${tag.id}`}
        draggable
        onDragStart={() => setDragTagId(tag.id)}
        onDragEnd={() => {
          setDragTagId(null);
          setDropTarget(null);
        }}
        onDragOver={(event) => {
          if (!dragTagId) return;
          event.preventDefault();
          setDropTarget(tag.id);
        }}
        onDrop={(event) => {
          event.preventDefault();
          void handleDrop(section, tag.id);
        }}
        className={cn(
          "group/tag relative",
          dropTarget === tag.id &&
            dragTagId &&
            "before:absolute before:-top-px before:left-2 before:right-2 before:h-px before:bg-primary",
        )}
      >
        <button
          type="button"
          onClick={() => applyTag(tag.id)}
          aria-pressed={isActive}
          className={cn(
            itemClass,
            "w-full text-left",
            isActive && "bg-accent-quiet text-primary",
            !tag.is_enabled && "opacity-55",
          )}
        >
          <span
            aria-hidden
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: tagAccent(tag.color) }}
          />
          <span className="min-w-0 flex-1 truncate">{tag.name}</span>
          <span className="shrink-0 font-mono text-micro tabular-nums text-ai-muted group-hover/tag:hidden">
            {tag.message_count}
          </span>
        </button>
        <button
          type="button"
          onClick={() => void togglePin(tag)}
          aria-label={tag.is_pinned ? `Unpin ${tag.name}` : `Pin ${tag.name}`}
          className="absolute right-1.5 top-1/2 hidden -translate-y-1/2 rounded p-1 text-muted-foreground/60 hover:text-foreground group-hover/tag:block"
        >
          {tag.is_pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div
        data-sidebar-head
        className="relative z-50 flex items-center justify-between gap-2 px-4 pb-5 pt-5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Link to="/" onClick={onNavigate} aria-label="Today">
            <FlowLogo className="h-5 shrink-0" />
          </Link>
          <NotepadSwitcher onNavigate={onNavigate} />
        </div>
        <div className="relative z-0 flex items-center gap-1">
          <Popover open={sortOpen} onOpenChange={setSortOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Sort sidebar"
                aria-expanded={sortOpen}
                className="rounded p-1.5 text-muted-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                <ArrowDownUp className="h-3.5 w-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" side="bottom" className="w-44 p-1">
              {TAG_SORTS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    update({ tagSort: option.value });
                    setSortOpen(false);
                  }}
                  aria-pressed={sort === option.value}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    sort === option.value && "text-foreground",
                  )}
                >
                  <Check
                    className={cn("h-3 w-3 shrink-0", sort !== option.value && "opacity-0")}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                </button>
              ))}
            </PopoverContent>
          </Popover>
          <SuggestionsBell />
        </div>
      </div>

      {/* Search sits directly under the header, above the views. */}
      <div className="px-3 pb-1">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/50" />
          <input
            type="search"
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            placeholder="Search notes"
            aria-label="Search notes"
            className="w-full rounded-md border border-sidebar-border bg-background/40 py-1.5 pl-8 pr-2 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-muted-foreground/45 focus:border-primary/40"
          />
        </div>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
        <div className="space-y-0.5 pt-3">
          {PLACES.map((item) => {
            const isActive = item.covers.includes(activeView) && selected.length === 0;
            const count =
              item.value === "all"
                ? viewCounts.all
                : item.value === "tasks"
                  ? viewCounts.tasks
                  : viewCounts.pinned + viewCounts.reference;
            const hasDueReminders = item.value === "tasks" && dueReminderCount > 0;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => goView(item.value)}
                aria-pressed={isActive}
                className={cn(
                  itemClass,
                  "w-full text-left",
                  isActive && "bg-accent-quiet text-primary",
                )}
              >
                <item.icon className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {hasDueReminders && (
                  <span
                    aria-label={`${dueReminderCount} due`}
                    title={`${dueReminderCount} ${dueReminderCount === 1 ? "reminder" : "reminders"} due`}
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-destructive/80"
                  />
                )}
                <span className="shrink-0 font-mono text-micro tabular-nums text-ai-muted">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <p className={sectionLabelClass}>Tags</p>

        {sections.map((section) => {
          const collapsed = section.group?.is_collapsed ?? false;
          return (
            <div
              key={section.kind + (section.group?.id ?? "")}
              className="pt-2"
              onDragOver={(event) => {
                if (dragTagId) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                void handleDrop(section, null);
              }}
            >
              <div className="flex items-center gap-1 px-2.5">
                {section.kind === "group" ? (
                  <button
                    type="button"
                    onClick={() => void toggleCollapsed(section)}
                    aria-label={collapsed ? `Expand ${section.label}` : `Collapse ${section.label}`}
                    className="text-muted-foreground/50 transition-colors hover:text-foreground"
                  >
                    {collapsed ? (
                      <ChevronRight className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => section.kind === "group" && applyGroup(section)}
                  disabled={section.kind !== "group"}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2 py-1 text-[11px] font-medium text-muted-foreground/60",
                    section.kind === "group" && "transition-colors hover:text-foreground",
                  )}
                >
                  {section.group?.color ? (
                    <span
                      aria-hidden
                      className="h-1.5 w-1.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: tagAccent(section.group.color) }}
                    />
                  ) : null}
                  <span className="min-w-0 flex-1 truncate text-left">{section.label}</span>
                  {section.kind === "group" && (
                    <span className="shrink-0 font-mono tabular-nums">{section.count}</span>
                  )}
                </button>
              </div>

              {!collapsed && (
                <div
                  className={cn(
                    "mt-1 min-h-[0.5rem] space-y-0.5",
                    section.kind === "group" &&
                      "ml-[0.85rem] border-l border-sidebar-border/70 pl-1.5",
                  )}
                >
                  {section.tags.map((tag) => tagRow(tag, section))}
                  {section.tags.length === 0 && (
                    <p className="px-2.5 text-[12px] leading-relaxed text-muted-foreground/45">
                      Drag tags here.
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {visible.length === 0 && (
          <p className="mt-5 px-2.5 text-[12px] leading-relaxed text-muted-foreground/45">
            Tags will appear here as your stream grows.
          </p>
        )}
      </nav>

      <div className="flex items-center gap-1 border-t border-sidebar-border px-2 py-2">
        <button
          type="button"
          onClick={() => {
            onNavigate?.();
            openSettings();
          }}
          className={cn(itemClass, "min-w-0 flex-1 text-left")}
        >
          <Settings className="h-3.5 w-3.5" />
          Settings
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="More options"
              className={cn(itemClass, "w-8 justify-center px-0")}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="w-48 text-[12.5px]">
            <DropdownMenuItem
              onSelect={() => update({ theme: themeMode === "dark" ? "light" : "dark" })}
            >
              {themeMode === "dark" ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
              {themeMode === "dark" ? "Light mode" : "Dark mode"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setConfirmClear(true)}>
              <CheckCheck className="h-3.5 w-3.5" />
              Clear done notes…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void signOut()}>
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear done notes?</AlertDialogTitle>
            <AlertDialogDescription>
              Every note marked done in this notepad is deleted. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleClearDone()}>
              Clear done notes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
