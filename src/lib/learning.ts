/**
 * How Flow learns from corrections: retrieval and rules, no model training.
 * Pure functions over logged feedback, so each rule is unit-tested.
 */

const STOP = new Set(
  "the a an and or but for with to of in on at by from about into over after before this that these those is are was were be been being have has had do does did need needs will would should could can just also then than so if not no yes it its i me my we our you your they them their he she him her his hers there here what when where who why how get got make made send sent check".split(
    " ",
  ),
);

function words(text: string): string[] {
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}'&.-]*/gu) ?? [];
}

/** Small edit distance, for "fwfg" vs "FWFG" vs "Fwfg" style corrections. */
export function editDistance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const row = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const temp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (x[i - 1] === y[j - 1] ? 0 : 1));
      prev = temp;
    }
  }
  return row[y.length]!;
}

export type GlossaryCandidate = { term: string; expansion: string };

/**
 * When the user corrects what the AI wrote ("Fwfg" -> "FWFG", "Ely" -> "Eli"),
 * the corrected spelling becomes a glossary entry. Words are aligned by
 * position; only near-identical words count (a respelling, not a rewrite).
 */
export function glossaryFromEdits(edits: Array<{ ai: string; user: string }>): GlossaryCandidate[] {
  const found = new Map<string, GlossaryCandidate>();
  for (const { ai, user } of edits) {
    const a = words(ai);
    const b = words(user);
    if (!a.length || a.length !== b.length) continue;
    for (let i = 0; i < a.length; i++) {
      const from = a[i]!;
      const to = b[i]!;
      if (from === to || to.length < 2) continue;
      const distance = editDistance(from, to);
      if (
        distance > Math.max(1, Math.floor(to.length / 4)) &&
        from.toLowerCase() !== to.toLowerCase()
      )
        continue;
      found.set(from.toLowerCase(), { term: from.toLowerCase(), expansion: to });
    }
  }
  return [...found.values()];
}

/**
 * Words the user keeps using for a client, learned from notes they tagged
 * with it by hand: a word must appear in at least `minNotes` of that client's
 * notes and in under 25% of the user's other notes. ("corb" for CORB Lund.)
 */
export function aliasCandidates(
  clientName: string,
  clientNotes: string[],
  otherNotes: string[],
  minNotes = 2,
): string[] {
  // Only the full name is excluded: a part of it ("corb" for CORB Lund) is
  // exactly the shorthand worth learning.
  const fullName = clientName.trim().toLowerCase();
  const nameWords = new Set(words(clientName).length === 1 ? [fullName] : []);
  const inClient = new Map<string, number>();
  for (const note of clientNotes) {
    for (const word of new Set(words(note).map((w) => w.toLowerCase()))) {
      if (word.length < 3 || STOP.has(word) || nameWords.has(word) || /^\d+$/.test(word)) continue;
      inClient.set(word, (inClient.get(word) ?? 0) + 1);
    }
  }
  const otherCount = Math.max(1, otherNotes.length);
  const otherSets = otherNotes.map((note) => new Set(words(note).map((w) => w.toLowerCase())));
  return [...inClient.entries()]
    .filter(([, count]) => count >= minNotes)
    .filter(([word]) => otherSets.filter((set) => set.has(word)).length / otherCount < 0.25)
    .sort((a, b) => b[1] - a[1])
    .map(([word]) => word)
    .slice(0, 5);
}

/**
 * People who come up with a client: capitalised words (not at the start of a
 * sentence, not the client's own name) seen in at least two of its notes.
 */
export function peopleCandidates(
  clientName: string,
  clientNotes: string[],
  minNotes = 2,
): string[] {
  const exclude = new Set(words(clientName).map((w) => w.toLowerCase()));
  const counts = new Map<string, number>();
  for (const note of clientNotes) {
    const seen = new Set<string>();
    for (const sentence of note.split(/[.!?\n]+/)) {
      const tokens = words(sentence.trim());
      tokens.slice(1).forEach((token) => {
        if (
          /^\p{Lu}\p{Ll}{2,}$/u.test(token) &&
          !exclude.has(token.toLowerCase()) &&
          !STOP.has(token.toLowerCase())
        ) {
          seen.add(token);
        }
      });
    }
    for (const name of seen) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= minNotes)
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)
    .slice(0, 6);
}

/** Typical days between a client's notes: the median gap. */
export function cadenceDays(createdAt: string[]): number | null {
  const times = createdAt.map((iso) => new Date(iso).getTime()).sort((a, b) => a - b);
  if (times.length < 4) return null;
  const gaps = times.slice(1).map((t, i) => (t - times[i]!) / 86_400_000);
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)]!;
  return Math.max(1, Math.round(median));
}

/**
 * Dismissed nudges teach Flow what not to nag about. Three dismissals of
 * "lingering" for one client doubles its patience (to at most 90 days); three
 * of any kind overall pauses that kind for 30 days.
 */
export function nudgeAdjustments(
  dismissals: Array<{ kind: string; tagId: string | null }>,
  currentLinger: Map<string, number>,
): { linger: Map<string, number>; pauseKinds: string[] } {
  const byClient = new Map<string, number>();
  const byKind = new Map<string, number>();
  for (const d of dismissals) {
    byKind.set(d.kind, (byKind.get(d.kind) ?? 0) + 1);
    if (d.kind === "lingering" && d.tagId) byClient.set(d.tagId, (byClient.get(d.tagId) ?? 0) + 1);
  }
  const linger = new Map<string, number>();
  for (const [tagId, count] of byClient) {
    if (count >= 3) linger.set(tagId, Math.min(90, (currentLinger.get(tagId) ?? 14) * 2));
  }
  const pauseKinds = [...byKind.entries()].filter(([, n]) => n >= 3).map(([kind]) => kind);
  return { linger, pauseKinds };
}
