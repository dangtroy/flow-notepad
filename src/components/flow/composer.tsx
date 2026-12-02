import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowUp, ImagePlus, Loader2, Plus, Type, X } from "lucide-react";
import { BubbleMenu } from "@tiptap/react/menus";
import { FOCUS_COMPOSER_EVENT } from "./top-nav";
import { VoiceButton } from "./voice-button";
import {
  CLEANUP_MODES,
  liveClientHint,
  smartAnnotation,
  type CleanupMode,
  type SmartNote,
} from "@/lib/cleanup-modes";
import { getHintTerms, smartCleanupNote } from "@/lib/compose.functions";
import { textToHtml } from "@/lib/rich-text";
import { useSendNote } from "@/lib/use-send-note";
import { toast } from "sonner";

import {
  cleanUpNote,
  getCleanupPreference,
  saveTag,
  setCleanupPreference,
} from "@/lib/flow.functions";
import { dragHasFiles, imageFilesFrom } from "@/lib/images";
import { parseReminder, reminderChipLabel } from "@/lib/natural-date";
import { normalizeTag } from "@/lib/tag-normalize";
import { tagAccent } from "@/lib/tag-colors";
import { tagsKey, useTags, useTaskTagIds } from "@/lib/use-tags";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { cn } from "@/lib/utils";
import {
  FlowEditorSurface,
  FlowToolbar,
  insertImageFiles,
  pickImages,
  readTagToken,
  stripTagToken,
  useFlowEditor,
  type TagToken,
} from "./rich-editor";
import { IconTip } from "@/components/flow/icon-tip";

export type CleanupMeta = { originalHtml: string; cleanedHtml: string } | null;

type SmartPreviewNote = SmartNote & { tagIds: string[] };

const MODE_KEY = "flow:cleanup-mode";

function readStoredMode(): CleanupMode | null {
  try {
    const value = window.localStorage.getItem(MODE_KEY);
    return value === "raw" || value === "light" || value === "smart" ? value : null;
  } catch {
    return null;
  }
}

/** Unfinished writing survives a refresh, a crash, or a wrong tap. */
function draftKey(notepadId: string | null | undefined) {
  return `flow:draft:${notepadId ?? "none"}`;
}

/**
 * The persistent writing surface. Minimal at rest, grows with the thought, and
 * only reveals formatting once the user is actually writing.
 */
