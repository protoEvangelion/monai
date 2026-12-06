import { and, asc, desc, eq, gte, inArray, isNull, lt, sql, type SQL } from "drizzle-orm";
import {
  accounts,
  categories,
  monthlyBudgets,
  plaidItems,
  transactions,
} from "../db/schema";

/**
 * Data helpers behind `/api/shortcuts/*`.
 *
 * Server-only: the API route imports this, the browser never does. The
 * browser-facing equivalents are the `createServerFn`s in `shortcuts.fns.ts`,
 * because those carry Clerk session auth. Here the caller has already proven
 * who it is with a token, so these functions just take a `userId`.
 */

export type ShortcutAccount = {
  id: number;
  name: string;
  type: string;
  mask: string | null;
  institution: string | null;
  balance: number;
};

export type ShortcutCategory = {
  id: number;
  name: string;
  group: string;
  path: string;
};

/** Plaid accounts hang off `plaidItems`; manual ones hang off `userId`. */
export async function listAccounts(userId: string): Promise<ShortcutAccount[]> {
  const { db } = await import("../db");

  const items = await db.query.plaidItems.findMany({
    where: eq(plaidItems.userId, userId),
    with: { accounts: true },
  });

  const plaidAccounts = items.flatMap((item) =>
    item.accounts.map((account) => ({
      id: account.id,
      name: account.name,
      type: account.type,
      mask: account.mask ?? null,
      institution: item.institutionName ?? null,
      balance: Number(account.currentBalance ?? 0),
    })),
  );

  const manualAccounts = await db.query.accounts.findMany({
    where: and(eq(accounts.userId, userId), isNull(accounts.plaidItemId)),
  });

  const manual = manualAccounts.map((account) => ({
    id: account.id,
    name: account.name,
    type: account.type,
    mask: account.mask ?? null,
    institution: null,
    balance: Number(account.currentBalance ?? 0),
  }));

  return [...plaidAccounts, ...manual].sort((a, b) => a.name.localeCompare(b.name));
}

export async function listCategories(userId: string): Promise<ShortcutCategory[]> {
  const { db } = await import("../db");
  const rows = await db.query.categories.findMany({
    where: eq(categories.userId, userId),
    orderBy: [asc(categories.name)],
  });

  const byId = new Map(rows.map((row) => [row.id, row]));
  const groups = new Map(rows.filter((row) => row.parentId === null).map((r) => [r.id, r.name]));

  return rows
    .filter((row) => row.parentId !== null)
    .map((row) => {
      const group = groups.get(row.parentId as number) ?? byId.get(row.parentId as number)?.name ?? "";
      return {
        id: row.id,
        name: row.name,
        group,
        path: group ? `${group} / ${row.name}` : row.name,
      };
    });
}

export type MonthSummary = {
  month: string;
  timeZone: string | null;
  spent: number;
  income: number;
  net: number;
  budget: number;
  remaining: number;
  budgetUsedPercent: number;
  unreviewed: number;
  topCategories: Array<{ category: string; group: string | null; spent: number }>;
};

