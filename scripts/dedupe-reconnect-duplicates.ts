/**
 * Remove duplicate transactions created by a re-link that replayed full history
 * with brand-new Plaid transaction ids.
 *
 * A reconnect used to wipe the sync cursor, so Plaid returned the whole history
 * again under new ids. The old dedupe rule exempted same-account same-day
 * matches, so every replayed row was inserted a second time (bare, unreviewed)
 * next to the original (categorized, reviewed). Re-linked items also report the
 * posted date instead of the authorized date, so the replay copies can sit 1-4
 * days away from the original.
 *
 * Matching is one-to-one and nearest-date first: a replayed row pairs with at
 * most one older original in the same account with the same amount and vendor
 * within `--window-days`. Originals keep their category, note, review state and
 * splits; only the newer copy is deleted. Two genuine same-day same-amount
 * charges survive because the original can only absorb one copy.
 *
 * Usage (dry run is the default):
 *   bun scripts/dedupe-reconnect-duplicates.ts
 *   bun scripts/dedupe-reconnect-duplicates.ts --apply
 *
 * Options:
 *   --apply             delete the duplicate rows (default: report only)
 *   --item <id>         only this plaid_items.id
 *   --window-days <n>   max day drift between original and replay (default 7)
 *   --min-id <id>       first transactions.id inserted by the replay (required;
 *                       rows below it are originals and are never deleted)
 *   --backup <path>     where to write the deleted rows as JSON
 *                       (default: ./data/backups/reconnect-duplicates-<timestamp>.json)
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/db";
import { plaidItems, transactions } from "../src/db/schema";
import { amountCents, utcDayMs, vendorsMatch } from "../src/server/transactions.dedupe";

const args = Bun.argv.slice(2);
const apply = args.includes("--apply");
const flagValue = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const itemFilter = flagValue("--item") ? Number(flagValue("--item")) : null;
const windowDays = Number(flagValue("--window-days") ?? 7);
const minId = flagValue("--min-id") ? Number(flagValue("--min-id")) : null;
const backupPath =
  flagValue("--backup") ??
  `./data/backups/reconnect-duplicates-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;

type Row = {
  id: number;
  accountId: number;
  amount: number;
  date: Date;
  vendor: string;
  plaidTransactionId: string | null;
  isReviewed: boolean;
  categoryId: number | null;
  note: string | null;
  ruleId: number | null;
  splitParentId: number | null;
};

const hasState = (row: Row) =>
  row.isReviewed ||
  row.categoryId != null ||
  row.note != null ||
  row.ruleId != null;

async function main() {
  const items = await db.query.plaidItems.findMany({
    where: itemFilter ? eq(plaidItems.id, itemFilter) : undefined,
  });
  if (!items.length) {
    console.log("No Plaid items matched.");
    return;
  }
  const itemIds = new Set(items.map((item) => item.id));

  const accountRows = await db.query.accounts.findMany();
  const itemByAccount = new Map<number, number>();
  for (const account of accountRows) {
    if (account.plaidItemId != null) {
      itemByAccount.set(account.id, account.plaidItemId);
    }
  }

  const raw = await db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      amount: transactions.amount,
      date: transactions.date,
      merchantName: transactions.merchantName,
      name: transactions.name,
      plaidTransactionId: transactions.plaidTransactionId,
      isReviewed: transactions.isReviewed,
      categoryId: transactions.categoryId,
      note: transactions.note,
      ruleId: transactions.ruleId,
      splitParentId: transactions.splitParentId,
    })
    .from(transactions)
    .orderBy(transactions.id);

  const rows: Row[] = raw.map((row) => ({
    id: row.id,
    accountId: row.accountId,
    amount: Number(row.amount),
    date: row.date instanceof Date ? row.date : new Date(Number(row.date) * 1000),
    vendor: String(row.merchantName || row.name || ""),
    plaidTransactionId: row.plaidTransactionId,
    isReviewed: Boolean(row.isReviewed),
    categoryId: row.categoryId,
    note: row.note,
    ruleId: row.ruleId,
    splitParentId: row.splitParentId,
  }));

  const scoped = rows.filter(
    (row) =>
      row.splitParentId == null &&
      itemByAccount.get(row.accountId) != null &&
      itemIds.has(itemByAccount.get(row.accountId)!),
  );

  // Split points: rows inserted at or after `cutoff` are replay candidates,
  // earlier rows are the originals that must be preserved.
  const cutoff = minId ?? 0;
  if (cutoff <= 0) {
    console.log(
      "Missing --min-id: pass the first transactions.id inserted by the replay " +
        "(every row at/after it is treated as a replay copy).",
    );
    process.exit(1);
  }
  const originals = scoped.filter((row) => row.id < cutoff);
  const replay = scoped.filter((row) => row.id >= cutoff);

  type Pair = { original: Row; copy: Row; dayDiff: number };
  const pairs: Pair[] = [];
  for (const copy of replay) {
    for (const original of originals) {
      if (original.accountId !== copy.accountId) continue;
      if (!hasState(original)) continue;
      if (amountCents(original.amount) !== amountCents(copy.amount)) continue;
      if (!vendorsMatch(original.vendor, copy.vendor)) continue;
      const dayDiff = Math.abs(utcDayMs(original.date) - utcDayMs(copy.date)) / 86_400_000;
      if (dayDiff > windowDays) continue;
      pairs.push({ original, copy, dayDiff });
    }
  }

  // Nearest date first: an exact-day replay copy always wins over a drifted one.
  pairs.sort(
    (a, b) =>
      a.dayDiff - b.dayDiff ||
      a.original.id - b.original.id ||
      a.copy.id - b.copy.id,
  );

  const usedOriginals = new Set<number>();
  const usedCopies = new Set<number>();
  const accepted: Pair[] = [];
  for (const pair of pairs) {
    if (usedOriginals.has(pair.original.id) || usedCopies.has(pair.copy.id)) continue;
    usedOriginals.add(pair.original.id);
    usedCopies.add(pair.copy.id);
    accepted.push(pair);
  }

  const kept = replay.filter((row) => !usedCopies.has(row.id));
  const dropIds = [...usedCopies];

  console.log(`Items: ${[...itemIds].join(", ")}`);
  console.log(
    `Scanned ${rows.length} row(s): ${originals.length} pre-replay, ${replay.length} replay (id >= ${cutoff}).`,
  );
  console.log(`Duplicate replay rows to remove: ${accepted.length}`);
  const diffHistogram: Record<number, number> = {};
  for (const pair of accepted) {
    diffHistogram[pair.dayDiff] = (diffHistogram[pair.dayDiff] ?? 0) + 1;
  }
  if (accepted.length) {
    console.log(
      `  by day drift: ${Object.entries(diffHistogram)
        .map(([days, count]) => `${days}d=${count}`)
        .join(", ")}`,
    );
  }

  const nameByAccount = new Map(accountRows.map((a) => [a.id, a.name]));
  const byAccount = new Map<number, { drop: number; keep: number }>();
  for (const pair of accepted) {
    const entry = byAccount.get(pair.copy.accountId) ?? { drop: 0, keep: 0 };
    entry.drop += 1;
    byAccount.set(pair.copy.accountId, entry);
  }
  for (const row of kept) {
    const entry = byAccount.get(row.accountId) ?? { drop: 0, keep: 0 };
    entry.keep += 1;
    byAccount.set(row.accountId, entry);
  }
  console.log("\nPer account (delete / keep):");
  for (const [accountId, entry] of [...byAccount.entries()].sort((a, b) => a[0] - b[0])) {
    console.log(
      `  ${String(accountId).padStart(3)} ${(nameByAccount.get(accountId) ?? "?").padEnd(16)} ` +
        `${String(entry.drop).padStart(4)} / ${entry.keep}`,
    );
  }

  const sample = accepted.slice(0, 10);
  if (sample.length) {
    console.log("\nSample pairs (keep <- drop):");
    for (const { original, copy, dayDiff } of sample) {
      console.log(
        `  keep #${original.id} ${original.date.toISOString().slice(0, 10)} ` +
          `${original.amount.toFixed(2).padStart(9)} ${original.vendor.slice(0, 30).padEnd(30)}` +
          ` <- drop #${copy.id} ${copy.date.toISOString().slice(0, 10)} (drift ${dayDiff}d)`,
      );
    }
  }

  const keptBare = kept.filter((row) => !hasState(row));
  console.log(`\nReplay rows kept (not matched): ${kept.length} (${keptBare.length} bare)`);

  let splitLegIds: number[] = [];
  if (dropIds.length) {
    const legs = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(inArray(transactions.splitParentId, dropIds));
    splitLegIds = legs.map((leg) => leg.id);
  }
  if (splitLegIds.length) {
    console.log(`Split legs to remove with their parents: ${splitLegIds.length}`);
  }

  if (!apply) {
    console.log("\nDry run. Re-run with --apply to delete these rows.");
    return;
  }

  if (dropIds.length) {
    const droppedRows = await db
      .select()
      .from(transactions)
      .where(inArray(transactions.id, [...dropIds, ...splitLegIds]));
    mkdirSync(dirname(backupPath), { recursive: true });
    writeFileSync(
      backupPath,
      JSON.stringify({ createdAt: new Date().toISOString(), droppedRows }, null, 2),
    );
    console.log(`Backup written: ${backupPath}`);

    if (splitLegIds.length) {
      await db.delete(transactions).where(inArray(transactions.id, splitLegIds));
    }
    const deleted = await db
      .delete(transactions)
      .where(inArray(transactions.id, dropIds))
      .returning({ id: transactions.id });
    console.log(`Deleted ${deleted.length} duplicate row(s).`);
  } else {
    console.log("Nothing to delete.");
  }
}

await main();
process.exit(0);
