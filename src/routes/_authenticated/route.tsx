import { createFileRoute, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { useState } from "react";

import { CommandMenu, useCommandMenu } from "@/components/flow/command-menu";
import { SidebarBody } from "@/components/flow/sidebar";
import { SettingsDialog } from "@/components/flow/settings/settings-dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { TopNav } from "@/components/flow/top-nav";
import { NotepadProvider } from "@/lib/use-notepad";
import { SettingsDialogProvider } from "@/lib/use-settings-dialog";
import { supabase } from "@/integrations/supabase/client";
import { takePostAuthPath } from "@/lib/desktop";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });
    // OAuth always returns to the root; finish the trip sign-in was started for.
    const destination = takePostAuthPath();
    if (destination !== "/") throw redirect({ to: destination });
    return { user: data.user };
  },
  component: AppShell,
});

function AppShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const commandMenu = useCommandMenu();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // The sidebar (views + tags) belongs to the Stream; Today and Clients are full width.
  const onStream = pathname.startsWith("/stream");

  return (
    <NotepadProvider>
      <SettingsDialogProvider>
        <CommandMenu open={commandMenu.open} onOpenChange={commandMenu.setOpen} />
        <SettingsDialog />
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
