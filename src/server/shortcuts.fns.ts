import { createServerFn } from "@tanstack/react-start";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getAuthOrDevAuth } from "../lib/devAuth";
import { apiTokens } from "../db/schema";

/**
 * Token management for the browser UI at /shortcuts.
 *
 * These run with the Clerk session (like the rest of the app): you can only
 * create or revoke tokens for yourself, and the plaintext token is returned
 * exactly once, at creation.
 */

const MAX_TOKENS_PER_USER = 10;

export type ShortcutTokenRow = {
  id: number;
  name: string;
  prefix: string;
  createdAt: string | null;
  lastUsedAt: string | null;
};

export const listShortcutTokens = createServerFn().handler(async () => {
  const { userId } = await getAuthOrDevAuth();
  if (!userId) throw new Error("Unauthorized");

  const { db } = await import("../db");

  const rows = await db.query.apiTokens.findMany({
    where: and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)),
    orderBy: [desc(apiTokens.createdAt)],
  });

  return rows.map<ShortcutTokenRow>((row) => ({
    id: row.id,
    name: row.name,
    prefix: row.tokenPrefix,
    createdAt: row.createdAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  }));
});

export const createShortcutToken = createServerFn().handler(async (ctx) => {
  const { userId } = await getAuthOrDevAuth();
  if (!userId) throw new Error("Unauthorized");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { name } = ((ctx as any).data ?? {}) as { name?: string };
  const trimmed = name?.trim() || "Shortcut";

  const { db } = await import("../db");
  // Dynamic import: keeps node:crypto out of the browser bundle.
  const { createTokenValue, hashToken, tokenPrefixOf } = await import("./shortcuts.auth");

  const existing = await db.query.apiTokens.findMany({
    where: and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)),
    columns: { id: true },
  });
  if (existing.length >= MAX_TOKENS_PER_USER) {
    throw new Error(`Token limit reached (${MAX_TOKENS_PER_USER}). Revoke one first.`);
  }

  const token = createTokenValue();
  const [created] = await db
    .insert(apiTokens)
    .values({
      userId,
      name: trimmed.slice(0, 60),
      tokenHash: hashToken(token),
      tokenPrefix: tokenPrefixOf(token),
    })
    .returning();

  // The only time the plaintext token ever leaves the server.
  return { id: created.id, name: created.name, token };
});

export const revokeShortcutToken = createServerFn().handler(async (ctx) => {
  const { userId } = await getAuthOrDevAuth();
  if (!userId) throw new Error("Unauthorized");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { id } = ((ctx as any).data ?? {}) as { id?: number };
  if (!Number.isFinite(Number(id))) throw new Error("Invalid token id");

  const { db } = await import("../db");

  // Soft revoke: keep the row so an audit trail of "when was this killed" exists.
  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, Number(id)), eq(apiTokens.userId, userId)));
});

/** Lets the page show "you have used a token recently" without extra plumbing. */
export const shortcutTokenSummary = createServerFn().handler(async () => {
  const { userId } = await getAuthOrDevAuth();
  if (!userId) throw new Error("Unauthorized");

  const { db } = await import("../db");

  const rows = await db.query.apiTokens.findMany({
    where: and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)),
    columns: { id: true, lastUsedAt: true },
  });

  const lastUsedAt = rows
    .map((row) => row.lastUsedAt?.getTime() ?? 0)
    .reduce((latest, value) => Math.max(latest, value), 0);

  return {
    activeTokens: rows.length,
    lastUsedAt: lastUsedAt ? new Date(lastUsedAt).toISOString() : null,
  };
});
