import { cn } from "@/lib/utils";

/** One input style for every field in Settings — quiet, bordered, 13px. */
export const fieldClass =
  "w-full rounded-md border border-border bg-transparent px-2.5 py-1.5 text-ui leading-relaxed text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25";

/** A labelled field: tiny sentence-case label, control underneath. */
export function SettingsField({
  label,
  children,
  className,
  group = false,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
  /** Wraps several controls (chips, swatches): a plain group, not a <label>. */
  group?: boolean;
}) {
  if (group) {
    return (
      <div role="group" aria-label={label} className={cn("flex flex-col gap-1.5", className)}>
        <span className="text-micro font-medium text-muted-foreground">{label}</span>
        {children}
      </div>
    );
  }
  return (
    // A real <label>: clicking the words focuses the field, and screen readers name it.
    <label className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-micro font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** The one-paragraph explanation under a section title. */
export function SettingsHint({ children }: { children: React.ReactNode }) {
  return <p className="text-ui leading-relaxed text-muted-foreground">{children}</p>;
}

/** A settings row: label on the left, control on the right, wraps on mobile. */
export function SettingsRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-1">
      <div className="min-w-0">
        <p className="truncate text-ui text-foreground">{label}</p>
        {description && <p className="text-micro text-muted-foreground">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Segmented choices: the only control shape used for enum settings. */
export function SettingsChoices<T extends string>({
  value,
  options,
  onSelect,
}: {
  value: T;
  options: Array<{ label: string; value: T }>;
  onSelect: (value: T) => void;
}) {
  return (
    <div className="inline-flex flex-wrap items-center gap-0.5 rounded-md bg-elevated p-0.5">
      {options.map((option) => (
        <button
          key={option.label}
          type="button"
          onClick={() => onSelect(option.value)}
          aria-pressed={option.value === value}
          className={cn(
            "rounded-[5px] px-2.5 py-1 text-meta transition-colors",
            option.value === value
              ? "bg-surface text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
