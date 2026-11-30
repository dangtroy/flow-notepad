/**
 * In a dark theme a screenshot of an email or document is a white slab. When
 * an image in a note is mostly white, it gets the `flow-img-inverted` class:
 * brightness inverted, colours kept, so it reads as a dark inset block.
 * Images from other sites can't be measured (the browser forbids reading
 * their pixels), so they're left as they are.
 */
const checked = new WeakSet<HTMLImageElement>();

function measure(img: HTMLImageElement) {
  if (checked.has(img)) return;
  checked.add(img);
  if (!document.documentElement.classList.contains("dark")) return;
  try {
    const size = 24;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    context.drawImage(img, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);
    let light = 0;
    let total = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! < 16) continue;
      total += 1;
      const luminance = (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) / 255;
      if (luminance > 0.82) light += 1;
    }
    if (total > 0 && light / total > 0.6) img.classList.add("flow-img-inverted");
  } catch {
    // Cross-origin image: pixels can't be read, leave it alone.
  }
}

export function darkenBrightImages(container: HTMLElement) {
  for (const img of container.querySelectorAll<HTMLImageElement>(".flow-prose img")) {
    if (img.closest(".flow-link-card")) continue;
    if (img.complete && img.naturalWidth) measure(img);
    else img.addEventListener("load", () => measure(img), { once: true });
  }
}