export async function monthSummary(
  userId: string,
  month?: string,
  timeZone?: string,
): Promise<MonthSummary> {
  const { db } = await import("../db");
  const { key, start, end, timeZone: resolvedZone } = monthRange(month, timeZone);

  const accountIds = (await listAccounts(userId)).map((account) => account.id);
  if (accountIds.length === 0) {
    return {
      month: key,
      timeZone: resolvedZone,
      spent: 0,
      income: 0,
      net: 0,
      budget: 0,
      remaining: 0,
      budgetUsedPercent: 0,
      unreviewed: 0,
      topCategories: [],
    };
  }

  const notSplitParent = sql`${transactions.id} NOT IN (
    SELECT DISTINCT split_parent_id FROM transactions WHERE split_parent_id IS NOT NULL
  )`;

  const inMonth: SQL[] = [
    inArray(transactions.accountId, accountIds),
    gte(transactions.date, start),
    lt(transactions.date, end),
    notSplitParent,
  ];

  const [totals] = await db
    .select({
      spent: sql<number>`CAST(COALESCE(SUM(CASE WHEN ${transactions.amount} > 0 THEN ${transactions.amount} ELSE 0 END), 0) AS REAL)`,
      income: sql<number>`CAST(COALESCE(SUM(CASE WHEN ${transactions.amount} < 0 THEN -${transactions.amount} ELSE 0 END), 0) AS REAL)`,
    })
    .from(transactions)
    .where(and(...inMonth));

  const topRows = await db
    .select({
      name: categories.name,
      parentId: categories.parentId,
      spent: sql<number>`CAST(COALESCE(SUM(${transactions.amount}), 0) AS REAL)`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...inMonth, sql`${transactions.amount} > 0`))
    .groupBy(transactions.categoryId)
    .orderBy(desc(sql`SUM(${transactions.amount})`))
    .limit(5);

  const allCategories = await db.query.categories.findMany({
    where: eq(categories.userId, userId),
    columns: { id: true, name: true },
  });
  const groupNameById = new Map(allCategories.map((row) => [row.id, row.name]));

  const [unreviewedRow] = await db
    .select({ count: sql<number>`CAST(COUNT(${transactions.id}) AS INTEGER)` })
    .from(transactions)
    .where(
      and(
        inArray(transactions.accountId, accountIds),
        eq(transactions.isReviewed, false),
        notSplitParent,
      ),
    );

  const budgetRow = await db.query.monthlyBudgets.findFirst({
    where: and(eq(monthlyBudgets.userId, userId), eq(monthlyBudgets.month, key)),
    with: { allocations: true },
  });

  let budgetCents = 0;
  if (budgetRow) {
    budgetCents = budgetRow.allocations.reduce((sum, row) => sum + row.amountCents, 0);
  } else {
    const leafCategories = await db.query.categories.findMany({
      where: eq(categories.userId, userId),
    });
    budgetCents = leafCategories
      .filter((category) => category.parentId !== null)
      .reduce((sum, category) => sum + Math.round(category.budgetAmount * 100), 0);
  }

  const spent = Number(totals?.spent ?? 0);
  const income = Number(totals?.income ?? 0);
  const budget = budgetCents / 100;

  return {
    month: key,
    timeZone: resolvedZone,
    spent: round2(spent),
    income: round2(income),
    net: round2(income - spent),
    budget: round2(budget),
    remaining: round2(budget - spent),
    budgetUsedPercent: budget > 0 ? Math.round((spent / budget) * 100) : 0,
    unreviewed: Number(unreviewedRow?.count ?? 0),
    topCategories: topRows.map((row) => ({
      category: row.name,
      group: row.parentId ? (groupNameById.get(row.parentId) ?? null) : null,
      spent: round2(Number(row.spent)),
    })),
  };
}

export type RecentTransaction = {
  id: number;
  date: string;
  merchant: string;
  amount: number;
  note: string | null;
  category: string | null;
  account: string;
  reviewed: boolean;
};

export async function recentTransactions(
  userId: string,
  limit = 10,
): Promise<RecentTransaction[]> {
  const { db } = await import("../db");
  const accountIds = (await listAccounts(userId)).map((account) => account.id);
  if (accountIds.length === 0) return [];

  const rows = await db.query.transactions.findMany({
    where: and(
      inArray(transactions.accountId, accountIds),
      sql`${transactions.splitParentId} IS NULL`,
    ),
    orderBy: [desc(transactions.date), desc(transactions.id)],
    limit: Math.min(Math.max(limit, 1), 50),
    with: { account: true, category: true },
  });

  return rows.map((row) => ({
    id: row.id,
    date: row.date.toISOString(),
    merchant: row.merchantName,
    amount: Number(row.amount),
    note: row.note,
    category: row.category?.name ?? null,
    account: row.account?.name ?? "",
    reviewed: row.isReviewed,
  }));
}

export type AddTransactionInput = {
  merchant?: string;
  amount?: number | string;
  direction?: string;
  date?: string;
  accountId?: number | string;
  account?: string;
  categoryId?: number | string;
  category?: string;
  note?: string;
  type?: string;
  reviewed?: boolean;
};

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

/**
 * Month boundaries are the one place a server-side finance API gets quietly
 * wrong: Vercel runs in UTC, so "this month" would start 6 hours late for a
 * US user. `/summary` accepts `?tz=America/Chicago`; the /shortcuts page
 * fills that in from the browser automatically. Without it we fall back to
 * MONAI_TIMEZONE and then to the server's own zone.
 */
function resolveTimeZone(requested?: string | null) {
  const candidate = requested?.trim() || process.env.MONAI_TIMEZONE?.trim();
  if (!candidate) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return undefined;
  }
}

function zoneOffsetMs(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  const asUtc = Date.UTC(
    value("year"),
    value("month") - 1,
    value("day"),
    value("hour") % 24,
    value("minute"),
    value("second"),
  );
  return asUtc - date.getTime();
}

/** Midnight on the 1st of a month, expressed in the given IANA zone. */
function zonedMonthStart(year: number, monthIndex: number, timeZone: string) {
  const utcGuess = Date.UTC(year, monthIndex, 1);
  return new Date(utcGuess - zoneOffsetMs(new Date(utcGuess), timeZone));
}

function monthRange(month?: string, timeZone?: string) {
  const tz = resolveTimeZone(timeZone);
  const now = new Date();
  const match = /^(\d{4})-(\d{2})$/.exec(month?.trim() ?? "");

  let year = now.getFullYear();
  let monthIndex = now.getMonth();

  if (match) {
    year = Number(match[1]);
    monthIndex = Number(match[2]) - 1;
  } else if (tz) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(now);
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
    year = value("year");
    monthIndex = value("month") - 1;
  }

  return {
    key: `${year}-${String(monthIndex + 1).padStart(2, "0")}`,
    timeZone: tz ?? null,
    start: tz ? zonedMonthStart(year, monthIndex, tz) : new Date(year, monthIndex, 1),
    end: tz ? zonedMonthStart(year, monthIndex + 1, tz) : new Date(year, monthIndex + 1, 1),
  };
}

