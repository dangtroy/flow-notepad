import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { applyTagSuggestion, ignoreTagSuggestion, listTagSuggestions } from "@/lib/flow.functions";
import type { TagSuggestion } from "@/lib/suggestions";
import { parseReminder } from "@/lib/natural-date";
import { listNudges, respondToNudge } from "@/lib/nudges.functions";
import type { Nudge, NudgeAction } from "@/lib/nudges.server";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { tagsKey } from "@/lib/use-tags";
import { LoadingRows } from "@/components/flow/loading-rows";

/**
 * "Flow noticed": one-line questions in mono, each with its own actions.
 * Nudges (lingering tasks, follow-ups, missing details, duplicates) come
 * first by importance; tag suggestions fill the rest, five at most.
 */
export function NudgeList({ limit = 5 }: { limit?: number }) {
  const queryClient = useQueryClient();
  const notepadId = useActiveNotepadId();
  const fetchSuggestions = useServerFn(listTagSuggestions);
  const fetchNudges = useServerFn(listNudges);
  const respond = useServerFn(respondToNudge);
  const apply = useServerFn(applyTagSuggestion);
  const ignore = useServerFn(ignoreTagSuggestion);
  const [busy, setBusy] = useState<string | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [answerError, setAnswerError] = useState<string | null>(null);

  const nudges = useQuery({
    queryKey: ["nudges", notepadId ?? "none"],
    // The first load also runs the scan, so Today is current without waiting for the night.
    queryFn: () => fetchNudges({ data: { notepadId, scan: true } }),
    enabled: Boolean(notepadId),
    staleTime: 60_000,
  });
  const suggestions = useQuery({
    queryKey: ["tag-suggestions", notepadId ?? "none"],
    queryFn: () => fetchSuggestions({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });

  function refresh() {
    for (const key of [
      ["nudges"],
      ["tag-suggestions"],
      ["stream"],
      ["tasks"],
      ["clients"],
      ["today"],
    ]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
    void queryClient.invalidateQueries({ queryKey: tagsKey(notepadId) });
  }

  async function act(nudge: Nudge, action: NudgeAction, text?: string) {
    if (action === "answer" && !text?.trim()) {
      setAnswerError("Write an answer first");
      return;
    }
    setBusy(nudge.id);
    try {
      const parsed = text ? parseReminder(text) : null;
      await respond({
        data: {
          id: nudge.id,
          action,
          ...(text ? { answer: text } : {}),
          remindAt: parsed ? parsed.at.toISOString() : null,
        },
      });
      setAnswering(null);
      setAnswer("");
      if (action === "snooze") toast("Snoozed for a week");
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't do that");
    } finally {
      setBusy(null);
    }
  }

  async function accept(suggestion: TagSuggestion) {
    setBusy(suggestion.id);
    try {
      const { applied } = await apply({
        data: { id: suggestion.id, learnMode: "suggest", notepadId },
      });
      toast(`Tagged ${applied} ${applied === 1 ? "note" : "notes"} ${suggestion.name}`);
      refresh();
    } catch {
      toast.error("Couldn't apply that");
    } finally {
      setBusy(null);
    }
  }

  async function dismiss(suggestion: TagSuggestion) {
    setBusy(suggestion.id);
    try {
      await ignore({ data: { id: suggestion.id } });
      refresh();
    } finally {
      setBusy(null);
    }
  }

  const nudgeItems = (nudges.data?.nudges ?? []).slice(0, limit);
  const suggestionItems = (suggestions.data ?? []).slice(0, Math.max(0, limit - nudgeItems.length));
  if (nudges.isPending && suggestions.isPending) {
    return <LoadingRows rows={2} />;
  }
  if (!nudgeItems.length && !suggestionItems.length) {
    return <p className="py-2 font-mono text-micro text-ai-muted">nothing right now</p>;
  }

  return (
    <ul className="flex flex-col divide-y divide-border/50">
      {nudgeItems.map((nudge) => {
        const answers = nudge.kind === "follow_up" || nudge.kind === "missing_detail";
        const acceptLabel =
          nudge.kind === "lingering"
            ? "Done"
            : nudge.kind === "duplicate_tag" && nudge.payload["mode"] === "group"
              ? "Move"
              : "Merge";
        return (
          <li key={nudge.id} className="flex flex-col gap-1.5 py-2 first:pt-0">
            <p className="font-mono text-meta leading-snug text-ai">{nudge.question}</p>
            {answering === nudge.id ? (
              <form
                className="flex flex-col gap-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  void act(nudge, "answer", answer);
                }}
              >
                <input
                  autoFocus
                  value={answer}
                  onChange={(event) => {
                    setAnswer(event.target.value);
                    setAnswerError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setAnswering(null);
                  }}
                  placeholder={nudge.kind === "follow_up" ? "eli, friday 3pm" : "add the detail"}
                  aria-label="Your answer"
                  className="h-9 w-full rounded-md border border-border bg-transparent px-2 text-ui text-foreground outline-none focus:border-ring sm:h-7"
                />
                {answerError && <p className="text-meta text-destructive">{answerError}</p>}
                <div className="flex gap-1.5">
                  <NudgeButton
                    primary
                    disabled={busy === nudge.id}
                    onClick={() => void act(nudge, "answer", answer)}
                  >
                    Save
                  </NudgeButton>
                  <NudgeButton onClick={() => setAnswering(null)}>Cancel</NudgeButton>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {answers ? (
                  <NudgeButton
                    primary
                    disabled={busy === nudge.id}
                    onClick={() => {
                      setAnswering(nudge.id);
                      setAnswer("");
                      setAnswerError(null);
                    }}
                  >
                    Answer
                  </NudgeButton>
                ) : (
                  <NudgeButton
                    primary
                    disabled={busy === nudge.id}
                    onClick={() => void act(nudge, "accept")}
                  >
                    {acceptLabel}
                  </NudgeButton>
                )}
                <NudgeButton disabled={busy === nudge.id} onClick={() => void act(nudge, "snooze")}>
                  Snooze
                </NudgeButton>
                <NudgeButton
                  disabled={busy === nudge.id}
                  onClick={() => void act(nudge, "dismiss")}
                >
                  Dismiss
                </NudgeButton>
              </div>
            )}
          </li>
        );
      })}
      {suggestionItems.map((suggestion) => (
        <li key={suggestion.id} className="flex flex-col gap-1.5 py-2 first:pt-0">
          <p className="font-mono text-meta leading-snug text-ai">
            new tag “{suggestion.name}”? · {suggestion.message_count} notes
          </p>
          <div className="flex gap-1.5">
            <NudgeButton
              primary
              disabled={busy === suggestion.id}
              onClick={() => void accept(suggestion)}
            >
              Accept
            </NudgeButton>
            <NudgeButton disabled={busy === suggestion.id} onClick={() => void dismiss(suggestion)}>
              Dismiss
            </NudgeButton>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function NudgeButton({
  primary,
  disabled,
  onClick,
  children,
}: {
  primary?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={
        primary
          ? "inline-flex h-9 items-center rounded-md bg-primary px-2.5 text-meta font-medium text-primary-foreground hover:brightness-110 disabled:opacity-50 sm:h-6"
          : "inline-flex h-9 items-center rounded-md border border-border px-2.5 text-meta text-muted-foreground hover:text-foreground disabled:opacity-50 sm:h-6"
      }
    >
      {children}
    </button>
  );
}
