import { useServerFn } from "@tanstack/react-start";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, X } from "lucide-react";
import { toast } from "sonner";

import { MaskedText } from "@/components/flow/masked-text";
import { askFlowFn } from "@/lib/ask.functions";
import type { AskSource } from "@/lib/ask.server";
import { tagAccent } from "@/lib/tag-colors";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { useTags, useTaskTagIds } from "@/lib/use-tags";
import { cn } from "@/lib/utils";

export const ASK_EVENT = "flow:ask";
export type AskDetail = { tagId?: string | null; question?: string };

/** An ask made from another page waits here until the Notepad's ask bar picks it up. */
let pendingAsk: AskDetail | null = null;

/**
 * Opens Ask Flow from anywhere, optionally scoped to a client or with a question
 * ready. Ask lives at the bottom of the Notepad; the app shell goes there first.
 */
export function openAskFlow(detail: AskDetail = {}) {
  pendingAsk = detail;
  window.dispatchEvent(new CustomEvent<AskDetail>(ASK_EVENT, { detail }));
}

function takePendingAsk() {
  const detail = pendingAsk;
  pendingAsk = null;
  return detail;
}

type Turn =
  { role: "user"; content: string } | { role: "assistant"; content: string; sources: AskSource[] };

const RECIPES: Array<{ label: string; prompt: (client: string | null) => string; fill?: boolean }> =
  [
    {
      label: "Prep my day",
      prompt: (c) =>
        `What should I focus on today${c ? ` for ${c}` : ""}? Overdue and due-soon tasks first, then open questions and anything time-sensitive.`,
    },
    {
      label: "What's stuck?",
      prompt: (c) =>
        `What's stuck or going stale${c ? ` for ${c}` : " across my clients"}? Tasks untouched for weeks, open questions, things waiting on someone.`,
    },
    {
      label: "Weekly update",
      prompt: (c) =>
        c
          ? `Draft a short weekly status update for ${c}: done, in progress, next, and anything I need from them.`
          : "Draft a short weekly status update for each client I worked on in the last 7 days: done, in progress, next.",
    },
    { label: "What did I promise…", prompt: () => "What did I promise ", fill: true },
  ];

/**
 * Ask Flow, docked in the Pad. Answers open right under the question box and the
 * page stays where it is: no popup, no dimmed screen. The Pad's client filter
 * sets what it searches.
 */
