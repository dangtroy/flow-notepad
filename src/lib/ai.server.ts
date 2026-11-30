/**
 * One OpenAI-compatible chat call, used by tagging and note cleanup.
 *
 * Self-hosted: set AI_API_KEY (and optionally AI_BASE_URL / AI_MODEL). The
 * defaults point at Google's OpenAI-compatible Gemini endpoint, so a free
 * Google AI Studio key is all that is needed.
 *
 * Inside Lovable: with no AI_API_KEY, it falls back to the Lovable AI gateway
 * via LOVABLE_API_KEY, so the project keeps working in the Lovable editor.
 */

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
const DEFAULT_MODEL = "gemini-3.1-flash-lite";

const LOVABLE_GATEWAY = "https://ai.gateway.lovable.dev/v1";
const LOVABLE_MODEL = "google/gemini-3.1-flash-lite";

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

function resolveProvider() {
  const ownKey = process.env["AI_API_KEY"];
  if (ownKey) {
    return {
      url: `${(process.env["AI_BASE_URL"] || DEFAULT_BASE_URL).replace(/\/+$/, "")}/chat/completions`,
      key: ownKey,
      model: process.env["AI_MODEL"] || DEFAULT_MODEL,
    };
  }
  const lovableKey = process.env["LOVABLE_API_KEY"];
  if (lovableKey) {
    return { url: `${LOVABLE_GATEWAY}/chat/completions`, key: lovableKey, model: LOVABLE_MODEL };
  }
  return null;
}

const DEFAULT_SMART_MODEL = "gemini-3.6-flash";
const DEFAULT_EMBED_MODEL = "gemini-embedding-001";
export const EMBED_DIMENSIONS = 768;

export type ChatOptions = {
  /** "smart" uses AI_MODEL_SMART (a stronger model) and falls back to the base model. */
  tier?: "light" | "smart";
  /** Abort after this many milliseconds. */
  timeoutMs?: number;
};

async function callModel(
  provider: { url: string; key: string },
  model: string,
  messages: ChatMessage[],
  timeoutMs: number,
): Promise<string> {
  const response = await fetch(provider.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${provider.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`AI gateway error ${response.status}`);
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return payload.choices?.[0]?.message?.content ?? "";
}

/**
 * Returns the first choice's text, or throws when AI is unavailable or errors.
 * Model names change often (one has already been retired under us), so the
 * smart tier quietly falls back to the base model if its own call fails.
 */
export async function chatCompletion(
  messages: ChatMessage[],
  options: ChatOptions = {},
): Promise<string> {
  const provider = resolveProvider();
  if (!provider) throw new Error("AI is not configured");
  const timeoutMs = options.timeoutMs ?? 20_000;

  if (options.tier === "smart" && process.env["AI_API_KEY"]) {
    const smartModel = process.env["AI_MODEL_SMART"] || DEFAULT_SMART_MODEL;
    if (smartModel !== provider.model) {
      try {
        return await callModel(provider, smartModel, messages, timeoutMs);
      } catch (error) {
        console.warn(`[ai] ${smartModel} failed, using ${provider.model}:`, error);
      }
    }
  }
  return callModel(provider, provider.model, messages, timeoutMs);
}

/** Pulls the first JSON object out of a model reply, tolerating code fences. */
export function parseJsonObject(raw: string): unknown {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Embeds text for similarity search. Only available with your own key; the
 * vector is cut to EMBED_DIMENSIONS and re-normalised (the model is trained so
 * shorter prefixes still work).
 */
export async function embedText(text: string): Promise<number[] | null> {
  const key = process.env["AI_API_KEY"];
  if (!key) return null;
  const base = (process.env["AI_BASE_URL"] || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const model = process.env["AI_EMBED_MODEL"] || DEFAULT_EMBED_MODEL;
  const response = await fetch(`${base}/embeddings`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, input: text.slice(0, 8000), dimensions: EMBED_DIMENSIONS }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Embedding error ${response.status}`);
  const payload = (await response.json()) as { data?: Array<{ embedding?: number[] }> };
  const vector = payload.data?.[0]?.embedding;
  if (!vector?.length) return null;
  const cut = vector.slice(0, EMBED_DIMENSIONS);
  const norm = Math.sqrt(cut.reduce((sum, v) => sum + v * v, 0)) || 1;
  return cut.map((v) => v / norm);
}
