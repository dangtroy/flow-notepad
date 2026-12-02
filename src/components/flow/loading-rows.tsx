import { useEffect, useState } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** True only after `ms`: a fast load never flashes a placeholder. */
export function useDelayed(active: boolean, ms = 150) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), ms);
    return () => window.clearTimeout(timer);
  }, [active, ms]);
  return shown;
}

const WIDTHS = ["w-[72%]", "w-[58%]", "w-[84%]", "w-[46%]", "w-[66%]"];

/**
 * Placeholder rows shaped like the real list, shown while it loads.
 * `marker` leaves room for a checkbox or dot column.
 */
export function LoadingRows({
  rows = 4,
  marker = false,
  meta = false,
  className,
}: {
  rows?: number;
  marker?: boolean;
  meta?: boolean;
  className?: string;
}) {
  const shown = useDelayed(true);
  return (
    <div
      role="status"
      aria-label="Loading"
      className={cn("flex flex-col gap-3 py-1", !shown && "invisible", className)}
    >
      {WIDTHS.slice(0, rows).map((width) => (
        <div key={width} className="flex items-center gap-2.5">
          {marker && <Skeleton className="size-[15px] shrink-0 rounded-sm" />}
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className={cn("h-3.5", width)} />
            {meta && <Skeleton className="h-2.5 w-24" />}
          </div>
        </div>
      ))}
    </div>
  );
}
