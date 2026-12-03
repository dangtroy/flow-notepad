import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import type { Editor } from "@tiptap/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { FlowEditorSurface, useFlowEditor } from "@/components/flow/rich-editor";
import { getDoc, saveDoc, syncPadFromDoc } from "@/lib/doc.functions";
import { setMessageCompletion } from "@/lib/flow.functions";
import { padWorkEnd, padWorkStart } from "@/lib/pad-activity";
import { useActiveNotepadId } from "@/lib/use-notepad";

/** Wait this long after the last keystroke before saving / telling the Pad. */
const SAVE_AFTER = 800;
// Long enough that a burst of quick jots becomes one Pad read.
const SYNC_AFTER = 15_000;

export type DocData = Awaited<ReturnType<typeof getDoc>>;

export const docKey = (notepadId: string | null) => ["doc", notepadId ?? "none"] as const;

/** Each non-empty line of the doc, as plain text. */
function linesOf(editor: Editor): string[] {
  const out: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.isTextblock) {
      const text = node.textContent.trim();
      if (text) out.push(text);
      return false;
    }
    return true;
  });
  return out;
}

/** The whole doc as plain text, with checkboxes and bullets kept readable. */
function textOf(editor: Editor): string {
  const out: string[] = [];
  editor.state.doc.descendants((node, _pos, parent) => {
    if (!node.isTextblock) return true;
    const text = node.textContent.trim();
    if (!text) return false;
    if (parent?.type.name === "taskItem")
      out.push(`[${parent.attrs["checked"] ? "x" : " "}] ${text}`);
    else if (parent?.type.name === "listItem") out.push(`- ${text}`);
    else if (node.type.name === "heading") out.push(`# ${text}`);
    else out.push(text);
    return false;
  });
  return out.join("\n");
}

/** Unchecked checkbox lines: the doc's own to-do list. */
function todosOf(editor: Editor): string[] {
  const out: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "taskItem" && !node.attrs["checked"]) {
      const text = node.textContent.trim();
      if (text) out.push(text);
    }
    return true;
  });
  return out;
}

/**
 * Doc mode: one working doc per notepad. Write, rewrite, delete freely; it
 * saves as you type. A few seconds after you stop, Flow reads just what changed
 * and updates the Pad.
 */
