import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";

import { accounts, categories, transactions } from "../db/schema";

/**
 * Read-only queries behind the assistant's tools.
 *
 * Kept provider-neutral: the pi agent registers TypeBox tool wrappers around
 * these, so the SQL is testable and reviewable without going through a model.
 */

/**
 * Amount sign convention in this database: Plaid's `amount` is stored as-is,
 * so money OUT (a purchase) is POSITIVE and money IN (income, refunds) is
 * NEGATIVE. Verified against Turso: November regular rows are all positive and
 * match the dashboard's "SPENT" figure.
 */
const MONEY_OUT = sql`${transactions.amount} > 0`;

function toDate(value: string) {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function ownedTransactions(userId: string) {
  // Transactions belong to the user through their account's Plaid item,
  // or directly for manual accounts (accounts.userId).
  return and(
    sql`(${accounts.userId} = ${userId} or exists (
      select 1 from plaid_items pi
      where pi.id = ${accounts.plaidItemId} and pi.user_id = ${userId}
    ))`,
    isNull(transactions.splitParentId),
  );
}

async function getDb() {
  const { db } = await import("../db");
  return db;
}

export type DateRange = {
  startDate: string;
  endDate: string;
  categoryName?: string;
};

export async function spendingByCategoryQuery(userId: string, input: DateRange) {
  const db = await getDb();
  const start = toDate(input.startDate);
  const end = toDate(input.endDate);

  const rows = await db
    .select({
      category: sql<string>`coalesce(${categories.name}, 'Uncategorized')`,
      total: sql<number>`round(sum(${transactions.amount}), 2)`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        ownedTransactions(userId),
        eq(transactions.transactionType, "regular"),
        MONEY_OUT,
        start ? gte(transactions.date, start) : undefined,
        end ? sql`${transactions.date} <= ${Math.floor(end.getTime() / 1000)}` : undefined,
        input.categoryName
          ? sql`lower(${categories.name}) = lower(${input.categoryName})`
          : undefined,
      ),
    )
    .groupBy(categories.name)
    .orderBy(desc(sql`sum(${transactions.amount})`));

  return {
    startDate: input.startDate,
    endDate: input.endDate,
    total: Number(rows.reduce((sum, row) => sum + Number(row.total ?? 0), 0).toFixed(2)),
    transactionCount: rows.reduce((sum, row) => sum + Number(row.count ?? 0), 0),
    categories: rows.map((row) => ({
      category: row.category,
      amount: Number(Number(row.total ?? 0).toFixed(2)),
      count: Number(row.count ?? 0),
    })),
  };
}

export async function topMerchantsQuery(userId: string, input: DateRange) {
  const db = await getDb();
  const start = toDate(input.startDate);
  const end = toDate(input.endDate);

  const rows = await db
    .select({
      merchant: transactions.merchantName,
      total: sql<number>`round(sum(${transactions.amount}), 2)`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        ownedTransactions(userId),
        eq(transactions.transactionType, "regular"),
        MONEY_OUT,
        start ? gte(transactions.date, start) : undefined,
        end ? sql`${transactions.date} <= ${Math.floor(end.getTime() / 1000)}` : undefined,
        input.categoryName
          ? sql`exists (select 1 from categories c2 where c2.id = ${transactions.categoryId} and lower(c2.name) = lower(${input.categoryName}))`
          : undefined,
      ),
    )
    .groupBy(transactions.merchantName)
    .orderBy(desc(sql`sum(${transactions.amount})`))
    .limit(10);

  return {
    startDate: input.startDate,
    endDate: input.endDate,
    merchants: rows.map((row) => ({
      merchant: row.merchant,
      amount: Number(Number(row.total ?? 0).toFixed(2)),
      count: Number(row.count ?? 0),
    })),
  };
}

export async function searchTransactionsQuery(
  userId: string,
  input: { query: string; limit?: number },
) {
  const db = await getDb();
  const needle = `%${input.query.toLowerCase()}%`;

  const rows = await db
    .select({
      id: transactions.id,
      date: transactions.date,
      merchant: transactions.merchantName,
      amount: transactions.amount,
      category: sql<string>`coalesce(${categories.name}, 'Uncategorized')`,
      note: transactions.note,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        ownedTransactions(userId),
        sql`(lower(${transactions.merchantName}) like ${needle} or lower(coalesce(${transactions.note}, '')) like ${needle})`,
      ),
    )
    .orderBy(desc(transactions.date))
    .limit(input.limit ?? 20);

  return {
    transactions: rows.map((row) => ({
      id: row.id,
      date: row.date ? new Date(row.date).toISOString().slice(0, 10) : "",
      merchant: row.merchant,
      amount: Number(Number(row.amount ?? 0).toFixed(2)),
      category: row.category,
      note: row.note ?? null,
    })),
  };
}

export async function accountOverviewQuery(userId: string) {
  const db = await getDb();

  const rows = await db
    .select({
      name: accounts.name,
      type: accounts.type,
      balance: accounts.currentBalance,
    })
    .from(accounts)
    .where(
      sql`${accounts.userId} = ${userId} or exists (
        select 1 from plaid_items pi
        where pi.id = ${accounts.plaidItemId} and pi.user_id = ${userId}
      )`,
    )
    .orderBy(desc(accounts.currentBalance));

  const byType = new Map<string, number>();
  for (const row of rows) {
    byType.set(row.type, (byType.get(row.type) ?? 0) + Number(row.balance ?? 0));
  }

  return {
    accounts: rows.map((row) => ({
      name: row.name,
      type: row.type,
      balance: Number(Number(row.balance ?? 0).toFixed(2)),
    })),
    byType: [...byType.entries()].map(([type, balance]) => ({
      type,
      balance: Number(balance.toFixed(2)),
    })),
  };
}

export async function monthlyTrendQuery(userId: string, input: { months?: number }) {
  const db = await getDb();
  const monthLimit = input.months ?? 6;

  const rows = await db
    .select({
      month: sql<string>`strftime('%Y-%m', ${transactions.date}, 'unixepoch')`,
      spend: sql<number>`round(coalesce(sum(case when ${MONEY_OUT} and ${transactions.transactionType} = 'regular' then ${transactions.amount} else 0 end), 0), 2)`,
      income: sql<number>`round(coalesce(sum(case when ${transactions.transactionType} = 'income' then -${transactions.amount} else 0 end), 0), 2)`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(ownedTransactions(userId))
    .groupBy(sql`strftime('%Y-%m', ${transactions.date}, 'unixepoch')`)
    .orderBy(desc(sql`strftime('%Y-%m', ${transactions.date}, 'unixepoch')`))
    .limit(monthLimit);

  return {
    months: rows.map((row) => ({
      month: row.month,
      spend: Number(row.spend ?? 0),
      income: Number(row.income ?? 0),
      count: Number(row.count ?? 0),
    })),
  };
}

/** Debt accounts store money owed; everything else is an asset. */
const DEBT_TYPES = new Set(["credit", "loan"]);

function dayKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate(),
  ).padStart(2, "0")}`;
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Net worth over time, split by account type.
 *
 * The transactions tools can explain spending but not why net worth moved, and
 * "investments are up 40k but net worth only 10k" is the question the assistant
 * kept failing on: the missing half of the answer is the balance history of the
 * other account types (cash drained, debt grown). This mirrors the dashboard's
 * net-worth series (daily observations, latest value carried forward, live
 * balance on today) and adds the per-type split plus start/end change.
 */
export async function netWorthTrendQuery(
  userId: string,
  input: { months?: number },
) {
  const db = await getDb();
  const months = Math.min(Math.max(Math.round(input.months ?? 12), 1), 24);

  const ownedAccounts = await db.query.accounts.findMany({
    where: sql`${accounts.userId} = ${userId} or exists (
      select 1 from plaid_items pi
      where pi.id = ${accounts.plaidItemId} and pi.user_id = ${userId}
    )`,
    with: { historicalBalances: true },
  });

  const now = new Date();
  const today = dayKey(now);
  const cutoff = now.getTime() - months * 31 * 24 * 60 * 60 * 1000;

  const days = new Set<string>([today]);
  for (const account of ownedAccounts) {
    for (const point of account.historicalBalances) {
      const at = new Date(point.date);
      if (at.getTime() >= cutoff) days.add(dayKey(at));
    }
  }
  const sortedDays = [...days].sort();

  // type -> day -> summed balance. Each account carries its last observation
  // forward, and today always uses the live balance.
  const byTypeDay = new Map<string, Map<string, number>>();
  for (const account of ownedAccounts) {
    const type = account.type || "other";
    const latest = new Map<string, number>();
    for (const point of account.historicalBalances) {
      const at = new Date(point.date);
      if (at.getTime() < cutoff) continue;
      latest.set(dayKey(at), point.balance);
    }
    latest.set(today, account.currentBalance);

    const bucket = byTypeDay.get(type) ?? new Map<string, number>();
    let carried: number | null = null;
    for (const day of sortedDays) {
      const observed = latest.get(day);
      if (observed != null) carried = observed;
      if (carried == null) continue;
      bucket.set(day, (bucket.get(day) ?? 0) + carried);
    }
    byTypeDay.set(type, bucket);
  }

  const series = sortedDays.map((day) => {
    const byType: Record<string, number> = {};
    let assets = 0;
    let debts = 0;
    for (const [type, buckets] of byTypeDay) {
      const balance = buckets.get(day);
      if (balance == null || balance === 0) continue;
      byType[type] = round(Math.abs(balance));
      if (DEBT_TYPES.has(type)) debts += Math.abs(balance);
      else assets += balance;
    }
    return {
      day,
      netWorth: round(assets - debts),
      assets: round(assets),
      debts: round(debts),
      byType,
    };
  });

  const firstWithData = series.findIndex((point) => point.assets !== 0 || point.debts !== 0);
  const history = firstWithData === -1 ? [] : series.slice(firstWithData);

  if (history.length === 0) {
    return { months, history: [], message: "No balance history recorded yet." };
  }

  const start = history[0]!;
  const latest = history[history.length - 1]!;
  const types = new Set([...Object.keys(start.byType), ...Object.keys(latest.byType)]);
  const changeByType: Record<string, number> = {};
  for (const type of types) {
    changeByType[type] = round((latest.byType[type] ?? 0) - (start.byType[type] ?? 0));
  }

  // One row per month (the last observed day in it) keeps the answer small.
  const monthRows = new Map<string, (typeof history)[number]>();
  for (const point of history) monthRows.set(point.day.slice(0, 7), point);
  const monthly = [...monthRows.entries()].map(([month, point]) => ({
    month,
    date: point.day,
    netWorth: point.netWorth,
    assets: point.assets,
    debts: point.debts,
    byType: point.byType,
  }));

  return {
    months,
    window: { start: start.day, end: latest.day },
    latest: {
      date: latest.day,
      netWorth: latest.netWorth,
      assets: latest.assets,
      debts: latest.debts,
      byType: latest.byType,
    },
    change: {
      netWorth: round(latest.netWorth - start.netWorth),
      assets: round(latest.assets - start.assets),
      debts: round(latest.debts - start.debts),
      byType: changeByType,
    },
    monthly,
  };
}
