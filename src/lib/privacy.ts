/**
 * Customer details (street addresses, phone numbers) stay out of list views:
 * they render as "address saved" / "phone saved" and reveal on tap. Regex
 * based, so it errs toward masking clear patterns only.
 */

export type PiiKind = "address" | "phone";
export type PiiSegment = { text: string; kind?: PiiKind };

const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;

// "1234 Main St", "55 W 3rd Avenue Apt 4", optionally followed by city/state/zip.
const STREET =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Za-z0-9.'-]+\s){0,4}(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway|ter|terrace|cir|circle)\b\.?(?:,?\s*(?:apt|unit|suite|ste|#)\s*[\w-]+)?(?:,\s*[A-Za-z .'-]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/gi;

export function splitPii(text: string): PiiSegment[] {
  const matches: Array<{ start: number; end: number; kind: PiiKind }> = [];
  for (const [pattern, kind] of [
    [STREET, "address"],
    [PHONE, "phone"],
  ] as const) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text))) {
      const start = match.index;
      const end = start + match[0].length;
      if (!matches.some((m) => start < m.end && end > m.start)) matches.push({ start, end, kind });
    }
  }
  matches.sort((a, b) => a.start - b.start);
  const segments: PiiSegment[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start > cursor) segments.push({ text: text.slice(cursor, match.start) });
    segments.push({ text: text.slice(match.start, match.end), kind: match.kind });
    cursor = match.end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor) });
  return segments;
}

export function hasPii(text: string): boolean {
  return splitPii(text).some((segment) => segment.kind);
}