export function DocView() {
  const notepadId = useActiveNotepadId();
  const fetchDoc = useServerFn(getDoc);
  const doc = useQuery({
    queryKey: docKey(notepadId),
    queryFn: () => fetchDoc({ data: { notepadId } }),
    enabled: Boolean(notepadId),
    // The doc is being edited here; never overwrite it with a background refetch.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  if (!doc.data) {
    return <div className="h-40 animate-pulse rounded-lg bg-elevated/40" aria-hidden />;
  }
  // A fresh editor per notepad, seeded once.
  return <DocEditor key={doc.data.notepadId} notepadId={doc.data.notepadId} html={doc.data.html} />;
}

/** What the Pad last did with the doc; shared so it survives editor remounts. */
let padNoteValue: string | null = null;
const padNoteListeners = new Set<() => void>();
function setPadNote(value: string | null) {
  padNoteValue = value;
  padNoteListeners.forEach((fn) => fn());
}
function usePadNote() {
  return useSyncExternalStore(
    (fn) => {
      padNoteListeners.add(fn);
      return () => padNoteListeners.delete(fn);
    },
    () => padNoteValue,
    () => null,
  );
}

/** Notepads whose doc was already checked on open this page load. */
const checkedOnOpen = new Set<string>();
/** The editor currently on screen for each notepad. */
const liveEditors = new Map<string, Editor>();

/** Pad → doc: tick a doc to-do from the Pad. */
export const DOC_TODO_EVENT = "flow:doc-todo-done";

function DocEditor({ notepadId, html }: { notepadId: string; html: string }) {
  const queryClient = useQueryClient();
  const save = useServerFn(saveDoc);
  const sync = useServerFn(syncPadFromDoc);
  const fetchDoc = useServerFn(getDoc);
  const complete = useServerFn(setMessageCompletion);
  const [status, setStatus] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const [isEmpty, setIsEmpty] = useState(!html);
  const padNote = usePadNote();
  const saveTimer = useRef<number | undefined>(undefined);
  const syncTimer = useRef<number | undefined>(undefined);
  const synced = useRef<string[] | null>(null);
  const latest = useRef(html);

  const editor = useFlowEditor({
    initialHtml: html,
    autoFocus: true,
    onEmptyChange: setIsEmpty,
    onChange: (instance) => {
      latest.current = instance.getHTML();
      setStatus("unsaved");
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void flushSave(), SAVE_AFTER);
      window.clearTimeout(syncTimer.current);
      syncTimer.current = window.setTimeout(() => void flushSync(instance), SYNC_AFTER);
    },
  });

  // What the Pad has already seen: the doc as it was when it opened. If the
  // last edits never reached the Pad (tab closed mid-pause), send them now.
  // Ask the server: the cached copy of the doc may be out of date.
  useEffect(() => {
    if (!editor || synced.current !== null) return;
    synced.current = linesOf(editor);
    if (checkedOnOpen.has(notepadId)) return;
    checkedOnOpen.add(notepadId);
    void fetchDoc({ data: { notepadId } })
      .then((fresh) => {
        // The first editor may have been swapped out (layout change); use the live one.
        const live = liveEditors.get(notepadId) ?? editor;
        if (fresh.needsSync) void flushSync(live, true);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    liveEditors.set(notepadId, editor);
    return () => {
      if (liveEditors.get(notepadId) === editor) liveEditors.delete(notepadId);
    };
  }, [editor, notepadId]);

  // Ticking a doc to-do from the Pad checks it off here too.
  useEffect(() => {
    if (!editor) return;
    const onDone = (event: Event) => {
      const target = (event as CustomEvent<{ text: string }>).detail?.text;
      if (!target) return;
      let at: number | null = null;
      editor.state.doc.descendants((node, pos) => {
        if (at !== null) return false;
        if (
          node.type.name === "taskItem" &&
          !node.attrs["checked"] &&
          node.firstChild?.textContent.trim() === target
        ) {
          at = pos;
          return false;
        }
        return true;
      });
      if (at === null) return;
      const node = editor.state.doc.nodeAt(at);
      if (!node) return;
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, checked: true }),
      );
    };
    window.addEventListener(DOC_TODO_EVENT, onDone);
    return () => window.removeEventListener(DOC_TODO_EVENT, onDone);
  }, [editor]);

  async function flushSave() {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    const body = latest.current;
    setStatus("saving");
    try {
      await save({ data: { notepadId, html: body } });
      queryClient.setQueryData(docKey(notepadId), (current: DocData | undefined) =>
        current ? { ...current, html: body } : current,
      );
      setStatus(latest.current === body ? "saved" : "unsaved");
    } catch {
      setStatus("error");
    }
  }

  async function flushSync(instance: Editor, force = false) {
    if (instance.isDestroyed) return;
    const now = linesOf(instance);
    const text = textOf(instance);
    const todos = todosOf(instance);
    const before = synced.current ?? [];
    const prev = new Set(before);
    const next = new Set(now);
    const added = now.filter((line) => !prev.has(line));
    const removed = before.filter((line) => !next.has(line));
    if (!force && !added.length && !removed.length) return;
    synced.current = now;
    const workId = `doc-${notepadId}`;
    padWorkStart(workId);
    setPadNote("Pad is reading your doc…");
    try {
      const { update, closed } = await sync({
        data: { notepadId, text, added, removed, todos },
      });
      if (update) void queryClient.invalidateQueries({ queryKey: ["pad"] });
      if (closed.length) {
        void queryClient.invalidateQueries({ queryKey: ["tasks"] });
        // The model judged these done from the doc; let the person take it back.
        toast(`Closed: ${closed.map((t) => t.text).join(", ")}`, {
          duration: 10_000,
          action: {
            label: "Undo",
            onClick: () =>
              void Promise.all(
                closed.map((t) => complete({ data: { id: t.id, completed: false } })),
              ).then(() => queryClient.invalidateQueries({ queryKey: ["tasks"] })),
          },
        });
      }
      setPadNote(update ? `Pad updated · ${update.summary}` : "Pad checked · nothing new");
    } catch (error) {
      console.error("doc → pad sync failed", error);
      setPadNote(null);
      // Try these lines again next time.
      synced.current = before;
      toast.error("Couldn't update the Pad from your doc");
    } finally {
      padWorkEnd(workId);
    }
  }

  // Leaving the page or switching notepads: save what's typed right away.
  useEffect(() => {
    const onLeave = () => {
      if (latest.current !== html || saveTimer.current) void flushSave();
    };
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      window.clearTimeout(syncTimer.current);
      if (saveTimer.current) void flushSave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const label =
    status === "saving"
      ? "Saving…"
      : status === "unsaved"
        ? "Editing"
        : status === "error"
          ? "Not saved, retrying when you type"
          : "Saved";

  return (
    <div className="flex flex-col gap-3">
      <p aria-live="polite" className="flex gap-2 text-meta text-ai-muted">
        <span>{label}</span>
        {padNote && <span aria-hidden>·</span>}
        {padNote && <span className="truncate">{padNote}</span>}
      </p>
      {editor && (
        <FlowEditorSurface
          editor={editor}
          isEmpty={isEmpty}
          placeholder="Start typing. Use - for bullets, [ ] for to-dos, # for headings."
          className="min-h-[60dvh] cursor-text"
        />
      )}
    </div>
  );
}
