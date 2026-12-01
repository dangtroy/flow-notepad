/**
 * The only place a service worker is ever registered. Preview and dev contexts
 * refuse registration outright — a worker there would serve stale HTML back to
 * the editor — and `?sw=off` is the escape hatch for an already-installed app.
 */
const SW_URL = "/sw.js";

function blocked(): boolean {
  if (!import.meta.env.PROD) return true;
  if (typeof window === "undefined") return true;
  if (window.top !== window.self) return true;

  const host = window.location.hostname;
  if (host.startsWith("id-preview--") || host.startsWith("preview--")) return true;
  if (host === "lovableproject.com" || host.endsWith(".lovableproject.com")) return true;
  if (host === "lovableproject-dev.com" || host.endsWith(".lovableproject-dev.com")) return true;
  if (host === "beta.lovable.dev" || host.endsWith(".beta.lovable.dev")) return true;
  if (new URLSearchParams(window.location.search).has("sw")) {
    return new URLSearchParams(window.location.search).get("sw") === "off";
  }
  return false;
}

async function unregisterOwn() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.allSettled(
    registrations
      .filter((registration) => {
        const url = registration.active?.scriptURL ?? registration.installing?.scriptURL ?? "";
        return url.endsWith(SW_URL);
      })
      .map((registration) => registration.unregister()),
  );
}

const UPDATED_FLAG = "flow:just-updated";
const CHECK_EVERY_MS = 10 * 60_000;

/** True when reloading now could lose something: typing in a box, or a dialog open (Ask Flow, Settings). */
function busy(): boolean {
  if (document.querySelector("[role='dialog']")) return true;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  if (["INPUT", "TEXTAREA"].includes(active.tagName)) {
    return Boolean((active as HTMLInputElement).value.trim());
  }
  return active.isContentEditable && Boolean(active.textContent?.trim());
}

/**
 * New releases install in the background. Flow switches to them by itself at
 * a safe moment: right away if you're away from the tab or not typing,
 * otherwise the next time you leave the tab, or when you tap Reload.
 */
export function registerServiceWorker() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (blocked()) {
    void unregisterOwn();
    return;
  }

  if (sessionStorage.getItem(UPDATED_FLAG)) {
    sessionStorage.removeItem(UPDATED_FLAG);
    void import("sonner").then(({ toast }) => toast("Flow updated to the latest version"));
  }

  void import("virtual:pwa-register").then(({ registerSW }) => {
    let applied = false;
    const apply = () => {
      if (applied) return;
      applied = true;
      sessionStorage.setItem(UPDATED_FLAG, "1");
      void updateSW(true);
    };

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        if (document.visibilityState === "hidden" || !busy()) {
          apply();
          return;
        }
        // In the middle of something: wait until the tab is left, or let the person choose.
        const onHide = () => {
          if (document.visibilityState === "hidden") apply();
        };
        document.addEventListener("visibilitychange", onHide);
        void import("sonner").then(({ toast }) =>
          toast("A new version of Flow is ready", {
            duration: Infinity,
            action: { label: "Reload", onClick: apply },
          }),
        );
      },
      onRegisteredSW(_url, registration) {
        if (!registration) return;
        // Look for a new release regularly and whenever you come back to Flow.
        const check = () => {
          if (navigator.onLine) void registration.update().catch(() => undefined);
        };
        setInterval(check, CHECK_EVERY_MS);
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") check();
        });
        window.addEventListener("focus", check);
      },
    });
  });
}
