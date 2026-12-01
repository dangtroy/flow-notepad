import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { PanelLeft, Search, Settings } from "lucide-react";

import { FlowLogo } from "@/components/flow/flow-logo";
import { NotepadSwitcher } from "@/components/flow/notepad-switcher";
import { useSettingsDialog } from "@/lib/use-settings-dialog";
import { cn } from "@/lib/utils";

const VIEWS = [
  { to: "/", label: "Today" },
  { to: "/pad", label: "Pad" },
  { to: "/clients", label: "Clients" },
  { to: "/stream", label: "Stream" },
] as const;

/** Any page with a note box listens for this; "N" sends it. */
export const FOCUS_COMPOSER_EVENT = "flow:focus-composer";

function isTyping(target: EventTarget | null) {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return (
    element.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName) ||
    Boolean(element.closest("[contenteditable='true'], [role='dialog']"))
  );
}

/** N focuses the note box from anywhere that isn't already a text field. */
function useComposerShortcut() {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "n" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target)) return;
      event.preventDefault();
      window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}

/**
 * The three views, search and settings. On Stream (phones) a menu button opens
 * the sidebar drawer.
 */
export function TopNav({
  onOpenSearch,
  onOpenDrawer,
}: {
  onOpenSearch: () => void;
  onOpenDrawer?: () => void;
}) {
  useComposerShortcut();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { openSettings } = useSettingsDialog();
  const onStream = pathname.startsWith("/stream");

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border/70 px-2 sm:h-12 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {onStream && onOpenDrawer && (
          <button
            type="button"
            onClick={onOpenDrawer}
            aria-label="Open sidebar"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-elevated hover:text-foreground md:hidden"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        )}
        {/* On Stream the sidebar already carries the logo. */}
        <Link
          to="/"
          aria-label="Today"
          className={cn("hidden shrink-0 sm:block", onStream && "md:hidden")}
        >
          <FlowLogo className="h-5" />
        </Link>
        {!onStream && (
          <div className="hidden min-w-0 md:block">
            <NotepadSwitcher />
          </div>
        )}
      </div>

      <nav
        aria-label="Views"
        className="flex shrink-0 items-center rounded-lg border border-border bg-surface/60 p-0.5"
      >
        {VIEWS.map((view) => {
          const active = view.to === "/" ? pathname === "/" : pathname.startsWith(view.to);
          return (
            <Link
              key={view.to}
              to={view.to}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex h-10 items-center rounded-md px-2.5 text-[13px] sm:px-3.5 transition-colors duration-150 sm:h-8",
                active
                  ? "bg-elevated text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {view.label}
            </Link>
          );
        })}
      </nav>

      <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Search (⌘K)"
          className="inline-flex h-11 items-center gap-2 rounded-lg px-3 text-[12.5px] text-muted-foreground hover:bg-elevated hover:text-foreground sm:h-8"
        >
          <Search className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
          <span className="hidden font-mono text-micro text-ai-muted lg:inline">⌘K</span>
        </button>
        <button
          type="button"
          onClick={() => openSettings()}
          aria-label="Settings"
          className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-elevated hover:text-foreground sm:inline-flex"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
