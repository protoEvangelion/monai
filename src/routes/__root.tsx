import { ClerkProvider, useAuth } from "@clerk/tanstack-react-start";
import { TanStackDevtools } from "@tanstack/react-devtools";
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools";
import {
  HeadContent,
  Scripts,
  createRootRoute,
  useLocation,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { useCallback, useEffect, useState } from "react";
import { useDOMTheme, useResolvedTheme } from "../ui/hooks/useTheme";
import { AppHeader } from "../ui/layout/AppHeader";
import { AppSidebar, type SidebarAccount } from "../ui/layout/AppSidebar";
import TanstackQueryProvider from "../ui/integrations/tanstack-query/root-provider";
import { MantineAppProvider } from "../ui/integrations/mantine/MantineAppProvider";
import { PlaidLinkProvider } from "../ui/integrations/plaid/PlaidLinkProvider";
import { ToastViewport } from "../ui/shared/toast";
import { getAccounts } from "../server/accounts.fns";
import { autoSync, syncLatestTransactionsOnLogin } from "../server/plaid.sync.fns";
import { SPLASH_SCREENS } from "../lib/splash-screens.generated";
import { registerServiceWorker, applyPlatformChrome } from "../lib/pwa";
import { THEME_INIT_SCRIPT } from "../lib/themeInit";
import { InstallAppPrompt } from "../ui/shared/InstallAppPrompt";
import { BootSplash, BOOT_SPLASH_CSS } from "../ui/layout/BootSplash";
import { AppSettingsModal } from "../ui/features/settings/AppSettingsModal";

import appCss from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      // viewport-fit=cover lets the installed app paint under the status bar and
      // home indicator; the shell adds safe-area padding back in.
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { title: "Monai - Financial Dashboard" },
      {
        name: "description",
        content: "Local-first financial dashboard. Privacy-first, AI-assisted, and installable.",
      },
      // Matches manifest.json's theme_color so the status bar blends with the app.
      { name: "theme-color", content: "#0f0f17" }, // useDOMTheme keeps this in sync
      // iOS/iPadOS ignore the manifest's display mode; these are what make
      // "Add to Home Screen" open a chromeless, full-screen app.
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Monai" },
      // `black-translucent` painted the page under the iPad status bar, and the
      // status bar then swallowed taps on anything up there (the month picker).
      // `black` reserves the strip instead, so every control is reachable.
      { name: "apple-mobile-web-app-status-bar-style", content: "black" },
      { name: "format-detection", content: "telephone=no" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      {
        rel: "stylesheet",
        // Lora was loaded but never used (only --font-serif referenced it).
        href: "https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400&family=Outfit:wght@400;600&display=swap",
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/icons/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.json" },
      // Launch images: generated per device metric by scripts/make-icons.ts.
      ...SPLASH_SCREENS.map((screen) => ({
        rel: "apple-touch-startup-image",
        href: screen.file,
        media: screen.media,
      })),
    ],
  }),
  shellComponent: RootDocument,
  loader: async () => {
    autoSync().catch((error) => console.error("Auto-sync error:", error));
  },
});

const sidebarTypeLabels: Record<string, string> = {
  credit: "Credit card",
  cash: "Depository",
  investment: "Investment",
  loan: "Loan",
  real_estate: "Real Estate",
};

