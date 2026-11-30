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

/** Returns the first choice's text, or throws when AI is unavailable or errors. */
export async function chatCompletion(messages: ChatMessage[]): Promise<string> {
  const provider = resolveProvider();
  if (!provider) throw new Error("AI is not configured");

  const response = await fetch(provider.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${provider.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: provider.model, messages }),
  });

  if (!response.ok) throw new Error(`AI gateway error ${response.status}`);

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return payload.choices?.[0]?.message?.content ?? "";
}