export function Composer({
  onSend,
  replyingTo,
  onCancelReply,
  focusOnMount,
  variant = "dock",
}: {
  onSend: (html: string, cleanup: CleanupMeta, tagIds: string[], remindAt: string | null) => void;
  replyingTo?: { id: string; preview: string } | null;
  onCancelReply?: () => void;
  /** Set when the composer opens on purpose (the mobile writing sheet). */
  focusOnMount?: boolean;
  /** "dock" sits along the bottom of the stream; "inline" sits in a page (Today). */
  variant?: "dock" | "inline";
}) {
  const [isEmpty, setIsEmpty] = useState(true);
  const [focused, setFocused] = useState(false);
  const [pinnedToolbar, setPinnedToolbar] = useState(false);
  const [dropping, setDropping] = useState(false);
  /** Plain text of what's being written — the reminder reader works on this. */
  const [text, setText] = useState("");
  const [reminderOff, setReminderOff] = useState(false);

  const queryClient = useQueryClient();
  const clean = useServerFn(cleanUpNote);
  const readAlways = useServerFn(getCleanupPreference);
  const writeAlways = useServerFn(setCleanupPreference);

  // The "Always" mode is a composer preference, remembered across sessions.
  const alwaysQuery = useQuery({
    queryKey: ["cleanup-preference"],
    queryFn: () => readAlways({}),
    staleTime: 5 * 60 * 1000,
  });
  const always = alwaysQuery.data?.always ?? false;
  const alwaysMutation = useMutation({
    mutationFn: (next: boolean) => writeAlways({ data: { always: next } }),
    onMutate: (next) => {
      queryClient.setQueryData(["cleanup-preference"], { always: next });
    },
  });

  /** Cleanup state for the note currently being composed. */
  const [cleaning, setCleaning] = useState(false);
  const cleanupRef = useRef<CleanupMeta>(null);

  // Raw · Light · Smart, remembered per device. Anyone who had "Clean before
  // sending" on starts on Light.
  const [storedMode, setStoredMode] = useState<CleanupMode | null>(() => readStoredMode());
  const mode: CleanupMode = storedMode ?? (always ? "light" : "raw");
  function chooseMode(next: CleanupMode) {
    setStoredMode(next);
    setSmartPreview(null);
    try {
      window.localStorage.setItem(MODE_KEY, next);
    } catch {
      // Storage blocked: the choice lasts for this visit only.
    }
  }

  // Smart: the model's proposal, shown before anything is saved.
  const sendNote = useSendNote();
  const smartClean = useServerFn(smartCleanupNote);
  const [smartPreview, setSmartPreview] = useState<{
    notes: SmartPreviewNote[];
    originalHtml: string;
    forText: string;
  } | null>(null);
  const smartCache = useRef(new Map<string, SmartPreviewNote[]>());

  // Tags typed as #hashtags: collected while writing, applied when the note saves.
  const notepadId = useActiveNotepadId();
  const tags = useTags();
  const createTag = useServerFn(saveTag);
  const [pendingTagIds, setPendingTagIds] = useState<string[]>([]);
  const [token, setToken] = useState<TagToken | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  // The tag a Smart "task" lands on: the notepad's Task tag.
  const taskTagIds = useTaskTagIds();
  const taskTagId = useMemo(() => {
    const list = (tags.data ?? []).filter((tag) => taskTagIds.has(tag.id));
    return (list.find((tag) => normalizeTag(tag.name) === "task") ?? list[0])?.id ?? null;
  }, [tags.data, taskTagIds]);

  // Live "lands on" hint: whole-word matches on client names, aliases and
  // glossary terms, computed here after a short pause. No AI call.
  const fetchHintTerms = useServerFn(getHintTerms);
  const hintTerms = useQuery({
    queryKey: ["hint-terms", notepadId ?? "none"],
    queryFn: () => fetchHintTerms({ data: { notepadId } }),
    enabled: Boolean(notepadId),
    staleTime: 5 * 60 * 1000,
  });
  const [hint, setHint] = useState<string[]>([]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setHint(liveClientHint(text, hintTerms.data?.terms ?? []));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [text, hintTerms.data]);

  const editor = useFlowEditor({
    autoFocus: true,
    onEmptyChange: setIsEmpty,
    onSubmit: () => void submit(),
    onKeyDown: (event) => handleAutocompleteKey(event),
  });

  useEffect(() => {
    if (smartPreview && text.trim() !== smartPreview.forText) setSmartPreview(null);
  }, [text, smartPreview]);

  // "N" anywhere (see TopNav) puts the cursor here.
  useEffect(() => {
    if (!editor) return;
    const focus = () => editor.commands.focus("end");
    window.addEventListener(FOCUS_COMPOSER_EVENT, focus);
    return () => window.removeEventListener(FOCUS_COMPOSER_EVENT, focus);
  }, [editor]);

  // A voice note's text lands at the end of whatever is already written.
  const insertSpoken = useCallback(
    (spoken: string) => {
      if (!editor) return;
      const html = spoken
        .split(/\n{2,}/)
        .map(
          (para) =>
            `<p>${para.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`,
        )
        .join("");
      if (editor.isEmpty) editor.commands.setContent(html, { emitUpdate: true });
      else editor.chain().focus("end").insertContent(html).run();
      editor.commands.focus("end");
    },
    [editor],
  );

  // Choosing Reply hands the cursor straight to the composer.
  const replyId = replyingTo?.id ?? null;
  useEffect(() => {
    if (replyId && editor) editor.commands.focus("end");
  }, [replyId, editor]);

  // The mobile writing sheet opens on purpose, so it may take the keyboard.
  useEffect(() => {
    if (focusOnMount && editor) editor.commands.focus("end");
  }, [focusOnMount, editor]);

  // The caret decides whether the autocomplete is open, so follow every change.
  useEffect(() => {
    if (!editor) return;
    const sync = () => setToken(readTagToken(editor));
    editor.on("transaction", sync);
    return () => {
      editor.off("transaction", sync);
    };
  }, [editor]);

  /**
   * Draft recovery. Unfinished writing is written to this device as it's typed
   * and restored the next time the composer opens, so a reload never loses a
   * half-formed thought. It's cleared the moment the note is actually sent.
   */
  const restoredFor = useRef<string | null>(null);
  useEffect(() => {
    if (!editor || !notepadId) return;
    const key = draftKey(notepadId);
    if (restoredFor.current === key) return;
    restoredFor.current = key;
    try {
      const saved = window.localStorage.getItem(key);
      if (saved && editor.isEmpty) {
        editor.commands.setContent(saved);
        setIsEmpty(editor.isEmpty);
        setText(editor.getText());
      }
    } catch {
      // Private-mode storage failures never block writing.
    }
  }, [editor, notepadId]);

  useEffect(() => {
    if (!editor) return;
    const save = () => {
      setText(editor.getText());
      if (!notepadId) return;
      try {
        if (editor.isEmpty) window.localStorage.removeItem(draftKey(notepadId));
        else window.localStorage.setItem(draftKey(notepadId), editor.getHTML());
      } catch {
        // Ignore quota / private-mode errors.
      }
    };
    editor.on("update", save);
    return () => {
      editor.off("update", save);
    };
  }, [editor, notepadId]);

  /** A time written into the note becomes an offered reminder, never a silent one. */
  const parsedReminder = useMemo(() => (text.trim() ? parseReminder(text) : null), [text]);
  const reminderAt = reminderOff ? null : (parsedReminder?.at ?? null);

  useEffect(() => {
    setReminderOff(false);
  }, [parsedReminder?.at?.getTime()]);

  const allTags = tags.data ?? [];
  const query = token?.query ?? "";
  const suggestions = useMemo(() => {
    const normalized = normalizeTag(query);
    return allTags
      .filter((tag) => !pendingTagIds.includes(tag.id))
      .filter((tag) => !normalized || normalizeTag(tag.name).includes(normalized))
      .slice(0, 6);
  }, [allTags, pendingTagIds, query]);

  const exactMatch = allTags.some((tag) => normalizeTag(tag.name) === normalizeTag(query));
  const canCreate = query.trim().length > 0 && !exactMatch;
  const optionCount = suggestions.length + (canCreate ? 1 : 0);
  const menuOpen = Boolean(token) && dismissed !== `${token?.from}:${query}` && optionCount > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [query, token?.from]);

  /** Applies an existing tag and drops the typed #token from the note body. */
  function applyTag(tagId: string) {
    if (!editor || !token) return;
    stripTagToken(editor, token);
    setToken(null);
    setPendingTagIds((current) => (current.includes(tagId) ? current : [...current, tagId]));
  }

  /** Creates the tag with empty context, then applies it like any other. */
  async function createAndApply(name: string) {
    if (!notepadId || !editor || !token) return;
    const current = token;
    stripTagToken(editor, current);
    setToken(null);
    try {
      const next = await createTag({ data: { notepadId, name: name.trim(), context: "" } });
      queryClient.setQueryData(tagsKey(notepadId), next);
      const created = next.find((tag) => normalizeTag(tag.name) === normalizeTag(name));
      if (created) setPendingTagIds((ids) => [...ids, created.id]);
    } catch {
      toast.error("Couldn’t create that tag");
    }
  }

  function chooseOption(index: number) {
    if (index < suggestions.length) {
      const tag = suggestions[index];
      if (tag) applyTag(tag.id);
      return;
    }
    if (canCreate) void createAndApply(query);
  }

  /** Arrows / Enter / Tab belong to the autocomplete while it's open. */
  function handleAutocompleteKey(event: KeyboardEvent): boolean {
    if (smartPreview && event.key === "Escape") {
      keepAsTyped();
      return true;
    }
    if (!menuOpen) return false;
    if (event.key === "ArrowDown") {
      setActiveIndex((index) => (index + 1) % optionCount);
      return true;
    }
    if (event.key === "ArrowUp") {
      setActiveIndex((index) => (index - 1 + optionCount) % optionCount);
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      chooseOption(activeIndex);
      return true;
    }
    if (event.key === "Escape") {
      setDismissed(`${token?.from}:${query}`);
      return true;
    }
    return false;
  }

  // The full toolbar only when asked for (the "T" button); selecting text
  // brings up a small formatting bubble instead.
  const showToolbar = pinnedToolbar;

  function reset() {
    if (!editor) return;
    editor.commands.clearContent(true);
    setIsEmpty(true);
    cleanupRef.current = null;
    setPendingTagIds([]);
    setToken(null);
    setText("");
    setReminderOff(false);
    if (notepadId) {
      try {
        window.localStorage.removeItem(draftKey(notepadId));
      } catch {
        // Nothing to clean up if storage is unavailable.
      }
    }
    editor.commands.focus("end");
  }

  /** Runs cleanup on what's in the composer and swaps the text in place. */
  async function runCleanup(): Promise<CleanupMeta> {
    if (!editor || editor.isEmpty || cleaning) return null;
    const before = editor.getHTML();
    setCleaning(true);
    try {
      const result = await clean({ data: { html: before } });
      if (result.accepted === false) {
        toast("Kept as you wrote it — Light would have changed more than spelling");
        return null;
      }
      editor.commands.setContent(result.cleanedHtml);
      setIsEmpty(editor.isEmpty);
      const meta = { originalHtml: before, cleanedHtml: result.cleanedHtml };
      cleanupRef.current = meta;
      return meta;
    } catch {
      // Cleanup is optional: the original text stays exactly as typed.
      toast.error("Couldn’t clean that up — sending your text unchanged");
      return null;
    } finally {
      setCleaning(false);
    }
  }

  /** Saves whatever is currently in the composer. */
  function save(state: CleanupMeta) {
    if (!editor || editor.isEmpty) return;
    const html = editor.getHTML();
    onSend(
      html,
      state ? { originalHtml: state.originalHtml, cleanedHtml: state.cleanedHtml } : null,
      pendingTagIds,
      reminderAt ? reminderAt.toISOString() : null,
    );
    reset();
  }

  /** Send, according to the Raw · Light · Smart switch. */
  async function submit() {
    if (!editor || editor.isEmpty || cleaning) return;
    if (smartPreview) {
      await confirmSmart();
      return;
    }
    // A reply is one note by definition, so Smart acts as Light there.
    const effective: CleanupMode = replyingTo && mode === "smart" ? "light" : mode;
    if (effective === "raw") {
      save(null);
      return;
    }
    if (effective === "light") {
      save(cleanupRef.current ?? (await runCleanup()));
      return;
    }
    await runSmart();
  }

  /** Smart, step one: ask for a proposal and show it. Nothing is saved yet. */
  async function runSmart() {
    if (!editor) return;
    const html = editor.getHTML();
    const forText = text.trim();
    const cached = smartCache.current.get(forText);
    if (cached) {
      setSmartPreview({ notes: cached, originalHtml: html, forText });
      return;
    }
    setCleaning(true);
    try {
      const result = await smartClean({
        data: { html, notepadId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      });
      smartCache.current.set(forText, result.notes);
      setSmartPreview({ notes: result.notes, originalHtml: html, forText });
    } catch {
      toast.error("Smart isn't available right now. Press Esc to save it as typed, or try again.");
    } finally {
      setCleaning(false);
    }
  }

  /** Smart, step two (Enter): save each proposed note, keeping the raw jot. */
  async function confirmSmart() {
    const preview = smartPreview;
    if (!preview) return;
    const reminder = reminderAt ? reminderAt.toISOString() : null;
    const extraTags = pendingTagIds;
    setSmartPreview(null);
    reset();
    let saved = 0;
    for (const [index, note] of preview.notes.entries()) {
      const html = textToHtml(note.text);
      const result = await sendNote(
        html,
        { originalHtml: preview.originalHtml, cleanedHtml: html },
        {
          tagIds: [...note.tagIds, ...extraTags],
          taskTagId: note.isTask ? taskTagId : null,
          dueAt: note.isTask ? note.dueAt : null,
          remindAt:
            !note.isTask && note.dueAt && !note.dueIsFuzzy
              ? note.dueAt
              : index === 0
                ? reminder
                : null,
        },
      );
      if (result) saved += 1;
    }
    if (saved > 1) toast(`Saved as ${saved} notes`);
  }

  /** Esc on a Smart preview: save exactly what was typed. */
  function keepAsTyped() {
    setSmartPreview(null);
    save(null);
  }

  return (
    <div className={variant === "dock" ? "border-t border-border bg-surface" : undefined}>
      <div
        className={
          variant === "dock"
            ? "flow-shell px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3.5 sm:px-8"
            : undefined
        }
      >
        {replyingTo && (
          <div className="mb-2 flex items-center gap-2 text-meta text-muted-foreground">
            <span className="h-3.5 w-px shrink-0 bg-border-strong" aria-hidden />
            <span className="min-w-0 flex-1 truncate">Replying to: “{replyingTo.preview}”</span>
            <button
              type="button"
              onClick={onCancelReply}
              aria-label="Cancel reply"
              className="relative inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors after:absolute after:-inset-2 after:content-[''] hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
        {pendingTagIds.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-3">
            {pendingTagIds.map((tagId) => {
              const tag = allTags.find((item) => item.id === tagId);
              if (!tag) return null;
              return (
                <span key={tagId} className="group/pending inline-flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className="h-[5px] w-[5px] rounded-full"
                    style={{ backgroundColor: tagAccent(tag.color) }}
                  />
                  <span
                    className="font-mono text-micro leading-none"
                    style={{ color: tagAccent(tag.color) }}
                  >
                    {tag.name}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${tag.name}`}
                    onClick={() => setPendingTagIds((ids) => ids.filter((id) => id !== tagId))}
                    className="relative inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm text-muted-foreground/50 transition-colors after:absolute after:-inset-2.5 after:content-[''] hover:text-foreground"
                  >
                    <X className="h-2.5 w-2.5 [stroke-width:1.6]" />
                  </button>
                </span>
              );
            })}
          </div>
        )}
        {/* A time written into the note is offered as a reminder before sending. */}
        {reminderAt && (
          <div className="mb-2 flex items-center gap-2 text-micro text-muted-foreground">
            <AlarmGlyph />
            <span className="min-w-0 truncate">
              Remind me <span className="text-foreground">{reminderChipLabel(reminderAt)}</span>
              {parsedReminder?.phrase && (
                <span className="text-muted-foreground/60"> · “{parsedReminder.phrase}”</span>
              )}
            </span>
            <button
              type="button"
              onClick={() => setReminderOff(true)}
              aria-label="Don’t set a reminder"
              className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/60 transition-colors after:absolute after:-inset-2.5 after:content-[''] hover:text-foreground"
            >
              <X className="h-2.5 w-2.5 [stroke-width:1.6]" />
            </button>
          </div>
        )}

        <div
          onDragOver={(event) => {
            if (!dragHasFiles(event.dataTransfer)) return;
            event.preventDefault();
            setDropping(true);
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setDropping(false);
          }}
          onDrop={(event) => {
            if (!dragHasFiles(event.dataTransfer)) return;
            event.preventDefault();
            setDropping(false);
            const files = imageFilesFrom(event.dataTransfer.files);
            if (!editor) return;
            if (!files.length) {
              toast.error("Only images can be dropped in for now");
              return;
            }
            void insertImageFiles(editor, files);
          }}
          className={cn(
            "relative rounded-lg border border-border bg-background/60 transition-colors duration-200",
            focused && "border-border-strong",
            dropping && "border-primary/70 bg-primary/[0.04]",
          )}
        >
          {dropping && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-background/70 text-meta text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <ImagePlus className="h-3.5 w-3.5" />
                Drop images to add them to this note
              </span>
            </div>
          )}

          {/* #hashtag autocomplete over this notepad's own tags. */}
          {menuOpen && (
            <div className="absolute bottom-full left-3 z-20 mb-2 w-56 overflow-hidden rounded-lg border border-border bg-popover py-1 shadow-float">
              {suggestions.map((tag, index) => (
                <button
                  key={tag.id}
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    chooseOption(index);
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-micro transition-colors",
                    index === activeIndex ? "bg-accent text-foreground" : "text-muted-foreground",
                  )}
                >
                  <span
                    aria-hidden
                    className="h-[5px] w-[5px] shrink-0 rounded-full"
                    style={{ backgroundColor: tagAccent(tag.color) }}
                  />
                  <span className="truncate">{tag.name}</span>
                </button>
              ))}
              {canCreate && (
                <button
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    chooseOption(suggestions.length);
                  }}
                  onMouseEnter={() => setActiveIndex(suggestions.length)}
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-1.5 text-left text-micro transition-colors",
                    activeIndex === suggestions.length
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <Plus className="h-3 w-3 shrink-0 [stroke-width:1.4]" />
                  <span className="truncate">
                    Create tag <span className="font-mono">{query.trim()}</span>
                  </span>
                </button>
              )}
            </div>
          )}

          <div
            className={cn(
              // Rows switch at once (no resizing the dock every frame); the toolbar fades in.
              "grid overflow-hidden transition-opacity duration-150 ease-out",
              showToolbar ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
            )}
          >
            <div className="min-h-0">
              {editor && (
                <FlowToolbar editor={editor} className="border-b border-border px-2.5 py-1.5" />
              )}
            </div>
          </div>

          {smartPreview && (
            <div className="border-b border-border px-4 py-3" aria-live="polite">
              <p className="mb-2 font-mono text-micro text-ai-muted">
                smart · {smartPreview.notes.length}{" "}
                {smartPreview.notes.length === 1 ? "note" : "notes"} · enter saves · esc keeps it as
                typed
              </p>
              <ul className="flex flex-col gap-2.5">
                {smartPreview.notes.map((note, index) => (
                  <li key={index} className="flex flex-col gap-0.5">
                    <p className="whitespace-pre-wrap text-body-sm leading-snug text-foreground">
                      {note.text}
                    </p>
                    <p className="font-mono text-micro text-primary">{smartAnnotation(note)}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div
            className="max-h-[45vh] overflow-y-auto px-4 py-3"
            onFocusCapture={() => setFocused(true)}
            onBlurCapture={() => setFocused(false)}
          >
            {editor && (
              <FlowEditorSurface
                editor={editor}
                isEmpty={isEmpty}
                placeholder="Write anything — #tag, “tomorrow 3pm”"
              />
            )}
            {editor && !pinnedToolbar && (
              <BubbleMenu
                editor={editor}
                // Attached to the page so the note box's scroll area can't clip it.
                appendTo={() => document.body}
                options={{ placement: "top", strategy: "fixed" }}
                className="z-50 rounded-lg border border-border bg-surface p-0.5 shadow-float"
              >
                <FlowToolbar
                  editor={editor}
                  only={["bold", "italic", "strike", "code", "link", "bullet"]}
                  className="flex-nowrap"
                />
              </BubbleMenu>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 px-3 pb-2.5 pt-1">
            <div className="flex min-w-0 items-center gap-0.5">
              <IconTip label="Formatting" side="top">
                <button
                  type="button"
                  aria-label="Formatting"
                  aria-pressed={pinnedToolbar}
                  onClick={() => setPinnedToolbar((value) => !value)}
                  className={cn(
                    "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-elevated hover:text-foreground max-sm:h-9 max-sm:w-9",
                    pinnedToolbar && "bg-elevated text-foreground",
                  )}
                >
                  <Type className="h-3.5 w-3.5" />
                </button>
              </IconTip>
              <IconTip label="Add an image, or drop one in" side="top">
                <button
                  type="button"
                  aria-label="Add image"
                  onClick={() => editor && pickImages(editor)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-elevated hover:text-foreground max-sm:h-9 max-sm:w-9"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                </button>
              </IconTip>
              <VoiceButton onText={insertSpoken} />
              {hint.length > 0 && !smartPreview && (
                <span
                  className="ml-1.5 truncate font-mono text-micro text-ai-muted"
                  aria-live="polite"
                >
                  → {hint.join(" · ")}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              {/* Raw · Light · Smart: how this note is cleaned up before it saves. */}
              <div
                role="radiogroup"
                aria-label="Cleanup mode"
                className="inline-flex items-center rounded-md bg-elevated/40 p-0.5"
              >
                {CLEANUP_MODES.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={mode === option.value}
                    title={option.hint}
                    onClick={() => chooseMode(option.value)}
                    className={cn(
                      "inline-flex h-8 items-center rounded px-2 text-micro transition-colors duration-150 sm:h-6",
                      mode === option.value
                        ? "bg-elevated text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                aria-label={smartPreview ? "Save these notes" : "Send"}
                disabled={isEmpty || cleaning}
                onClick={() => void submit()}
                className={cn(
                  "pressable inline-flex h-8 items-center justify-center gap-1.5 rounded-full",
                  cleaning ? "px-3 bg-primary text-primary-foreground" : "w-8",
                  !cleaning &&
                    (isEmpty
                      ? "bg-elevated text-muted-foreground/50"
                      : "bg-primary text-primary-foreground hover:bg-primary/90"),
                )}
              >
                {cleaning ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span className="font-mono text-micro tracking-[0.01em]">
                      {mode === "smart" ? "Thinking…" : "Cleaning…"}
                    </span>
                  </>
                ) : (
                  <ArrowUp className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Same clock-face bell as the note actions, at chip size. */
function AlarmGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5 shrink-0"
      aria-hidden
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}
