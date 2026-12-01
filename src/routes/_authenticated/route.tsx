import {
  createFileRoute,
  Outlet,
  redirect,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { ASK_EVENT, AskFlowDialog, type AskDetail } from "@/components/flow/ask-flow";
import { CommandMenu, useCommandMenu } from "@/components/flow/command-menu";
import { SidebarBody } from "@/components/flow/sidebar";
import { SettingsDialog } from "@/components/flow/settings/settings-dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { FOCUS_COMPOSER_EVENT, TopNav } from "@/components/flow/top-nav";
import { VOICE_EVENT } from "@/components/flow/voice-button";
import { NotepadProvider } from "@/lib/use-notepad";
import { SettingsDialogProvider, useSettingsDialog } from "@/lib/use-settings-dialog";
import { useGlobalShortcuts } from "@/lib/use-shortcuts";
import { supabase } from "@/integrations/supabase/client";
import { takePostAuthPath } from "@/lib/desktop";
import { clearCache } from "@/lib/query-cache";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ context }) => {
    // The saved session, read on this device: no network trip on every page change.
    // The server still checks the token on every request.
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (!user) {
      await clearCache(context.queryClient);
      throw redirect({ to: "/auth" });
    }
    // OAuth always returns to the root; finish the trip sign-in was started for.
    const destination = takePostAuthPath();
    if (destination !== "/") throw redirect({ to: destination });
    return { user };
  },
  component: AppShell,
});

function AppShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const commandMenu = useCommandMenu();
  const [ask, setAsk] = useState<{ open: boolean; detail: AskDetail }>({
    open: false,
    detail: {},
  });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // The sidebar (views + tags) belongs to the Stream; Today and Clients are full width.
  const onStream = pathname.startsWith("/stream");

  return (
    <NotepadProvider>
      <SettingsDialogProvider>
        <CommandMenu open={commandMenu.open} onOpenChange={commandMenu.setOpen} />
        <SettingsDialog />
        <AppShortcuts
          onToggleSearch={() => commandMenu.setOpen((value) => !value)}
          onAsk={(detail) => setAsk({ open: true, detail })}
        />
        <AskFlowDialog
          open={ask.open}
          onOpenChange={(open) => setAsk((current) => ({ ...current, open }))}
          initial={ask.detail}
        />
        <div className="flex h-dvh flex-col overflow-hidden bg-background">
          <TopNav
            onOpenSearch={() => commandMenu.setOpen(true)}
            onOpenDrawer={() => setDrawerOpen(true)}
          />
          <div className="flex min-h-0 flex-1">
            {onStream && (
              <aside className="hidden w-[var(--flow-sidebar-width,13.5rem)] shrink-0 border-r border-sidebar-border bg-sidebar md:block">
                <SidebarBody />
              </aside>
            )}
            <div className="flex min-w-0 flex-1 flex-col">
              {/* Required: nested routes render here. */}
              <Outlet />
            </div>
          </div>
        </div>

        {/* Phones: the Stream's sidebar opens as a drawer from the top bar. */}
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent
            side="left"
            className="w-[15rem] border-sidebar-border bg-sidebar p-0 [&_[data-sidebar-head]]:pr-11"
          >
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <SidebarBody onNavigate={() => setDrawerOpen(false)} />
          </SheetContent>
        </Sheet>
      </SettingsDialogProvider>
    </NotepadProvider>
  );
}

/**
 * Every keyboard shortcut in one place. Keys come from Settings → Shortcuts;
 * this only says what each action does.
 */
function AppShortcuts({
  onToggleSearch,
  onAsk,
}: {
  onToggleSearch: () => void;
  onAsk: (detail: AskDetail) => void;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { openSettings } = useSettingsDialog();

  // Once the first screen is up, load the other views' code so "g s" or a click is instant.
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 1200));
    idle(() => {
      for (const to of ["/", "/stream", "/clients"] as const) {
        void router.preloadRoute({ to }).catch(() => undefined);
      }
    });
  }, [router]);

  // Ask Flow can also be opened by buttons (the pad's ask bar) with a client in scope.
  useEffect(() => {
    function onOpen(event: Event) {
      onAsk((event as CustomEvent<AskDetail>).detail ?? {});
    }
    window.addEventListener(ASK_EVENT, onOpen);
    return () => window.removeEventListener(ASK_EVENT, onOpen);
  }, [onAsk]);

  useGlobalShortcuts({
    "new-note": () => {
      const focus = () => window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
      if (pathname === "/" || pathname.startsWith("/stream")) focus();
      else void navigate({ to: "/" }).then(() => setTimeout(focus, 150));
    },
    voice: () => {
      const record = () => window.dispatchEvent(new CustomEvent(VOICE_EVENT));
      if (pathname === "/" || pathname.startsWith("/stream")) record();
      else void navigate({ to: "/" }).then(() => setTimeout(record, 300));
    },
    ask: () => onAsk({}),
    search: onToggleSearch,
    "go-pad": () => void navigate({ to: "/" }),
    "go-clients": () => void navigate({ to: "/clients" }),
    "go-stream": () => void navigate({ to: "/stream" }),
    "go-tasks": () => void navigate({ to: "/stream", search: { view: "tasks" } }),
    "go-reminders": () => void navigate({ to: "/stream", search: { view: "reminders" } }),
    "go-pinned": () => void navigate({ to: "/stream", search: { view: "pinned" } }),
    "pad-tidy": () => {
      if (pathname === "/") window.dispatchEvent(new CustomEvent("flow:pad-tidy"));
    },
    settings: () => openSettings(),
    shortcuts: () => openSettings("shortcuts"),
  });
  return null;
}
