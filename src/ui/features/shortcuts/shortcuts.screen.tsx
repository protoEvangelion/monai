import { useEffect, useMemo, useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  Loader2Icon,
  MicIcon,
  PlusIcon,
  SmartphoneIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";

import { showToast } from "../../shared/toast";
import type { ShortcutTokenRow } from "../../../server/shortcuts.fns";

/**
 * Apple Shortcuts control panel.
 *
 * Built for an iPad first: single column when portrait, two columns from
 * `md` up, 44px+ hit targets, and no hover-only affordances.
 */

type NewToken = { id: number; name: string; token: string };

type Props = {
  tokens: ShortcutTokenRow[];
  activeTokens: number;
  lastUsedAt: string | null;
  onCreate: (name: string) => Promise<NewToken>;
  onRevoke: (id: number) => Promise<void>;
};

const CARD = "rounded-2xl border border-divider/60 bg-card p-5 sm:p-6 shadow-sm";

const BTN =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const BTN_PRIMARY = `${BTN} bg-primary text-primary-foreground hover:brightness-95`;

const BTN_QUIET = `${BTN} border border-divider bg-content1 text-foreground hover:bg-content2`;

const INPUT =
  "min-h-11 w-full rounded-xl border border-divider bg-content1 px-3 text-base text-foreground outline-none placeholder:text-default-400 focus:border-primary/60";

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    showToast({ title: `${label} copied` });
  } catch {
    showToast({ title: "Copy failed", description: "Select the text and copy manually.", tone: "danger" });
  }
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), 1600);
    return () => window.clearTimeout(timer);
  }, [done]);

  return (
    <button
      type="button"
      className={`${BTN_QUIET} shrink-0`}
      aria-label={`Copy ${label}`}
      onClick={async () => {
        await copyText(value, label);
        setDone(true);
      }}
    >
      {done ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
      <span className="hidden sm:inline">{done ? "Copied" : "Copy"}</span>
    </button>
  );
}

function formatWhen(value: string | null) {
  if (!value) return "never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "never";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function CodeBlock({ title, value }: { title: string; value: string }) {
  return (
    <div className="rounded-xl border border-divider/60 bg-content1">
      <div className="flex items-center justify-between gap-3 border-b border-divider/60 px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-default-400">
          {title}
        </span>
        <CopyButton value={value} label={title} />
      </div>
      <pre className="overflow-x-auto px-3 py-3 font-mono text-[12px] leading-relaxed text-default-600">
        {value}
      </pre>
    </div>
  );
}

