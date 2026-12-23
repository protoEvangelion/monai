import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

import { getContext } from "./ui/integrations/tanstack-query/root-provider";
import { RouteLoader } from "./ui/shared/RouteLoader";

export function getRouter() {
  const context = getContext();

  const router = createTanStackRouter({
    routeTree,
    context,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // Navigations show a small in-page spinner, never the full boot splash.
    defaultPendingComponent: RouteLoader,
    defaultPendingMs: 120,
    defaultPendingMinMs: 350,
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
