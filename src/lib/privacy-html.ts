import { splitPii } from "./privacy";

/**
 * Masks addresses and phone numbers inside a note's HTML: each becomes a small
 * "address saved" / "phone saved" button holding the original text, revealed
 * on tap (see revealPiiClick). Browser only; uses DOMParser.
 */
export function maskPiiHtml(html: string): string {
  if (typeof DOMParser === "undefined" || !/\d/.test(html)) return html;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return html;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.parentElement?.closest("a, code, pre")) nodes.push(node);
  }
  let changed = false;
  for (const node of nodes) {
    const segments = splitPii(node.data);
    if (!segments.some((s) => s.kind)) continue;
    changed = true;
    const fragment = doc.createDocumentFragment();
    for (const segment of segments) {
      if (!segment.kind) {
        fragment.append(doc.createTextNode(segment.text));
        continue;
      }
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "flow-pii";
      button.dataset["reveal"] = segment.text;
      button.title = "Tap to show";
      button.textContent = segment.kind === "address" ? "address saved" : "phone saved";
      fragment.append(button);
    }
    node.replaceWith(fragment);
  }
  return changed ? root.innerHTML : html;
}

/** Click handler for a container of masked HTML: swaps a tapped mask for its text. */
export function revealPiiClick(event: { target: EventTarget | null; stopPropagation: () => void }) {
  const target = (event.target as HTMLElement | null)?.closest?.(
    "button.flow-pii",
  ) as HTMLButtonElement | null;
  if (!target?.dataset["reveal"]) return;
  event.stopPropagation();
  target.replaceWith(document.createTextNode(target.dataset["reveal"]));
}