export function AskDock({ scopeTagId = null }: { scopeTagId?: string | null }) {
  const notepadId = useActiveNotepadId();
  const ask = useServerFn(askFlowFn);
  const tags = useTags();
  const taskTagIds = useTaskTagIds();
  const [tagId, setTagId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const clients = useMemo(
    () =>
      (tags.data ?? [])
        .filter((tag) => !taskTagIds.has(tag.id) && tag.message_count > 0)
        .sort((a, b) => b.message_count - a.message_count),
    [tags.data, taskTagIds],
  );
  const client = clients.find((tag) => tag.id === tagId) ?? null;

  // Filtering the Pad by a client scopes Ask to that client too.
  useEffect(() => setTagId(scopeTagId), [scopeTagId]);

  // ⌘J, the Pad's ask button, or a question from another page.
  useEffect(() => {
    const take = () => {
      const detail = takePendingAsk();
      if (!detail) return;
      if (detail.tagId !== undefined) setTagId(detail.tagId ?? null);
      if (detail.question) setDraft(detail.question);
      setOpen(true);
      setTimeout(() => inputRef.current?.focus(), 30);
    };
    take();
    window.addEventListener(ASK_EVENT, take);
    return () => window.removeEventListener(ASK_EVENT, take);
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [turns, pending, open]);

  async function send(question: string) {
    const text = question.trim();
    if (!text || pending) return;
    const history = turns.map((turn) => ({ role: turn.role, content: turn.content }));
    setTurns((current) => [...current, { role: "user", content: text }]);
    setDraft("");
    setOpen(true);
    setPending(true);
    try {
      const result = await ask({
        data: { question: text, notepadId, tagId, tagName: client?.name ?? null, history },
      });
      setTurns((current) => [
        ...current,
        { role: "assistant", content: result.answer, sources: result.sources },
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Flow couldn't answer that. Try again.");
      setTurns((current) => current.slice(0, -1));
      setDraft(text);
    } finally {
      setPending(false);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }

  function close() {
    setOpen(false);
    setTurns([]);
    inputRef.current?.blur();
  }

  return (
    <div
      className="flex flex-col-reverse overflow-hidden rounded-xl border border-border bg-surface"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close();
        }
      }}
    >
      {open && (
        <div className="flex max-h-[min(60dvh,560px)] flex-col border-t border-border/70">
          <div className="flex items-center gap-2 px-4 pb-1 pt-3">
            <span className="text-meta text-muted-foreground">Ask Flow</span>
            <label className="flex items-center gap-1.5 text-meta text-muted-foreground">
              <span className="sr-only">Notes to search</span>
              {client && (
                <span
                  aria-hidden
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: tagAccent(client.color) }}
                />
              )}
              <select
                value={tagId ?? ""}
                onChange={(event) => setTagId(event.target.value || null)}
                className="h-8 max-w-[180px] cursor-pointer truncate rounded-md border border-border bg-surface px-2 text-meta text-foreground outline-none sm:h-7"
              >
                <option value="">All notes</option>
                {clients.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {tag.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={close}
              aria-label="Close Ask"
              className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3"
          >
            {turns.length === 0 && !pending ? (
              <div className="flex flex-wrap gap-1.5">
                {RECIPES.map((recipe) => (
                  <button
                    key={recipe.label}
                    type="button"
                    onClick={() => {
                      const prompt = recipe.prompt(client?.name ?? null);
                      if (recipe.fill) {
                        setDraft(prompt);
                        inputRef.current?.focus();
                      } else void send(prompt);
                    }}
                    className="inline-flex h-9 items-center rounded-full border border-border px-3 text-ui text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground sm:h-8"
                  >
                    {recipe.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-5" role="log" aria-live="polite">
                {turns.map((turn, index) =>
                  turn.role === "user" ? (
                    <p
                      key={index}
                      className="self-end rounded-lg bg-elevated px-3 py-2 text-body-sm text-foreground"
                    >
                      {turn.content}
                    </p>
                  ) : (
                    <Answer key={index} text={turn.content} sources={turn.sources} />
                  ),
                )}
                {pending && (
                  <p className="inline-flex items-center gap-2 text-meta text-muted-foreground">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary motion-safe:animate-pulse" />
                    Reading your notes…
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
        className="flex items-end gap-2 p-2 pl-4"
      >
        <textarea
          ref={inputRef}
          value={draft}
          rows={1}
          onFocus={() => setOpen(true)}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send(draft);
            }
          }}
          placeholder={
            turns.length
              ? "Ask a follow-up…"
              : client
                ? `Ask about ${client.name}…`
                : "Ask about anything in your notes"
          }
          aria-label="Ask Flow"
          name="question"
          autoComplete="off"
          enterKeyHint="send"
          className="max-h-36 min-h-9 flex-1 resize-none bg-transparent py-2 text-body-sm text-foreground outline-none placeholder:text-ai-muted [field-sizing:content]"
        />
        <span className="hidden self-center text-meta text-ai-muted sm:inline">⌘J</span>
        <button
          type="submit"
          disabled={!draft.trim() || pending}
          aria-label="Ask"
          className="pressable inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground disabled:opacity-40"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}

/** An answer: short paragraphs and bullets, with [1]-style links to the notes it used. */
function Answer({ text, sources }: { text: string; sources: AskSource[] }) {
  const [focus, setFocusRaw] = useState<number | null>(null);
  const [showSources, setShowSources] = useState(false);
  // Clicking a number opens the note list at that note.
  const setFocus = (n: number | null) => {
    setFocusRaw(n);
    if (n !== null) setShowSources(true);
  };
  const lines = text.split("\n");

  const inline = (line: string) =>
    line.split(/(\[\d+\]|\*\*[^*]+\*\*)/g).map((part, i) => {
      const cite = part.match(/^\[(\d+)\]$/);
      if (cite) {
        const n = Number(cite[1]);
        if (!sources[n - 1]) return null;
        return (
          <button
            key={i}
            type="button"
            onClick={() => setFocus(focus === n ? null : n)}
            className={cn(
              "mx-0.5 inline-flex h-4 min-w-4 -translate-y-px items-center justify-center rounded px-1 align-middle font-mono text-micro transition-colors",
              focus === n
                ? "bg-primary text-primary-foreground"
                : "bg-elevated text-ai-muted hover:text-foreground",
            )}
          >
            {n}
          </button>
        );
      }
      const bold = part.match(/^\*\*([^*]+)\*\*$/);
      if (bold)
        return (
          <strong key={i} className="font-semibold">
            {<MaskedText text={bold[1]!} />}
          </strong>
        );
      return <MaskedText key={i} text={part} />;
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5 text-body-sm leading-relaxed text-foreground">
        {lines.map((line, index) => {
          const trimmed = line.trim();
          if (!trimmed) return <Fragment key={index} />;
          const bullet = trimmed.match(/^[-*•]\s+(.*)$/);
          if (bullet) {
            return (
              <p key={index} className="flex gap-2 pl-1">
                <span
                  aria-hidden
                  className="mt-[10px] h-1 w-1 shrink-0 rounded-full bg-muted-foreground"
                />
                <span>{inline(bullet[1]!)}</span>
              </p>
            );
          }
          const heading = trimmed.match(/^#{1,4}\s+(.*)$/);
          if (heading) {
            return (
              <p key={index} className="pt-1 text-ui font-medium text-muted-foreground">
                {heading[1]}
              </p>
            );
          }
          return <p key={index}>{inline(trimmed)}</p>;
        })}
      </div>
      {sources.length > 0 && (
        <button
          type="button"
          onClick={() => setShowSources((v) => !v)}
          className="self-start font-mono text-micro text-ai-muted hover:text-foreground"
        >
          {showSources
            ? "hide notes"
            : `${sources.length} ${sources.length === 1 ? "note" : "notes"} used`}
        </button>
      )}
      {showSources && sources.length > 0 && (
        <div className="flex flex-col gap-1 border-l border-border pl-3">
          {sources.map((source, index) => (
            <button
              key={source.id}
              type="button"
              onClick={() => setFocus(focus === index + 1 ? null : index + 1)}
              className={cn(
                "flex gap-2 rounded-md px-1.5 py-1 text-left text-ui leading-snug transition-colors",
                focus === index + 1
                  ? "bg-primary/10 text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="w-4 shrink-0 font-mono text-micro text-ai-muted">{index + 1}</span>
              {source.createdAt && (
                <span className="w-12 shrink-0 font-mono text-micro text-ai-muted">
                  {new Date(source.createdAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              )}
              <span className={cn("min-w-0 flex-1", focus === index + 1 ? "" : "line-clamp-1")}>
                <MaskedText text={source.content} />
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