export function ShortcutsScreen({ tokens, activeTokens, lastUsedAt, onCreate, onRevoke }: Props) {
  const [origin, setOrigin] = useState("https://your-monai-host");
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<NewToken | null>(null);
  const [testState, setTestState] = useState<"idle" | "ok" | "fail">("idle");

  useEffect(() => {
    setOrigin(window.location.origin);
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone ?? null);
  }, []);

  const base = origin.replace(/\/+$/, "");
  const api = `${base}/api/shortcuts`;
  const summaryUrl = timeZone
    ? `${api}/summary?tz=${encodeURIComponent(timeZone)}`
    : `${api}/summary`;

  const logPayload = useMemo(
    () =>
      JSON.stringify(
        {
          merchant: "Blue Bottle Coffee",
          amount: 6.75,
          direction: "expense",
          category: "Coffee",
          note: "Shortcut test",
        },
        null,
        2,
      ),
    [],
  );

  const curl = `curl -s ${api}/ping \\
  -H "Authorization: Bearer <YOUR_TOKEN>"`;

  const addCurl = `curl -s -X POST ${api}/transactions \\
  -H "Authorization: Bearer <YOUR_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{"merchant":"Blue Bottle Coffee","amount":6.75,"category":"Coffee"}'`;

  const testConnection = async () => {
    if (!fresh) return;
    setTestState("idle");
    try {
      const response = await fetch(`${api}/ping`, {
        headers: { Authorization: `Bearer ${fresh.token}` },
      });
      setTestState(response.ok ? "ok" : "fail");
    } catch {
      setTestState("fail");
    }
  };

  const create = async () => {
    setBusy(true);
    try {
      const created = await onCreate(name.trim() || "Shortcut");
      setFresh(created);
      setName("");
      setTestState("idle");
      showToast({ title: "Token created", description: "Copy it now - it is shown once." });
    } catch (error) {
      showToast({
        title: "Could not create token",
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: number) => {
    try {
      await onRevoke(id);
      if (fresh?.id === id) setFresh(null);
      showToast({ title: "Token revoked" });
    } catch (error) {
      showToast({
        title: "Could not revoke token",
        description: error instanceof Error ? error.message : undefined,
        tone: "danger",
      });
    }
  };

  return (
    <div className="flex w-full flex-col gap-6 pb-10">
      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/12 text-primary">
            <SmartphoneIcon size={22} />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Shortcuts &amp; iPad
            </h1>
            <p className="text-sm text-default-500">
              Log spending with Siri, peek at your month, all from the iPad.
            </p>
          </div>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Connection */}
        <section className={CARD}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-foreground">API endpoint</h2>
              <p className="mt-1 text-xs text-default-400">
                Every Shortcut talks to this base URL.
              </p>
            </div>
            <span
              className={[
                "rounded-full px-2.5 py-1 text-[11px] font-semibold",
                activeTokens > 0
                  ? "bg-success/12 text-success"
                  : "bg-default-200 text-default-500",
              ].join(" ")}
            >
              {activeTokens > 0 ? `${activeTokens} token${activeTokens === 1 ? "" : "s"}` : "No token yet"}
            </span>
          </div>

          <div className="mt-4 flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <code className="min-h-11 flex-1 overflow-x-auto rounded-xl border border-divider bg-content1 px-3 py-3 font-mono text-[12px] text-default-600">
                {api}
              </code>
              <CopyButton value={api} label="Endpoint" />
            </div>
            <p className="text-xs text-default-400">
              Last successful use: <span className="text-default-500">{formatWhen(lastUsedAt)}</span>
            </p>
          </div>
        </section>

        {/* Tokens */}
        <section className={CARD}>
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-secondary/12 text-secondary">
              <KeyRoundIcon size={18} />
            </span>
            <div>
              <h2 className="text-base font-semibold text-foreground">Access tokens</h2>
              <p className="mt-1 text-xs text-default-400">
                One token per device. Revoke any time.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              className={INPUT}
              placeholder="iPad"
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              aria-label="Token name"
            />
            <button type="button" className={`${BTN_PRIMARY} shrink-0`} disabled={busy} onClick={create}>
              {busy ? <Loader2Icon size={16} className="animate-spin" /> : <PlusIcon size={16} />}
              New token
            </button>
          </div>

          {fresh ? (
            <div className="mt-4 rounded-xl border border-success/40 bg-success/8 p-3">
              <p className="text-xs font-semibold text-success">
                Copy this now &mdash; it is never shown again
              </p>
              <div className="mt-2 flex items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-content1 px-2 py-2 font-mono text-[11px] text-foreground">
                  {fresh.token}
                </code>
                <CopyButton value={fresh.token} label="Token" />
              </div>
              <div className="mt-2 flex items-center gap-3">
                <button type="button" className="text-xs font-semibold text-primary underline" onClick={testConnection}>
                  Test connection
                </button>
                {testState === "ok" ? <span className="text-xs text-success">Reachable</span> : null}
                {testState === "fail" ? <span className="text-xs text-danger">Failed</span> : null}
              </div>
            </div>
          ) : null}

          <ul className="mt-4 flex flex-col divide-y divide-divider/60">
            {tokens.length === 0 ? (
              <li className="py-4 text-sm text-default-400">No tokens yet.</li>
            ) : (
              tokens.map((token) => (
                <li key={token.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-foreground">{token.name}</div>
                    <div className="truncate font-mono text-[11px] text-default-400">
                      {token.prefix}&hellip; &middot; used {formatWhen(token.lastUsedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`${BTN_QUIET} min-h-10 px-3 text-danger`}
                    onClick={() => revoke(token.id)}
                    aria-label={`Revoke ${token.name}`}
                  >
                    <Trash2Icon size={16} />
                  </button>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>

      {/* Recipes */}
      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <SparklesIcon size={18} className="text-primary" />
          Build a Shortcut
        </h2>

        <div className="grid gap-4 lg:grid-cols-3">
          <article className={`${CARD} flex flex-col gap-3`}>
            <h3 className="text-sm font-semibold text-foreground">1. Log a purchase</h3>
            <ol className="list-decimal space-y-1 pl-4 text-xs text-default-500">
              <li>Shortcuts &rarr; <b>New Shortcut</b>.</li>
              <li>Add <b>Ask for Input</b> (number) and <b>Ask for Text</b> (merchant).</li>
              <li>Add <b>Get Contents of URL</b>.</li>
              <li>Method <b>POST</b>, Request Body <b>JSON</b>.</li>
              <li>Add header <code>Authorization</code> = <code>Bearer &lt;token&gt;</code>.</li>
            </ol>
            <CodeBlock title="Body fields" value={logPayload} />
          </article>

          <article className={`${CARD} flex flex-col gap-3`}>
            <h3 className="text-sm font-semibold text-foreground">2. Check the month</h3>
            <ol className="list-decimal space-y-1 pl-4 text-xs text-default-500">
              <li>Add <b>Get Contents of URL</b>.</li>
              <li>
                URL <code className="break-all text-default-600">{summaryUrl}</code>
              </li>
              <li>Header <code>Authorization</code> = <code>Bearer &lt;token&gt;</code></li>
              <li>Add <b>Get Dictionary Value</b> for <code>spent</code>, <code>remaining</code>, <code>unreviewed</code>.</li>
              <li>Show in a notification or Siri response.</li>
            </ol>
            <CodeBlock title="Try it" value={curl} />
          </article>

          <article className={`${CARD} flex flex-col gap-3`}>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <MicIcon size={16} className="text-secondary" />
              3. Hands-free with Siri
            </h3>
            <ol className="list-decimal space-y-1 pl-4 text-xs text-default-500">
              <li>Rename the shortcut <b>Log Expense</b>.</li>
              <li>&ldquo;Hey Siri, Log Expense&rdquo; &rarr; dictate amount, then merchant.</li>
              <li>Optionally add <b>Dictate Text</b> to catch both in one breath.</li>
              <li>Get the shortcut from Home Screen &gt; <b>Add to Home Screen</b>.</li>
            </ol>
            <CodeBlock title="Full cURL" value={addCurl} />
          </article>
        </div>
      </section>

      {/* iPad notes */}
      <section className={CARD}>
        <h2 className="text-base font-semibold text-foreground">Put Monai on the iPad Home Screen</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <ol className="list-decimal space-y-1.5 pl-4 text-sm text-default-500">
            <li>Open this URL in <b>Safari</b> on the iPad: <code className="text-default-600">{base}</code></li>
            <li>Tap the <b>Share</b> button in the toolbar.</li>
            <li>Choose <b>Add to Home Screen</b>.</li>
            <li>It opens full-screen, no Safari chrome.</li>
          </ol>
          <ul className="space-y-1.5 text-sm text-default-500">
            <li>&bull; Sign in once with Clerk; the session persists.</li>
            <li>&bull; Tokens are per device &mdash; revoke a lost iPad here.</li>
            <li>&bull; The API is the same on a phone, a Mac, or a HomePod.</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
