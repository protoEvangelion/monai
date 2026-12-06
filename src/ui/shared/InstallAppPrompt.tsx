import { useEffect, useState } from "react";
import { DownloadIcon, PlusIcon, ShareIcon, XIcon } from "lucide-react";

import {
  canInstall,
  dismissInstallHint,
  installHintDismissed,
  isIos,
  isStandalone,
  promptInstall,
  subscribeInstallPrompt,
} from "../../lib/pwa";

/**
 * The one install affordance, shown once per device.
 *
 * Two paths exist in the world and neither covers the other:
 *   - Chrome/Edge/Android fire `beforeinstallprompt`, so we can offer a real
 *     Install button that runs the browser's own dialog.
 *   - Safari on iOS/iPadOS never does. There the only route is
 *     Share -> Add to Home Screen, so we show the instruction instead of a
 *     button that would do nothing.
 */
export function InstallAppPrompt() {
  const [visible, setVisible] = useState(false);
  const [installable, setInstallable] = useState(false);

  useEffect(() => {
    if (isStandalone() || installHintDismissed()) return;

    setInstallable(canInstall());
    const unsubscribe = subscribeInstallPrompt(() => setInstallable(canInstall()));

    // Give the page a moment before asking for anything.
    const timer = window.setTimeout(() => {
      if (isStandalone() || installHintDismissed()) return;
      if (canInstall() || isIos()) setVisible(true);
    }, 2500);

    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  if (!visible) return null;

  const close = () => {
    dismissInstallHint();
    setVisible(false);
  };

  return (
    <div
      role="note"
      className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-[max(1.25rem,env(safe-area-inset-left))] z-[90] flex w-[min(23rem,calc(100vw-2.5rem))] items-start gap-3 rounded-2xl border border-divider bg-card px-4 py-3 shadow-2xl"
    >
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
        {installable ? <DownloadIcon size={17} /> : <ShareIcon size={17} />}
      </span>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">Install Monai</p>
        <p className="mt-0.5 text-xs leading-relaxed text-default-500">
          {installable ? (
            "Adds the app to your dock with its own window, no address bar."
          ) : (
            <>
              Tap <ShareIcon size={12} className="mx-0.5 inline align-[-1px]" /> Share, then{" "}
              <span className="whitespace-nowrap font-semibold text-default-600">
                <PlusIcon size={11} className="mr-0.5 inline align-[-1px]" />
                Add to Home Screen
              </span>
              .
            </>
          )}
        </p>

        {installable ? (
          <button
            type="button"
            className="mt-2 inline-flex min-h-9 cursor-pointer items-center rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:brightness-95"
            onClick={async () => {
              await promptInstall();
              setVisible(false);
            }}
          >
            Install app
          </button>
        ) : null}
      </div>

      <button
        type="button"
        aria-label="Dismiss install hint"
        className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-default-400 transition-colors hover:bg-content2 hover:text-foreground"
        onClick={close}
      >
        <XIcon size={15} />
      </button>
    </div>
  );
}
