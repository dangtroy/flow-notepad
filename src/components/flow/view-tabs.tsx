import { cn } from "@/lib/utils";

export type ViewTab<T extends string> = { value: T; label: string; count?: number };

/**
 * A quiet two-way switch at the top of Tasks (To do / Reminders) and Saved
 * (Pinned / References): one place in the sidebar, two kinds of item inside.
 */
export function ViewTabs<T extends string>({
  tabs,
  active,
  onSelect,
}: {
  tabs: Array<ViewTab<T>>;
  active: T;
  onSelect: (value: T) => void;
}) {
  return (
    <div
      role="tablist"
      className="mb-6 inline-flex self-start rounded-lg border border-border bg-surface/60 p-0.5"
    >
      {tabs.map((tab) => {
        const selected = tab.value === active;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(tab.value)}
            className={cn(
              "inline-flex h-7 items-center gap-2 rounded-md px-3 text-[12.5px] transition-colors duration-150",
              selected
                ? "bg-elevated text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
            {typeof tab.count === "number" && (
              <span className="font-mono text-micro tabular-nums text-ai-muted">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
