import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // Switching views reuses what was just loaded instead of refetching it.
        staleTime: 30_000,
        // Kept long enough to be saved on the device and shown on the next open.
        gcTime: 7 * 24 * 3600_000,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Hovering or focusing a link loads that page's code before the click.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  return router;
};
