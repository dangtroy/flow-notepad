import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import {
  applyTagSuggestion,
  ignoreTagSuggestion,
  listTagSuggestions,
} from "@/lib/flow.functions";
import type { TagSuggestion } from "@/lib/suggestions";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { tagsKey } from "@/lib/use-tags";

/**
 * "Flow noticed": one-line questions in mono, each with its own actions.
 * Tag suggestions today; Phase 4 nudges join the same list.
 */
export function NudgeList({ limit = 5 }: { limit?: number }) {
  const queryClient = useQueryClient();
  const notepadId = useActiveNotepadId();
  const fetchSuggestions = useServerFn(listTagSuggestions);
  const apply = useServerFn(applyTagSuggestion);
  const ignore = useServerFn(ignoreTagSuggestion);
  const [busy, setBusy] = useState<string | null>(null);

  const suggestions = useQuery({
    queryKey: ["tag-suggestions", notepadId ?? "none"],
    queryFn: () => fetchSuggestions({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["tag-suggestions"] });
    void queryClient.invalidateQueries({ queryKey: tagsKey(notepadId) });
    void queryClient.invalidateQueries({ queryKey: ["stream"] });
  }

  async function accept(suggestion: TagSuggestion) {
    setBusy(suggestion.id);
    try {
      const { applied } = await apply({ data: { id: suggestion.id, learnMode: "suggest", notepadId } });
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

  const items = (suggestions.data ?? []).slice(0, limit);
  if (suggestions.isPending) return <p className="py-2 font-mono text-micro text-ai-muted">loading…</p>;
  if (!items.length) return <p className="py-2 font-mono text-micro text-ai-muted">nothing right now</p>;

  return (
    <ul className="flex flex-col divide-y divide-border/50">
      {items.map((suggestion) => (
        <li key={suggestion.id} className="flex flex-col gap-1.5 py-2 first:pt-0">
          <p className="font-mono text-[12px] leading-snug text-ai">
            new tag “{suggestion.name}”? · {suggestion.message_count} notes
          </p>
          <div className="flex gap-1.5">
            <NudgeButton primary disabled={busy === suggestion.id} onClick={() => void accept(suggestion)}>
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
          ? "inline-flex h-9 items-center rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground hover:brightness-110 disabled:opacity-50 sm:h-6"
          : "inline-flex h-9 items-center rounded-md border border-border px-2.5 text-[12px] text-muted-foreground hover:text-foreground disabled:opacity-50 sm:h-6"
      }
    >
      {children}
    </button>
  );
}
