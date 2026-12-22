import { createServerFn } from "@tanstack/react-start";
import { getAuthOrDevAuth } from "../lib/devAuth";
import {
  plaidItems,
  accounts,
  historicalBalances,
  holdings,
} from "../db/schema";
import { eq } from "drizzle-orm";
import { plaidPost, deleteLocalItemData, mapAccountType } from "./plaid.utils";
import { seedDefaultCategories } from "./categories.seed";
import { syncTransactions } from "./plaid.sync.fns";
import { backfillHistoricalBalances } from "./plaid.balance.fns";

async function seedAccounts(accessToken: string, itemId: number) {
  const { db } = await import("../db");

  const { accounts: plaidAccounts } = await plaidPost("/accounts/get", {
    access_token: accessToken,
  });

  await Promise.all(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (plaidAccounts as any[]).map((acc: any) =>
      db
        .insert(accounts)
        .values({
          name: acc.name,
          type: mapAccountType(acc.type),
          currentBalance: acc.balances.current ?? 0,
          plaidItemId: itemId,
          plaidAccountId: acc.account_id,
          mask: acc.mask ?? null,
        })
        .onConflictDoUpdate({
          target: accounts.plaidAccountId,
          set: {
            name: acc.name,
            currentBalance: acc.balances.current ?? 0,
            mask: acc.mask ?? null,
          },
        }),
    ),
  );
}

export const createLinkToken = createServerFn().handler(async (ctx) => {
  const { userId } = await getAuthOrDevAuth();
  if (!userId) throw new Error("Unauthorized");

  const { db } = await import("../db");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { plaidItemId } = ((ctx as any).data ?? {}) as { plaidItemId?: number };

  // Update (repair) mode: Link re-authenticates an existing item instead of
  // creating a new one. Required when a bank returns ITEM_LOGIN_REQUIRED —
  // a fresh link would either duplicate accounts or be rejected.
  if (plaidItemId) {
    const item = await db.query.plaidItems.findFirst({
      where: eq(plaidItems.id, plaidItemId),
    });
    if (!item || item.userId !== userId) throw new Error("Connection not found");

    const data = await plaidPost("/link/token/create", {
      client_name: "Monai",
      user: { client_user_id: userId },
      country_codes: ["US"],
      language: "en",
      access_token: item.accessToken,
    });

    return { linkToken: data.link_token as string, itemId: item.id };
  }

  const data = await plaidPost("/link/token/create", {
    client_name: "Monai",
    user: { client_user_id: userId },
    products: ["transactions", "assets"],
    optional_products: ["investments"],
    country_codes: ["US"],
    language: "en",
  });

  return { linkToken: data.link_token as string, itemId: null };
});

