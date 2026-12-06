import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { requireAllowedSession } from "../lib/devAuth";
import {
  createShortcutToken,
  listShortcutTokens,
  revokeShortcutToken,
  shortcutTokenSummary,
} from "../server/shortcuts.fns";
import { ShortcutsScreen } from "../ui/features/shortcuts/shortcuts.screen";

const authStateFn = createServerFn().handler(async () => {
  await requireAllowedSession();
});

export const Route = createFileRoute("/shortcuts")({
  head: () => ({ meta: [{ title: "Shortcuts - Monai" }] }),
  beforeLoad: async () => await authStateFn(),
  loader: async () => {
    const [tokens, summary] = await Promise.all([
      listShortcutTokens(),
      shortcutTokenSummary(),
    ]);
    return { tokens, summary };
  },
  component: ShortcutsRoute,
});

function ShortcutsRoute() {
  const { tokens, summary } = Route.useLoaderData();
  const navigate = Route.useNavigate();

  return (
    <ShortcutsScreen
      tokens={tokens}
      activeTokens={summary.activeTokens}
      lastUsedAt={summary.lastUsedAt}
      onCreate={async (name) => {
        // The created token's plaintext is returned once and never refetched,
        // so the list itself is only reloaded after the screen has it in hand.
        const created = await (createShortcutToken as any)({ data: { name } });
        await navigate({ to: "/shortcuts" });
        return created;
      }}
      onRevoke={async (id) => {
        await (revokeShortcutToken as any)({ data: { id } });
        await navigate({ to: "/shortcuts" });
      }}
    />
  );
}
