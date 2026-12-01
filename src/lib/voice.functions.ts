import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { MAX_AUDIO_BYTES, transcribeAudio } from "./ai.server";

const MIME_TYPES = new Set([
  "audio/wav",
  "audio/mp3",
  "audio/mpeg",
  "audio/ogg",
  "audio/aac",
  "audio/flac",
]);

/** A voice note in, its text out. The text goes back into the note box for you to check and send. */
export const transcribeVoiceNote = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { audio: string; mimeType: string }) => {
    if (typeof input?.audio !== "string" || !input.audio) throw new Error("No recording");
    if (!MIME_TYPES.has(input.mimeType)) throw new Error("Unsupported recording format");
    // Base64 is 4 characters per 3 bytes.
    if ((input.audio.length * 3) / 4 > MAX_AUDIO_BYTES)
      throw new Error("That recording is too long");
    return { audio: input.audio, mimeType: input.mimeType };
  })
  .handler(async ({ data }) => ({ text: await transcribeAudio(data.audio, data.mimeType) }));