function normalizeInstitutionName(name: string | null | undefined) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export const exchangePublicToken = createServerFn().handler(async (ctx) => {
  const { userId } = await getAuthOrDevAuth();
  if (!userId) throw new Error("Unauthorized");

  const { db } = await import("../db");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { publicToken, institutionName, itemId } = (ctx as any).data as {
    publicToken: string;
    institutionName?: string;
    itemId?: number;
  };

  const { access_token, item_id } = await plaidPost(
    "/item/public_token/exchange",
    {
      public_token: publicToken,
    },
  );
  console.log(
    `[connect] token exchanged, item_id=${item_id}, institution=${institutionName ?? "unknown"}`,
  );

  // Repair mode: an existing item was re-linked, so reuse the row and just
  // refresh its token. Inserting a new row would duplicate every account.
  if (itemId) {
    const existing = await db.query.plaidItems.findFirst({
      where: eq(plaidItems.id, itemId),
    });
    if (!existing || existing.userId !== userId) throw new Error("Connection not found");

    // Update mode re-authenticates the SAME Plaid Item: the saved cursor is
    // still valid and Plaid will deliver anything missed while the login was
    // broken as normal `added` rows. Only a brand-new Item (new item_id) gets
    // a cursor reset — its transaction ids are re-issued, so the old cursor
    // is meaningless and the history has to be replayed and reconciled.
    const itemChanged = existing.itemId !== item_id;
    await db
      .update(plaidItems)
      .set({
        itemId: item_id,
        accessToken: access_token,
        institutionName: institutionName ?? existing.institutionName,
        ...(itemChanged ? { cursor: null, lastSyncedAt: null } : {}),
      })
      .where(eq(plaidItems.id, existing.id));

    await seedAccounts(access_token, existing.id);
    await syncTransactions(access_token, existing.id, userId, itemChanged, false);
    await syncInvestmentsHoldingsSafe(access_token, existing.id);
    console.log(`[connect] repaired item ${existing.id}`);
    return { itemId: existing.id, repaired: true };
  }

  const normalizedInstitution = normalizeInstitutionName(institutionName);
  if (normalizedInstitution) {
    const existingItems = await db.query.plaidItems.findMany({
      where: eq(plaidItems.userId, userId),
    });
    const duplicate = existingItems.find(
      (item) => normalizeInstitutionName(item.institutionName) === normalizedInstitution,
    );
    if (duplicate) {
      throw new Error(
        `${institutionName ?? "That bank"} is already connected. Use its Reconnect button instead — linking again creates duplicate accounts and transactions.`,
      );
    }
  }

  const [item] = await db
    .insert(plaidItems)
    .values({
      itemId: item_id,
      accessToken: access_token,
      userId,
      institutionName: institutionName ?? null,
    })
    .returning();

  await seedAccounts(access_token, item.id);
  console.log(`[connect] accounts seeded`);
  await seedDefaultCategories(userId);
  await syncTransactions(access_token, item.id, userId, true);
  console.log(`[connect] transactions synced`);
  await syncInvestmentsHoldingsSafe(access_token, item.id);
  await backfillHistoricalBalances(access_token, item.id).catch((err) =>
    console.warn(
      "[connect] Assets backfill failed (product may not be enabled):",
      err?.message,
    ),
  );
  console.log(`[connect] done`);
  return { itemId: item.id, repaired: false };
});

async function syncInvestmentsHoldingsSafe(accessToken: string, itemId: number) {
  const { syncInvestmentsHoldings } = await import("./plaid.investments.fns");
  await syncInvestmentsHoldings(accessToken, itemId).catch((err) =>
    console.warn(
      "[connect] Investments holdings sync failed (product may not be enabled):",
      err?.message,
    ),
  );
}

export const removeItem = createServerFn().handler(async (ctx) => {
  const { userId } = await getAuthOrDevAuth();
  if (!userId) throw new Error("Unauthorized");

  const { db } = await import("../db");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { id } = (ctx as any).data as { id: number };

  const item = await db.query.plaidItems.findFirst({
    where: eq(plaidItems.id, id),
  });
  if (!item || item.userId !== userId) throw new Error("Item not found");

  try {
    await plaidPost("/item/remove", { access_token: item.accessToken });
  } catch (e) {
    console.error(
      "Failed to remove item from Plaid, proceeding with local deletion",
      e,
    );
  }

  await deleteLocalItemData(id);
  console.log(`Disconnected item ${id} and removed local data`);
});

export const deleteAccount = createServerFn().handler(async (ctx) => {
  const { userId } = await getAuthOrDevAuth();
  if (!userId) throw new Error("Unauthorized");

  const { db } = await import("../db");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { id } = (ctx as any).data as { id: number };

  const account = await db.query.accounts.findFirst({
    where: eq(accounts.id, id),
    with: { plaidItem: true },
  });

  if (
    !account ||
    (account.plaidItem ? account.plaidItem.userId !== userId : account.userId !== userId)
  ) {
    throw new Error("Account not found");
  }

  await db.delete(historicalBalances).where(eq(historicalBalances.accountId, id));
  await db.delete(holdings).where(eq(holdings.accountId, id));
  await db.delete(accounts).where(eq(accounts.id, id));
});
