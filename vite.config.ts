// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    plugins: [
      VitePWA({
        strategies: "generateSW",
        // src/lib/pwa.ts decides when a new version takes over (never mid-typing).
        registerType: "prompt",
        // src/lib/pwa.ts is the only registrar, and it refuses preview/dev.
        injectRegister: null,
        devOptions: { enabled: false },
        filename: "sw.js",
        manifest: false,
        // Nitro serves the client from .output/public, not Vite's default dist/.
        outDir: ".output/public",
        workbox: {
          globDirectory: ".output/public",
          globPatterns: ["**/*.{js,css,png,svg,woff2}"],
          // Pages are server-rendered, so "/" is never precached; a fallback to it
          // would make the worker throw on install. Navigations use the
          // NetworkFirst rule below instead.
          navigateFallback: null,
          runtimeCaching: [
            {
              // HTML must never come from cache first, or a deploy goes stale.
              urlPattern: ({ request }) => request.mode === "navigate",
              // No timeout: a slow page load must not fall back to an old copy.
              // The cache is only for when you're offline.
              handler: "NetworkFirst",
              options: { cacheName: "flow-pages" },
            },
            {
              urlPattern: ({ url, request }) =>
                url.origin === self.location.origin &&
                (request.destination === "script" ||
                  request.destination === "style" ||
                  request.destination === "font" ||
                  request.destination === "image"),
              handler: "CacheFirst",
              options: {
                cacheName: "flow-assets",
                expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
          ],
        },
      }),
    ],
  },
});