function RootDocument({ children }: { children: React.ReactNode }) {
  // `system` resolves against prefers-color-scheme and updates live; the class
  // is mirrored onto <html> instead of rendered, so the inline head script and
  // React never fight over it (and there is no flash of the wrong theme).
  const theme = useResolvedTheme();
  useDOMTheme(theme);
  const location = useLocation();
  const isAuthPage =
    location.pathname.startsWith("/sign-in") ||
    location.pathname.startsWith("/access-denied");

  const [mounted, setMounted] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarAccounts, setSidebarAccounts] = useState<SidebarAccount[]>([]);
  // The splash is server-rendered, so it is on screen before React loads. It
  // stays until the app is genuinely ready, then fades out and unmounts.
  const [splashPhase, setSplashPhase] = useState<"in" | "out" | "done">("in");
  // Flipped by AppReadySignal once Clerk has loaded and the router is idle.
  // Without this the splash lifted while Clerk was still resolving, so the
  // sign-in card flashed and the shell rendered with empty (grey) content.
  const [appReady, setAppReady] = useState(false);
  const readyPhase = appReady && mounted;
  const markAppReady = useCallback(() => setAppReady(true), []);

  useEffect(() => {
    setMounted(true);
    applyPlatformChrome();
    registerServiceWorker();
  }, []);

  useEffect(() => {
    if (!readyPhase) return;
    // Two frames: one for React's commit, one for the browser to paint it.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setSplashPhase("out"));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [readyPhase]);

  // Hard cap: whatever is still pending (a hanging request, a blocked CDN),
  // the splash must never trap the user. Keyed on mount so it can't be reset.
  useEffect(() => {
    const timer = setTimeout(() => setAppReady(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (splashPhase !== "out") return;
    // Matches the .42s fade in BOOT_SPLASH_CSS, with slack for slow devices.
    const timer = setTimeout(() => setSplashPhase("done"), 520);
    return () => clearTimeout(timer);
  }, [splashPhase]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (isAuthPage) return;

    let active = true;

    const loadSidebarAccounts = async () => {
      try {
        const accounts = await getAccounts();
        const grouped = accounts.reduce<Record<string, number>>((acc, account) => {
          const type = account.type ?? "other";
          acc[type] = (acc[type] ?? 0) + Number(account.currentBalance ?? 0);
          return acc;
        }, {});

        const next = Object.entries(grouped)
          .map(([type, balance]) => ({
            type,
            group: sidebarTypeLabels[type] ?? type,
            balance,
          }))
          .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));

        if (active) setSidebarAccounts(next);
      } catch {
        if (active) setSidebarAccounts([]);
      }
    };

    void loadSidebarAccounts();

    return () => {
      active = false;
    };
  }, [isAuthPage, location.pathname]);

  return (
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Inline so the splash paints without waiting on the CSS bundle. */}
        <style dangerouslySetInnerHTML={{ __html: BOOT_SPLASH_CSS }} />
        <HeadContent />
      </head>
      <body className="bg-page font-sans text-foreground antialiased selection:bg-primary/30">
        {splashPhase === "done" ? null : <BootSplash phase={splashPhase} />}
        <TanstackQueryProvider>
          <ClerkProvider>
            <AppReadySignal isAuthPage={isAuthPage} onReady={markAppReady} />
            <MantineAppProvider>
            <PlaidLinkProvider>
            <LoginSyncEffect isAuthPage={isAuthPage} />
            <div className="app-shell relative flex h-dvh overflow-hidden bg-page text-foreground">
              {mounted ? (
                isAuthPage ? (
                  <div className="z-10 flex grow items-center justify-center p-4">
                    <div className="w-full max-w-md">
                      <div className="mb-8 flex flex-col items-center gap-6 text-center">
                        <div className="animate-gradient-x bg-linear-to-r from-primary via-secondary to-primary bg-clip-text text-5xl font-black tracking-tighter text-transparent">
                          MONAI
                        </div>
                        <p className="text-default-500 text-lg font-medium">
                          Your premium, local-first financial command center.
                        </p>
                      </div>
                      <div className="rounded-3xl border border-divider/50 bg-card p-8 shadow-2xl">
                        {children}
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {/*
                      The sidebar needs real desktop width. iPads top out at
                      1366 CSS px (12.9" landscape), so from `2xl` (1536) up it
                      is permanent; anything narrower gets the drawer.
                    */}
                    <aside className="z-10 hidden w-64 shrink-0 flex-col bg-chrome text-sidebar-foreground 2xl:flex">
                      <AppSidebar sidebarAccounts={sidebarAccounts} />
                    </aside>

                    {sidebarOpen ? (
                      <div className="fixed inset-0 z-50 2xl:hidden">
                        <button
                          type="button"
                          aria-label="Close sidebar"
                          className="absolute inset-0 bg-black/45"
                          onClick={() => setSidebarOpen(false)}
                        />
                        <aside className="app-drawer relative flex h-full w-72 max-w-[85vw] flex-col bg-chrome text-sidebar-foreground shadow-2xl">
                          <AppSidebar
                            sidebarAccounts={sidebarAccounts}
                            onClose={() => setSidebarOpen(false)}
                          />
                        </aside>
                      </div>
                    ) : null}

                    <div className="z-10 flex min-w-0 grow flex-col overflow-hidden bg-chrome">
                      <AppHeader pageTitle="" onOpenSidebar={() => setSidebarOpen(true)} />

                      <main className="flex min-h-0 grow flex-col overflow-y-auto rounded-tl-3xl bg-page p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6 xl:p-8">
                        <div className="mx-auto flex w-full min-h-0 flex-1 flex-col">{children}</div>
                      </main>
                    </div>
                  </>
                )
              ) : null}
            </div>
            <ToastViewport />
            <AppSettingsModal />
            {!isAuthPage ? <InstallAppPrompt /> : null}
            {import.meta.env.DEV ? <TanStackDevtoolsHost /> : null}
            </PlaidLinkProvider>
            </MantineAppProvider>
          </ClerkProvider>
        </TanstackQueryProvider>
        <Scripts />
      </body>
    </html>
  );
}

