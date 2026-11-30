import { chatCompletion } from "./ai.server";
/**
 * AI writing cleanup: light-touch grammar/spelling/punctuation repair that keeps
 * the user's own voice. Deliberately separate from organize.server.ts — cleanup
 * never touches tags, and tagging never touches the text.
 */

const SYSTEM_PROMPT = [
  "You proofread one short personal note. This is the composer's Light mode: fix mechanics only. You never rewrite, rephrase, add or remove content.",
  "",
  "You MAY change only:",
  "- Spelling and obvious typos.",
  "- Capitalization, including proper nouns (e.g. 'shiphero' -> 'ShipHero', 'kyle' -> 'Kyle', 'friday' -> 'Friday').",
  "- Punctuation: full stops, commas, apostrophes in contractions, question marks.",
  "- Spacing.",
  "- List formatting: lines that are clearly a list get consistent '- ' bullets or numbers.",
  "",
  "You must NOT:",
  "- Swap, add or remove words (no 'because' -> 'since'), merge or split sentences differently than punctuation requires, or change the order of anything.",
  "- Add information, guess, summarize, expand shorthand, or soften slang and profanity.",
  "- Touch URLs, email addresses, codes, order numbers, amounts or anything inside backticks.",
  "",
  "If the note was pasted from somewhere else (an email, meeting notes, a document), fix only obvious typos and spacing.",
  "",
  "Examples:",
  "'need to send kyle the updated numbers before friday' -> 'Need to send Kyle the updated numbers before Friday.'",
  "'need to check this with kyle not sure if he already did it' -> 'Need to check this with Kyle, not sure if he already did it.'",
  "'shiphero inventory is fucked again lol' -> 'ShipHero inventory is fucked again lol.'",
  "'todo\nemail eli\ncheck #GMR82535' -> 'Todo\n- Email Eli\n- Check #GMR82535'",
  "",
  "Return ONLY the corrected note text with no quotes, labels or commentary.",
].join("\n");

/** Returns the cleaned plain text for a note, or throws when the AI is unavailable. */
export async function cleanUpText(text: string): Promise<string> {
  const raw = await chatCompletion([
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: text },
  ]);
  const cleaned = raw.trim();
  if (!cleaned) throw new Error("Cleanup returned nothing");
  return cleaned;
}
