import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { getDesktop } from "@/lib/desktop";
import { organizeMessageFn, sendMessage } from "@/lib/flow.functions";
import { usePadAfterSave } from "@/lib/use-pad-sync";
import { textToHtml } from "@/lib/rich-text";
import { useIsTouch } from "@/lib/use-touch";
import { useGlobalShortcuts } from "@/lib/use-shortcuts";
import { VoiceButton, VOICE_EVENT } from "@/components/flow/voice-button";

const DRAFT_KEY = "flow:capture:draft";
const ACTIVE_NOTEPAD_KEY = "flow.activeNotepad";

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeDraft(text: string) {
  try {
    if (text) window.localStorage.setItem(DRAFT_KEY, text);
    else window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Without storage the draft still lives in memory until the app reloads.
  }
}

export const Route = createFileRoute("/capture")({
  ssr: false,
  // getSession, not getUser: it works offline, so the draft is never locked out.
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/auth", search: { next: "/capture" } });
  },
  head: () => ({ meta: [{ title: "Flow — capture a thought" }] }),
  component: CapturePage,
});

type Status = "idle" | "saving" | "saved" | "failed";

function CapturePage() {
  const send = useServerFn(sendMessage);
  const organize = useServerFn(organizeMessageFn);
  const updatePad = usePadAfterSave({ announce: false });
  const navigate = useNavigate();
  const isTouch = useIsTouch();
  const desktop = getDesktop();

  const [text, setText] = useState(() => readStorage(DRAFT_KEY) ?? "");
  const [status, setStatus] = useState<Status>("idle");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const savingRef = useRef(false);

  const focusInput = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, []);

  // The desktop window is reused, so every summon has to put the cursor back.
  useEffect(() => {
    focusInput();
    window.addEventListener("focus", focusInput);
    return () => window.removeEventListener("focus", focusInput);
  }, [focusInput]);

  function handleChange(next: string) {
    setText(next);
    writeDraft(next);
    if (status !== "saving") setStatus("idle");
  }

  async function save() {
    const trimmed = text.trim();
    if (!trimmed || savingRef.current) return;
    savingRef.current = true;
    setStatus("saving");
    try {
      const saved = await send({
        data: {
          html: textToHtml(trimmed),
          // The server checks ownership and falls back to the first notepad.
          notepadId: readStorage(ACTIVE_NOTEPAD_KEY),
        },
      });
      // Only clear once the server has it, so a failed send never loses the note.
      setText("");
      writeDraft("");
      setStatus("saved");
      // Tagging is optional: the thought is already saved, so failures stay quiet.
      void organize({ data: { id: saved.id } })
        .catch(() => undefined)
        .finally(() => updatePad(saved.id));
      if (desktop) {
        setStatus("idle");
        desktop.dismiss();
      } else {
        focusInput();
      }
    } catch {
      // An expired login can't be retried away; the draft is waiting after sign-in.
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        void navigate({ to: "/auth", search: { next: "/capture" } });
        return;
      }
      setStatus("failed");
      focusInput();
    } finally {
      savingRef.current = false;
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    // Phone keyboards have no Shift+Enter habit, so Return stays a new line there.
    if (isTouch) return;
    event.preventDefault();
    void save();
  }

  // The voice shortcut works here too, on whatever key it's set to.
  useGlobalShortcuts({ voice: () => window.dispatchEvent(new CustomEvent(VOICE_EVENT)) });

  const canSave = text.trim().length > 0 && status !== "saving";

  return (
    <main
      className="flex h-dvh flex-col bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
      onClick={(event) => {
        // iOS only opens the keyboard from a tap, so anywhere on the page counts.
        if (!(event.target as HTMLElement).closest("a,button")) focusInput();
      }}
    >
      <textarea
        ref={inputRef}
        autoFocus
        value={text}
        onChange={(event) => handleChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="What's on your mind?"
        aria-label="New thought"
        enterKeyHint={isTouch ? "enter" : "send"}
        className="min-h-0 w-full flex-1 resize-none bg-transparent px-5 py-4 text-[16px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground"
      />

      <footer className="flex items-center gap-3 border-t border-border px-4 py-2.5 text-xs text-muted-foreground [-webkit-app-region:drag]">
        <p className="min-w-0 flex-1 truncate" role="status" aria-live="polite">
          {status === "failed" ? (
            <span className="text-destructive">Couldn't save. Your note is still here.</span>
          ) : status === "saved" ? (
            "Saved to your stream"
          ) : isTouch ? null : (
            "Enter to save · Shift+Enter for a new line · Esc to close"
          )}
        </p>
        <div className="flex shrink-0 items-center gap-3 [-webkit-app-region:no-drag]">
          <VoiceButton
            onText={(spoken) => {
              handleChange(text.trim() ? `${text.trimEnd()} ${spoken}` : spoken);
              setTimeout(focusInput, 0);
            }}
          />
          {desktop ? (
            <button
              type="button"
              className="underline-offset-4 hover:text-foreground hover:underline"
              onClick={() => desktop.openStream()}
            >
              Open stream
            </button>
          ) : (
            <Link to="/stream" className="underline-offset-4 hover:text-foreground hover:underline">
              Open stream
            </Link>
          )}
          <Button size="sm" onClick={() => void save()} disabled={!canSave}>
            {status === "saving" ? "Saving…" : status === "failed" ? "Try again" : "Save"}
          </Button>
        </div>
      </footer>
    </main>
  );
}