function TanStackDevtoolsHost() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const key = "tanstack_devtools_settings";
    const saved = window.localStorage.getItem(key);
    let settings: Record<string, unknown> = {};

    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          settings = parsed;
        }
      } catch {
        settings = {};
      }
    }

    window.localStorage.setItem(
      key,
      JSON.stringify({
        ...settings,
        position: "bottom-left",
      }),
    );
    setReady(true);
  }, []);

  if (!ready) return null;

  return (
    <TanStackDevtools
      config={{ position: "bottom-left" }}
      plugins={[
        {
          name: "TanStack Query",
          render: <ReactQueryDevtoolsPanel />,
        },
        {
          name: "TanStack Router",
          render: <TanStackRouterDevtoolsPanel />,
        },
      ]}
    />
  );
}

/**
 * Tells the boot splash when the app is actually presentable.
 *
 * Two things are still in flight after React hydrates: Clerk's client script
 * (`isLoaded`, which decides whether the shell is even the right screen) and
 * the router (a redirect or a fresh route means loaders are still running, so
 * the shell would render its empty state). Only the combination is "ready".
 */
function AppReadySignal({
  isAuthPage,
  onReady,
}: {
  isAuthPage: boolean;
  onReady: () => void;
}) {
  const { isLoaded, isSignedIn } = useAuth();
  const routeBusy = useRouterState({
    select: (state) => state.isLoading || state.status === "pending",
  });
  // Signed in but still on /sign-in: Clerk is about to bounce us to the app.
  // Lifting the splash here would flash the sign-in card first.
  const bouncing = isAuthPage && isSignedIn === true;

  useEffect(() => {
    if (routeBusy || bouncing) return;
    if (isLoaded) {
      onReady();
      return;
    }
    // Clerk's SDK is the one external dependency here. If it is slow or
    // blocked (tests, offline cache, a privacy blocker) do not hold the app
    // hostage: the shell does not need Clerk to render.
    const timer = setTimeout(onReady, 1500);
    return () => clearTimeout(timer);
  }, [isLoaded, routeBusy, bouncing, onReady]);

  return null;
}

function LoginSyncEffect({ isAuthPage }: { isAuthPage: boolean }) {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isAuthPage || !isLoaded || !isSignedIn || !userId) return;

    const syncKey = `monai:last-login-sync:${userId}`;
    if (window.sessionStorage.getItem(syncKey) === "done") return;

    let active = true;

    const syncLatest = async () => {
      try {
        await syncLatestTransactionsOnLogin();
        if (!active) return;
        window.sessionStorage.setItem(syncKey, "done");
        await router.invalidate();
      } catch (error) {
        console.error("Login sync error:", error);
      }
    };

    void syncLatest();

    return () => {
      active = false;
    };
  }, [isAuthPage, isLoaded, isSignedIn, router, userId]);

  return null;
}
