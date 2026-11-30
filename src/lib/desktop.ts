/**
 * The bridge exposed by electron/preload.cjs. It only exists inside the Flow
 * desktop app, so `null` means an ordinary browser or the installed phone app.
 */
export type FlowDesktop = {
  /** Hides the capture window and returns focus to the previous app. */
  dismiss: () => void;
  /** Opens the full stream in its own window. */
  openStream: () => void;
  /** Google sign-in runs in the system browser; see /desktop-auth. */
  openBrowserSignIn: () => void;
};

declare global {
  interface Window {
    flowDesktop?: FlowDesktop;
  }
}

export function getDesktop(): FlowDesktop | null {
  if (typeof window === "undefined") return null;
  return window.flowDesktop ?? null;
}

/** Places sign-in may return to. Anything else falls back to the stream. */
export type PostAuthPath = "/" | "/capture" | "/desktop-auth";

export function safePostAuthPath(value: unknown): PostAuthPath {
  return value === "/capture" || value === "/desktop-auth" ? value : "/";
}

/**
 * OAuth always comes back to the site root, so the destination is remembered
 * for this tab and picked up by the authenticated layout.
 */
const POST_AUTH_KEY = "flow:post-auth";

export function rememberPostAuthPath(path: PostAuthPath) {
  try {
    if (path === "/") window.sessionStorage.removeItem(POST_AUTH_KEY);
    else window.sessionStorage.setItem(POST_AUTH_KEY, path);
  } catch {
    // Storage can be blocked; sign-in then simply lands on the stream.
  }
}

export function takePostAuthPath(): PostAuthPath {
  try {
    const value = window.sessionStorage.getItem(POST_AUTH_KEY);
    window.sessionStorage.removeItem(POST_AUTH_KEY);
    return safePostAuthPath(value);
  } catch {
    return "/";
  }
}
