/**
 * Installability helpers for the PWA shell.
 *
 * "Install" means different things on different platforms, so this module
 * exposes the three questions a UI actually needs:
 *   - is the app already running from the home screen? (`isStandalone`)
 *   - can the browser install it for us? (`canInstall` / `promptInstall`)
 *   - is this iOS/iPadOS, where the only path is Share -> Add to Home Screen?
 */

const INSTALL_DISMISSED_KEY = "monai:installHintDismissed";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    // Keep the event so a real button can call it later; Chrome only allows
    // prompt() from a user gesture.
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    promptListeners.forEach((listener) => listener());
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    promptListeners.forEach((listener) => listener());
  });
}

export function isIos() {
  if (typeof navigator === "undefined") return false;
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return true;
  // iPadOS 13+ sends a desktop Mac UA; touch points give it away.
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

/** Running from the home screen rather than a browser tab. */
export function isStandalone() {
  if (typeof window === "undefined") return false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  return iosStandalone === true || window.matchMedia("(display-mode: standalone)").matches;
}

export function canInstall() {
  return deferredPrompt !== null;
}

export function subscribeInstallPrompt(listener: () => void) {
  promptListeners.add(listener);
  return () => promptListeners.delete(listener);
}

export async function promptInstall() {
  if (!deferredPrompt) return "unavailable" as const;
  await deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null;
  promptListeners.forEach((listener) => listener());
  return outcome;
}

export function installHintDismissed() {
  try {
    return localStorage.getItem(INSTALL_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissInstallHint() {
  try {
    localStorage.setItem(INSTALL_DISMISSED_KEY, "1");
  } catch {
    // Private mode: the hint simply shows again next launch.
  }
}

/**
 * Marks the document so CSS can adapt to the installed-app environment.
 *
 * iPadOS sometimes draws its status/title bar over the page while reporting a
 * zero safe-area inset. The one reliable signal for that is geometry: when the
 * web view covers the whole screen, the bar is being painted over us and the
 * shell has to reserve the space itself.
 */
export function applyPlatformChrome() {
  if (typeof window === "undefined") return;

  const root = document.documentElement;
  const nav = navigator as Navigator & { standalone?: boolean };

  const isIosLike =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // iPadOS 13+ sends a desktop Mac UA; touch points give it away.
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const measure = () => {
    const standalone =
      nav.standalone === true ||
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches;

    // Full bleed means the web view covers the entire screen, so the system
    // bar is painted on top of the page. iPadOS reports little or no
    // safe-area inset in that state, and its title bar is ~50pt tall.
    const fullBleed = window.innerHeight >= window.screen.height - 1;

    // Only iOS/iPadOS gets the fixed floor: a macOS docked app or an Android
    // install reports its own insets correctly.
    if (isIosLike && (standalone || fullBleed)) root.dataset.iosStandalone = "1";
    else delete root.dataset.iosStandalone;

    if (isIosLike && fullBleed) root.dataset.iosFullBleed = "1";
    else delete root.dataset.iosFullBleed;
  };

  measure();
  // Rotating an iPad changes which system bar is drawn, so re-check.
  window.addEventListener("resize", measure);
  window.addEventListener("orientationchange", measure);
}

/**
 * Registers the worker from `public/sw.js`.
 *
 * Production only: while developing, a cached shell fights the dev server and
 * hides the very changes you are making.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD) return;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;

  let reloading = false;
  // The first install also fires controllerchange (the new worker claims the
  // page). Only a worker replacing an existing one is worth a reload.
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  const register = () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Offline support is a bonus; the app works without it.
    });
  };

  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
