import { createFileRoute } from "@tanstack/react-router";

import { authenticateShortcut } from "../server/shortcuts.auth";
import {
  ApiError,
  addShortcutTransaction,
  listAccounts,
  listCategories,
  monthSummary,
  recentTransactions,
  type AddTransactionInput,
} from "../server/shortcuts.data";

/**
 * Apple Shortcuts bridge.
 *
 * Shortcuts can only speak plain HTTP, so this is a small JSON REST surface:
 *
 *   GET  /api/shortcuts/ping          -> liveness + which user the token maps to
 *   GET  /api/shortcuts/summary       -> month spend / budget / unreviewed count
 *   GET  /api/shortcuts/accounts      -> accounts to pick from
 *   GET  /api/shortcuts/categories    -> leaf categories to pick from
 *   GET  /api/shortcuts/transactions  -> recent transactions
 *   POST /api/shortcuts/transactions  -> add one manual transaction
 *
 * Auth: `Authorization: Bearer <token>` (or X-Monai-Token, or ?token=).
 * Every response is JSON so "Get Contents of URL" can map fields directly.
 */

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      // Shortcuts caches aggressively otherwise.
      "cache-control": "no-store",
      "content-type": "application/json; charset=utf-8",
    },
  });
}

async function readBody(request: Request): Promise<AddTransactionInput> {
  const text = await request.text();
  if (!text.trim()) return {};

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as AddTransactionInput;
    }
  } catch {
    // Fall through: Shortcuts users often paste a query string by mistake.
  }

  const params = new URLSearchParams(text);
  if ([...params.keys()].length > 0) return Object.fromEntries(params) as AddTransactionInput;

  throw new ApiError(400, "Body must be JSON or form-encoded");
}

async function handle(request: Request) {
  const identity = await authenticateShortcut(request);

  if (!identity) {
    return json(
      {
        error: "unauthorized",
        hint: "Send Authorization: Bearer <token>. Create a token at /shortcuts.",
      },
      401,
    );
  }

  const url = new URL(request.url);
  // Strip the "/api/shortcuts" mount point and any trailing slash.
  const path = url.pathname.replace(/^\/api\/shortcuts/, "").replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  try {
    if (method === "GET" && (path === "/" || path === "/ping")) {
      return json({
        ok: true,
        user: identity.userId,
        routes: ["summary", "accounts", "categories", "transactions"],
        today: new Date().toISOString(),
      });
    }

    if (method === "GET" && path === "/summary") {
      return json(
        await monthSummary(
          identity.userId,
          url.searchParams.get("month") ?? undefined,
          url.searchParams.get("tz") ?? undefined,
        ),
      );
    }

    if (method === "GET" && path === "/accounts") {
      const rows = await listAccounts(identity.userId);
      return json({ count: rows.length, accounts: rows });
    }

    if (method === "GET" && path === "/categories") {
      const rows = await listCategories(identity.userId);
      return json({ count: rows.length, categories: rows });
    }

    if (method === "GET" && path === "/transactions") {
      const limit = Number(url.searchParams.get("limit") ?? 10);
      const rows = await recentTransactions(identity.userId, Number.isFinite(limit) ? limit : 10);
      return json({ count: rows.length, transactions: rows });
    }

    if (method === "POST" && path === "/transactions") {
      const body = await readBody(request);
      const created = await addShortcutTransaction(identity.userId, body);
      return json({ ok: true, transaction: created }, 201);
    }

    return json({ error: "not_found", path, method }, 404);
  } catch (error) {
    if (error instanceof ApiError) {
      return json({ error: "bad_request", message: error.message }, error.status);
    }
    console.error("[shortcuts] request failed", error);
    return json(
      { error: "server_error", message: error instanceof Error ? error.message : "Unknown error" },
      500,
    );
  }
}

export const Route = createFileRoute("/api/shortcuts/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});
