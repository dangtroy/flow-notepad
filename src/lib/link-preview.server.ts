/**
 * Reads a page's title, description, image and site name from its HTML head,
 * the same tags chat apps use for link cards. Only http(s), a short timeout,
 * and at most the first 256 KB are read, so a slow or huge page can't stall
 * the Worker.
 */
export type LinkPreview = {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string;
  /** The site's own icon, read from its page head; null when it has none. */
  favicon: string | null;
};

const MAX_BYTES = 1024 * 1024;

/** Video sites bury their tags deep in huge pages but offer a tiny oEmbed API. */
const OEMBED: Array<{ match: RegExp; endpoint: string; siteName: string }> = [
  {
    match: /^(www\.|m\.)?(youtube\.com|youtu\.be)$/i,
    endpoint: "https://www.youtube.com/oembed?format=json&url=",
    siteName: "YouTube",
  },
  {
    match: /^(www\.)?vimeo\.com$/i,
    endpoint: "https://vimeo.com/api/oembed.json?url=",
    siteName: "Vimeo",
  },
];

async function fetchOEmbed(url: URL): Promise<LinkPreview | null> {
  const provider = OEMBED.find((entry) => entry.match.test(url.hostname));
  if (!provider) return null;
  try {
    const response = await fetch(provider.endpoint + encodeURIComponent(url.toString()), {
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    if (!data.title) return null;
    return {
      url: url.toString(),
      title: data.title.slice(0, 200),
      description: data.author_name ? data.author_name.slice(0, 120) : null,
      image: data.thumbnail_url?.startsWith("https:") ? data.thumbnail_url : null,
      siteName: provider.siteName,
      favicon: `https://${url.hostname}/favicon.ico`,
    };
  } catch {
    return null;
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .trim();
}

function metaContent(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(
        `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`,
        "i",
      ),
      new RegExp(
        `<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`,
        "i",
      ),
    ];
    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match?.[1]) return decodeEntities(match[1]);
    }
  }
  return null;
}

async function readHead(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let html = "";
  let bytes = 0;
  while (bytes < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    bytes += value.byteLength;
    html += decoder.decode(value, { stream: true });
    if (/<\/head>/i.test(html)) break;
  }
  void reader.cancel().catch(() => {});
  return html;
}

export async function fetchLinkPreview(rawUrl: string): Promise<LinkPreview | null> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const embedded = await fetchOEmbed(url);
  if (embedded) return embedded;

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      redirect: "follow",
      signal: AbortSignal.timeout(4000),
      headers: {
        // Many sites only serve their preview tags to link-preview bots.
        "User-Agent": "Mozilla/5.0 (compatible; FlowLinkPreview/1.0)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
  } catch {
    return null;
  }
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("html")) {
    void response.body?.cancel().catch(() => {});
    return null;
  }

  const html = await readHead(response);
  const finalUrl = new URL(response.url || url.toString());
  const title =
    metaContent(html, ["og:title", "twitter:title"]) ??
    (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]
      ? decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)![1]!)
      : null);
  const description = metaContent(html, ["og:description", "twitter:description", "description"]);
  let image = metaContent(html, ["og:image", "og:image:url", "twitter:image"]);
  if (image) {
    try {
      image = new URL(image, finalUrl).toString();
      if (!image.startsWith("https:")) image = null;
    } catch {
      image = null;
    }
  }
  const siteName = metaContent(html, ["og:site_name"]) ?? finalUrl.hostname.replace(/^www\./, "");
  const iconHref =
    html.match(/<link[^>]+rel=["'](?:shortcut )?icon["'][^>]*href=["']([^"']+)["']/i)?.[1] ??
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["'](?:shortcut )?icon["']/i)?.[1] ??
    "/favicon.ico";
  let favicon: string | null = null;
  try {
    favicon = new URL(decodeEntities(iconHref), finalUrl).toString();
    if (!favicon.startsWith("https:")) favicon = null;
  } catch {
    favicon = null;
  }

  // A sign-in wall or an empty page isn't worth a card.
  const hasPreviewTags = Boolean(metaContent(html, ["og:title", "twitter:title"]) || image);
  if (!hasPreviewTags || !title) return null;

  return {
    url: url.toString(),
    title: title.slice(0, 200),
    description: description ? description.slice(0, 300) : null,
    image,
    siteName: siteName.slice(0, 80),
    favicon,
  };
}
