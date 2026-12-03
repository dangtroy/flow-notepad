import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { useEffect, useState, type ReactNode } from "react";

import { cacheOptions } from "@/lib/query-cache";
import { TooltipProvider } from "@/components/ui/tooltip";

import { registerServiceWorker } from "@/lib/pwa";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { Toaster } from "@/components/ui/sonner";
import { useAppearance } from "@/lib/use-appearance";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      // The browser and status bar match the app's own background.
      { name: "theme-color", media: "(prefers-color-scheme: dark)", content: "#262624" },
      { name: "theme-color", media: "(prefers-color-scheme: light)", content: "#262624" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Flow" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },

      {
        name: "viewport",
        content:
          "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
      },

      { title: "Flow — one continuous stream of your thoughts" },
      {
        name: "description",
        content:
          "Flow is one permanent conversation with yourself: send a thought, it's saved forever and organized quietly in the background.",
      },
      { property: "og:title", content: "Flow — one continuous stream of your thoughts" },
      {
        property: "og:description",
        content:
          "Flow is one permanent conversation with yourself: send a thought, it's saved forever and organized quietly in the background.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Flow — one continuous stream of your thoughts" },
      {
        name: "twitter:description",
        content:
          "Flow is one permanent conversation with yourself: send a thought, it's saved forever and organized quietly in the background.",
      },
      {
        property: "og:image",
        content:
          "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/30e46db0c04437f61198be6e53f97138/id-preview-f7d81723--fdda4b7c-8623-4d0f-bf27-869db381ca1b.lovable.app-1786995041755.png",
      },
      {
        name: "twitter:image",
        content:
          "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/30e46db0c04437f61198be6e53f97138/id-preview-f7d81723--fdda4b7c-8623-4d0f-bf27-869db381ca1b.lovable.app-1786995041755.png",
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..600&family=Newsreader:opsz,wght@6..72,400..500&display=swap",
      },
      { rel: "icon", href: "/favicon.png", type: "image/png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/app-icon-192.png" },
    ],
  }),

  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  // Applies the saved appearance (theme, accent, rhythm) once after hydration.
  useAppearance();
  // Installed app: register the worker once, and never inside the editor.
  useEffect(() => {
    registerServiceWorker();
  }, []);

  // The last copy saved on this device (browser only), shown before fresh data arrives.
  const [persistOptions] = useState(cacheOptions);

  const body = (
    <TooltipProvider delayDuration={400} skipDelayDuration={300}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <Toaster position="top-center" />
    </TooltipProvider>
  );
  return persistOptions ? (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
      // The saved copy is only a stand-in: fetch the real thing right after showing it.
      onSuccess={() => void queryClient.invalidateQueries()}
    >
      {body}
    </PersistQueryClientProvider>
  ) : (
    <QueryClientProvider client={queryClient}>{body}</QueryClientProvider>
  );
}
