import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square, X } from "lucide-react";
import { toast } from "sonner";

import { transcribeVoiceNote } from "@/lib/voice.functions";
import {
  MAX_RECORDING_SECONDS,
  type Recorder,
  canRecord,
  startRecording,
} from "@/lib/voice-recorder";
import { cn } from "@/lib/utils";
import { IconTip } from "@/components/flow/icon-tip";

/** The "Record a voice note" shortcut sends this; the note box on screen answers. */
export const VOICE_EVENT = "flow:voice";

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Talk instead of typing: record, and the words land in the note box for you
 * to check before sending (Smart can split a long ramble into notes).
 */
export function VoiceButton({ onText }: { onText: (text: string) => void }) {
  const transcribe = useServerFn(transcribeVoiceNote);
  const [state, setState] = useState<"idle" | "recording" | "working">("idle");
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const recorder = useRef<Recorder | null>(null);
  const supported = canRecord();

  const finish = useCallback(async () => {
    const active = recorder.current;
    if (!active) return;
    recorder.current = null;
    setState("working");
    try {
      const recording = await active.stop();
      if (recording.seconds < 1) {
        setState("idle");
        return;
      }
      const { text } = await transcribe({
        data: { audio: recording.base64, mimeType: recording.mimeType },
      });
      if (!text) {
        toast("Didn't catch anything in that recording");
      } else {
        onText(text);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't turn that into text");
    } finally {
      setState("idle");
    }
  }, [onText, transcribe]);

  const cancel = useCallback(() => {
    recorder.current?.cancel();
    recorder.current = null;
    setState("idle");
  }, []);

  const start = useCallback(async () => {
    if (!supported) {
      toast.error("This browser can't record audio");
      return;
    }
    try {
      recorder.current = await startRecording();
      setSeconds(0);
      setState("recording");
    } catch (error) {
      const denied = error instanceof DOMException && error.name === "NotAllowedError";
      toast.error(
        denied
          ? "Flow needs microphone access. Allow it in your browser's site settings (or System Settings → Privacy → Microphone for the Mac app)."
          : "Couldn't start the microphone",
      );
    }
  }, [supported]);

  const toggle = useCallback(() => {
    if (state === "idle") void start();
    else if (state === "recording") void finish();
  }, [state, start, finish]);

  // The shortcut.
  useEffect(() => {
    window.addEventListener(VOICE_EVENT, toggle);
    return () => window.removeEventListener(VOICE_EVENT, toggle);
  }, [toggle]);

  // Timer, level meter, the 5-minute cap, and Esc to throw it away.
  useEffect(() => {
    if (state !== "recording") return;
    const startedAt = Date.now();
    const tick = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(elapsed);
      setLevel(recorder.current?.level() ?? 0);
      if (elapsed >= MAX_RECORDING_SECONDS) void finish();
    }, 120);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    };
    // Hiding the window (the ⌥Space pad) mid-recording keeps what was said.
    const onHide = () => {
      if (document.visibilityState === "hidden") void finish();
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(tick);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [state, finish, cancel]);

  // Leaving the page mid-recording releases the microphone.
  useEffect(() => () => recorder.current?.cancel(), []);

  if (!supported) return null;

  if (state === "recording") {
    return (
      <span className="ml-0.5 inline-flex h-7 items-center gap-1.5 rounded-md bg-destructive/10 pl-2 pr-0.5">
        <span className="relative inline-flex h-2 w-2">
          <span className="absolute inset-0 rounded-full bg-destructive/60 motion-safe:animate-ping" />
          <span className="relative h-2 w-2 rounded-full bg-destructive" />
        </span>
        <span className="font-mono text-micro tabular-nums text-foreground">{clock(seconds)}</span>
        <span aria-hidden className="h-1 w-10 overflow-hidden rounded-full bg-border">
          <span
            className="block h-full w-full origin-left rounded-full bg-destructive transition-transform duration-100 ease-linear"
            style={{ transform: `scaleX(${level.toFixed(2)})` }}
          />
        </span>
        <button
          type="button"
          onClick={() => void finish()}
          aria-label="Stop and transcribe"
          title="Stop and turn into text"
          className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-meta text-foreground hover:bg-elevated max-sm:h-8"
        >
          <Square className="h-3 w-3 fill-current" />
          Done
        </button>
        <button
          type="button"
          onClick={cancel}
          aria-label="Discard recording"
          title="Discard (Esc)"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-elevated hover:text-foreground max-sm:h-8 max-sm:w-8"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </span>
    );
  }

  return (
    <IconTip
      label={state === "working" ? "Turning your recording into text…" : "Record a voice note"}
      side="top"
    >
      <button
        type="button"
        onClick={toggle}
        disabled={state === "working"}
        aria-label={
          state === "working" ? "Turning your recording into text" : "Record a voice note"
        }
        className={cn(
          "inline-flex h-7 items-center justify-center gap-1.5 rounded-md text-muted-foreground transition-colors duration-150 hover:bg-elevated hover:text-foreground",
          state === "working" ? "px-2" : "w-7 max-sm:h-9 max-sm:w-9",
        )}
      >
        {state === "working" ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span className="font-mono text-micro">transcribing…</span>
          </>
        ) : (
          <Mic className="h-3.5 w-3.5" />
        )}
      </button>
    </IconTip>
  );
}
