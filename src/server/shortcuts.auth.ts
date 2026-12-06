import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";

/**
 * Token auth for the Apple Shortcuts bridge.
 *
 * Why a bearer token and not Clerk? Shortcuts runs outside the browser: there
 * is no cookie jar and no Clerk session to reuse. So each device gets its own
 * long random token that it sends as `Authorization: Bearer <token>`.
 *
 * Why a plain SHA-256 hash and not bcrypt/argon2? Password hashing exists to
 * slow down guessing of *low entropy* secrets. These tokens are 192 bits of
 * randomness, so guessing is hopeless either way and a fast hash keeps every
 * Shortcut request cheap. The database only ever sees the hash.
 */

export const TOKEN_PREFIX = "monai_sk_";

/** Re-hashing a used token on every request would be pointless writes. */
const LAST_USED_THROTTLE_MS = 60_000;

export function createTokenValue() {
  return `${TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;
}

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function tokenPrefixOf(token: string) {
  return token.slice(0, TOKEN_PREFIX.length + 6);
}

/**
 * Shortcuts can send the token three ways, because the editor makes some
 * header fields awkward to type on an iPad:
 *   1. `Authorization: Bearer <token>` (preferred)
 *   2. `X-Monai-Token: <token>`
 *   3. `?token=<token>` on the URL (works, but ends up in logs - discourage it)
 */
export function readShortcutToken(request: Request) {
  const authorization = request.headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    const value = authorization.slice("bearer ".length).trim();
    if (value) return value;
  }

  const headerToken = request.headers.get("x-monai-token")?.trim();
  if (headerToken) return headerToken;

  const queryToken = new URL(request.url).searchParams.get("token")?.trim();
  return queryToken || null;
}

export type ShortcutIdentity = { userId: string; tokenId: number };

export async function authenticateShortcut(
  request: Request,
): Promise<ShortcutIdentity | null> {
  const token = readShortcutToken(request);
  if (!token || !token.startsWith(TOKEN_PREFIX)) return null;

  const { db } = await import("../db");
  const { apiTokens } = await import("../db/schema");

  const row = await db.query.apiTokens.findFirst({
    where: and(eq(apiTokens.tokenHash, hashToken(token)), isNull(apiTokens.revokedAt)),
    columns: { id: true, userId: true, lastUsedAt: true },
  });

  if (!row) return null;

  const lastUsed = row.lastUsedAt?.getTime() ?? 0;
  if (Date.now() - lastUsed > LAST_USED_THROTTLE_MS) {
    await db
      .update(apiTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiTokens.id, row.id));
  }

  return { userId: row.userId, tokenId: row.id };
}
