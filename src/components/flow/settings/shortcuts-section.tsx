import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  SHORTCUT_ACTIONS,
  type ShortcutGroup,
  findConflict,
  formatBinding,
  normalizeBinding,
  strokeFromEvent,
} from "@/lib/shortcuts";
import { isMac, pauseShortcuts, useShortcutBindings } from "@/lib/use-shortcuts";
import { cn } from "@/lib/utils";

const GROUPS: ShortcutGroup[] = ["Write & ask", "Go to", "Pad", "App"];

/** The key sheet and the place to change it: click a key, press the new one. */
export function ShortcutsSection() {
  const { bindings, setBinding, resetBinding, resetAll } = useShortcutBindings();
  const [recording, setRecording] = useState<string | null>(null);
  const mac = useMemo(() => isMac(), []);
  const labels = Object.fromEntries(SHORTCUT_ACTIONS.map((a) => [a.id, a.label]));

  function save(id: string, binding: string) {
    const conflict = findConflict(bindings, binding, id);
    if (conflict) {
      // The other action gives up the key rather than silently clashing.
      setBinding(conflict, "");
      toast(`${labels[conflict]} no longer has a shortcut`, {
        action: { label: "Undo", onClick: () => resetBinding(conflict) },
      });
    }
    setBinding(id, binding);
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[13px] text-muted-foreground">
        Click a shortcut, then press the keys you want. Two keys in a row (like G then P) work too.
        Letters on their own only work when you're not typing in a box.
      </p>

      {GROUPS.map((group) => (
        <section key={group} className="flex flex-col">
          <h3 className="pb-1 font-mono text-micro text-ai-muted">{group}</h3>
          <div className="flex flex-col divide-y divide-border/50">
            {SHORTCUT_ACTIONS.filter((a) => a.group === group).map((action) => {
              const binding = bindings[action.id] ?? "";
              const changed = binding !== normalizeBinding(action.defaultBinding);
              return (
                <div key={action.id} className="flex min-h-11 items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1 text-[13.5px] text-foreground">
                    {action.label}
                  </span>
                  {recording === action.id ? (
                    <KeyRecorder
                      mac={mac}
                      onDone={(value) => {
                        setRecording(null);
                        if (value !== null) save(action.id, value);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setRecording(action.id)}
                      aria-label={`Change shortcut for ${action.label}`}
                      className="rounded-md px-1.5 py-1 transition-colors hover:bg-elevated"
                    >
                      {binding ? (
                        <Keys binding={binding} mac={mac} />
                      ) : (
                        <span className="font-mono text-micro text-ai-muted">off</span>
                      )}
                    </button>
                  )}
                  <span className="w-12 text-right">
                    {changed && recording !== action.id && (
                      <button
                        type="button"
                        onClick={() => resetBinding(action.id)}
                        className="font-mono text-micro text-ai-muted hover:text-foreground"
                      >
                        reset
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <section className="flex flex-col">
        <h3 className="pb-1 font-mono text-micro text-ai-muted">Mac app</h3>
        <div className="flex min-h-11 items-center gap-3 py-1.5">
          <span className="flex-1 text-[13.5px] text-foreground">Quick capture from anywhere</span>
          <Keys binding="alt+space" mac={mac} />
          <span className="w-12" />
        </div>
      </section>

      <button
        type="button"
        onClick={resetAll}
        className="self-start font-mono text-micro text-ai-muted hover:text-foreground"
      >
        reset all shortcuts
      </button>
    </div>
  );
}

export function Keys({ binding, mac }: { binding: string; mac: boolean }) {
  const strokes = formatBinding(binding, mac);
  return (
    <span className="inline-flex items-center gap-1">
      {strokes.map((stroke, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span className="font-mono text-micro text-ai-muted">then</span>}
          {stroke.map((key, j) => (
            <kbd
              key={j}
              className="inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-border bg-surface px-1.5 font-mono text-[11px] text-foreground"
            >
              {key}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

/**
 * Listens for the next shortcut. A ⌘/⌥ press finishes at once; a plain key
 * waits a moment for an optional second key. Esc cancels; Backspace turns it off.
 */
function KeyRecorder({ mac, onDone }: { mac: boolean; onDone: (binding: string | null) => void }) {
  const [strokes, setStrokes] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    pauseShortcuts(true);
    const taken: string[] = [];
    function finish(value: string | null) {
      if (timer.current) clearTimeout(timer.current);
      doneRef.current(value);
    }
    function onKeyDown(event: KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") return finish(null);
      if ((event.key === "Backspace" || event.key === "Delete") && !taken.length) return finish("");
      const stroke = strokeFromEvent(event);
      if (!stroke) return;
      taken.push(stroke);
      setStrokes([...taken]);
      const hasModifier = /(^|\+)(mod|alt)\+/.test(stroke);
      if (hasModifier || taken.length === 2) return finish(taken.join(" "));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => finish(taken.join(" ")), 900);
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      pauseShortcuts(false);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <span
      className={cn(
        "inline-flex min-h-8 items-center gap-2 rounded-md border border-primary/60 bg-primary/10 px-2 py-1",
      )}
    >
      {strokes.length ? (
        <Keys binding={strokes.join(" ")} mac={mac} />
      ) : (
        <span className="font-mono text-micro text-ai">press keys… (esc cancels, ⌫ turns off)</span>
      )}
    </span>
  );
}