function parseAmount(value: AddTransactionInput["amount"]) {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return Number.NaN;
  // Tolerate "$12.34", "-12,34" and stray spaces from Siri dictation.
  const cleaned = value.replace(/[^0-9.,-]/g, "").replace(",", ".");
  return Number(cleaned);
}

function parseDate(value?: string) {
  if (!value?.trim()) return new Date();
  const raw = value.trim();
  const dayOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const date = dayOnly
    ? new Date(Number(dayOnly[1]), Number(dayOnly[2]) - 1, Number(dayOnly[3]), 12)
    : new Date(raw);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

async function resolveAccountId(userId: string, input: AddTransactionInput) {
  const { db } = await import("../db");
  const owned = await listAccounts(userId);

  const requestedId = Number(input.accountId);
  if (Number.isFinite(requestedId) && requestedId > 0) {
    const found = owned.find((account) => account.id === requestedId);
    if (!found) throw new ApiError(400, `No account with id ${requestedId}`);
    return found.id;
  }

  const name = input.account?.trim().toLowerCase();
  if (name) {
    const match =
      owned.find((account) => account.name.toLowerCase() === name) ??
      owned.find((account) => account.name.toLowerCase().includes(name)) ??
      owned.find((account) => (account.mask ?? "").toLowerCase() === name);
    if (match) return match.id;
  }

  // Default: the first cash-ish account, otherwise any account at all.
  const fallback =
    owned.find((account) => account.type === "cash") ??
    owned.find((account) => account.type === "credit") ??
    owned[0];
  if (fallback) return fallback.id;

  // Nothing linked yet: create a zero-balance manual wallet so the first
  // Shortcut still works. It never touches net worth (balance stays 0).
  const [created] = await db
    .insert(accounts)
    .values({ name: "Cash", type: "cash", currentBalance: 0, userId, plaidItemId: null })
    .returning();
  return created.id;
}

async function resolveCategoryId(userId: string, input: AddTransactionInput) {
  const { db } = await import("../db");
  const leaves = await db.query.categories.findMany({
    where: and(eq(categories.userId, userId)),
  });
  const leafOnly = leaves.filter((row) => row.parentId !== null);

  const requestedId = Number(input.categoryId);
  if (Number.isFinite(requestedId) && requestedId > 0) {
    const found = leafOnly.find((row) => row.id === requestedId);
    if (!found) throw new ApiError(400, `No leaf category with id ${requestedId}`);
    return found.id;
  }

  const needle = input.category?.trim().toLowerCase();
  if (!needle) return null;

  const match =
    leafOnly.find((row) => row.name.toLowerCase() === needle) ??
    leafOnly.find((row) => row.name.toLowerCase().includes(needle));
  return match?.id ?? null;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function addShortcutTransaction(userId: string, input: AddTransactionInput) {
  const { db } = await import("../db");

  const merchant = input.merchant?.trim();
  if (!merchant) throw new ApiError(400, "merchant is required");

  const rawAmount = parseAmount(input.amount);
  if (!Number.isFinite(rawAmount) || rawAmount === 0) {
    throw new ApiError(400, "amount must be a non-zero number");
  }

  const typeInput = (input.type ?? input.direction ?? "").trim().toLowerCase();
  const wantsIncome = typeInput === "income" || rawAmount < 0;
  const type: "regular" | "income" | "transfer" =
    typeInput === "transfer" ? "transfer" : wantsIncome ? "income" : "regular";

  // Monai's convention (inherited from Plaid): positive = money out.
  const amount = round2(wantsIncome ? -Math.abs(rawAmount) : Math.abs(rawAmount));

  const [accountId, categoryId] = await Promise.all([
    resolveAccountId(userId, input),
    type === "regular" ? resolveCategoryId(userId, input) : Promise.resolve(null),
  ]);

  const [created] = await db
    .insert(transactions)
    .values({
      accountId,
      categoryId,
      name: merchant,
      merchantName: merchant,
      amount,
      date: parseDate(input.date),
      note: input.note?.trim() || null,
      isReviewed: input.reviewed ?? false,
      transactionType: type,
    })
    .returning();

  const account = (await listAccounts(userId)).find((row) => row.id === accountId);
  const category = categoryId
    ? (await listCategories(userId)).find((row) => row.id === categoryId)
    : null;

  return {
    id: created.id,
    date: created.date.toISOString(),
    merchant: created.merchantName,
    amount: created.amount,
    type,
    account: account?.name ?? "",
    category: category?.path ?? null,
  };
}
