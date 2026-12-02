import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";

import { MaskedText } from "@/components/flow/masked-text";
import { setMessageCompletion } from "@/lib/flow.functions";
import type { OutlineFlag } from "@/lib/outline";
import { tagAccent } from "@/lib/tag-colors";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { cn } from "@/lib/utils";
import { getClientsOutline } from "@/lib/views.functions";
import type { OutlineItem, OutlineSection } from "@/lib/views.server";
import { LoadingRows } from "@/components/flow/loading-rows";

export const Route = createFileRoute("/_authenticated/clients")({
  head: () => ({ meta: [{ title: "Clients — Flow" }] }),
  component: ClientsPage,
});

function anchorId(tagId: string) {
  return `client-${tagId}`;
}

/** OneNote-style outline: one heading per client, its notes and tasks beneath. */
function ClientsPage() {
  const notepadId = useActiveNotepadId();
  const fetchOutline = useServerFn(getClientsOutline);
  const outline = useQuery({
    queryKey: ["clients", notepadId ?? "none"],
    queryFn: () => fetchOutline({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });
  const sections = outline.data?.sections ?? [];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1080px] gap-10 px-4 pb-16 pt-6 sm:pt-10">
        <div className="flex min-w-0 max-w-[760px] flex-1 flex-col gap-8">
          {/* Phones: the jump list scrolls sideways above the outline. */}
          {sections.length > 0 && (
            <nav
              aria-label="Jump to client"
              className="-mx-4 flex gap-1.5 overflow-x-auto px-4 lg:hidden"
            >
              {sections.map((section) => (
                <a
                  key={section.tag.id}
                  href={`#${anchorId(section.tag.id)}`}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-ui text-muted-foreground"
                >
                  <Dot color={section.tag.color} />
                  {section.tag.name}
                  <span className="font-mono text-micro text-ai-muted">{section.open.length}</span>
                </a>
              ))}
            </nav>
          )}

          {outline.isPending ? (
            <LoadingRows rows={5} marker />
          ) : sections.length === 0 ? (
            <p className="font-mono text-micro text-ai-muted">
              no clients yet · tag notes with a client and they appear here
            </p>
          ) : (
            sections.map((section) => <ClientSection key={section.tag.id} section={section} />)
          )}
        </div>

        {sections.length > 0 && (
          <aside className="hidden w-52 shrink-0 lg:block">
            <nav aria-label="Jump to client" className="sticky top-6 flex flex-col gap-0.5">
              <p className="mb-1 px-2 font-mono text-micro text-ai-muted">jump to</p>
              {sections.map((section) => (
                <a
                  key={section.tag.id}
                  href={`#${anchorId(section.tag.id)}`}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-ui text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
                >
                  <Dot color={section.tag.color} />
                  <span className="min-w-0 flex-1 truncate">{section.tag.name}</span>
                  <span className="font-mono text-micro tabular-nums text-ai-muted">
                    {section.open.length}
                  </span>
                </a>
              ))}
            </nav>
          </aside>
        )}
      </div>
    </div>
  );
}

function Dot({ color }: { color: string | null }) {
  return (
    <span
      aria-hidden
      className="h-2 w-2 shrink-0 rounded-full"
      style={{ backgroundColor: tagAccent(color) }}
    />
  );
}

function ClientSection({ section }: { section: OutlineSection }) {
  const [showDone, setShowDone] = useState(false);
  return (
    <section id={anchorId(section.tag.id)} className="scroll-mt-6">
      <div className="mb-2 flex items-baseline gap-2.5 border-b border-border/70 pb-1.5">
        <Dot color={section.tag.color} />
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground">
          {section.tag.name}
        </h2>
        <span className="ml-auto font-mono text-micro tabular-nums text-ai-muted">
          {section.open.length} open · {section.done.length} done
        </span>
      </div>
      <ul className="flex flex-col">
        {section.open.map((item) => (
          <OutlineRow key={item.id} item={item} />
        ))}
      </ul>
      {section.done.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowDone((value) => !value)}
            className="mt-1 inline-flex h-9 items-center font-mono text-micro text-ai-muted hover:text-foreground sm:h-6"
          >
            {showDone ? "Hide done" : `Show ${section.done.length} done`}
          </button>
          {showDone && (
            <ul className="flex flex-col">
              {section.done.map((item) => (
                <OutlineRow key={item.id} item={item} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

const FLAG_TONE: Record<OutlineFlag["kind"], string> = {
  due: "text-ai-muted",
  untouched: "text-warning",
  question: "text-ai",
  dates: "text-ai-muted",
};

function OutlineRow({ item }: { item: OutlineItem }) {
  const queryClient = useQueryClient();
  const complete = useServerFn(setMessageCompletion);

  async function toggle() {
    try {
      await complete({ data: { id: item.id, completed: !item.isCompleted } });
    } catch {
      toast.error("Couldn't update that");
    }
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["stream"] });
  }

  return (
    <li className="group flex min-h-11 items-start gap-2.5 py-1 sm:min-h-0">
      {item.isTask || item.isCompleted ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={item.isCompleted}
          aria-label={`${item.isCompleted ? "Mark as not done" : "Mark done"}: ${item.content.slice(0, 60)}`}
          onClick={() => void toggle()}
          className={cn(
            "mt-[4px] inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border transition-colors max-sm:h-5 max-sm:w-5",
            item.isCompleted
              ? "border-primary bg-primary text-primary-foreground"
              : "border-muted-foreground/50 text-transparent hover:border-foreground hover:text-muted-foreground/60",
          )}
        >
          <Check className="h-2.5 w-2.5 [stroke-width:2.4]" />
        </button>
      ) : (
        // Same 15px column as a checkbox, so bullets and boxes line up.
        <span aria-hidden className="flex w-[15px] shrink-0 justify-center pt-[10px] max-sm:w-5">
          <span className="h-1 w-1 rounded-full bg-muted-foreground/60" />
        </span>
      )}
      <span
        className={cn(
          "min-w-0 flex-1 text-body-sm leading-relaxed text-foreground",
          item.isCompleted && "text-muted-foreground line-through",
        )}
      >
        <MaskedText text={item.content} />
      </span>
      {item.flags.length > 0 && (
        <span className="flex shrink-0 flex-col items-end gap-0.5 pt-1 sm:flex-row sm:gap-2">
          {item.flags.map((flag) => (
            <span
              key={flag.kind}
              // Plain string, not cn(): tailwind-merge would drop the size class.
              className={`whitespace-nowrap font-mono text-micro ${
                flag.kind === "due" && flag.overdue ? "text-destructive" : FLAG_TONE[flag.kind]
              }`}
            >
              {flag.label}
            </span>
          ))}
        </span>
      )}
    </li>
  );
}
