import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, MaximizeIcon, MinimizeIcon } from "lucide-react";
import { useMemo } from "react";
import { ReviewTable } from "../../shared/ReviewTable";
import type { DashboardCategoriesData, DashboardTransactionsData } from "./dashboard.types";

export function DashboardTransactionsCard({
  categories,
  transactions,
  expanded = false,
  onToggleExpand,
}: {
  categories: DashboardCategoriesData;
  transactions: DashboardTransactionsData;
  /** True while the card owns the whole dashboard grid. */
  expanded?: boolean;
  onToggleExpand?: () => void;
}) {
  const reviewTransactions = useMemo(
    () => transactions.filter((tx) => !tx.isReviewed),
    [transactions],
  );

  return (
    <div
      className={[
        "flex flex-col overflow-hidden rounded-2xl bg-card",
        expanded
          ? "h-full min-h-[24rem]"
          : "h-[min(40rem,70vh)] min-h-[24rem] xl:h-full",
      ].join(" ")}
    >
      <div className="flex items-center justify-between gap-3 border-b border-divider/30 px-6 py-4">
        <h2 className="font-bold text-sm">Transactions to review</h2>
        <div className="flex shrink-0 items-center gap-3">
          <Link
            to="/transactions"
            className="flex min-h-6 items-center gap-1 text-xs text-default-400 transition-colors hover:text-foreground"
          >
            View all <ChevronRightIcon size={14} />
          </Link>
          {onToggleExpand ? (
            <button
              type="button"
              onClick={onToggleExpand}
              aria-pressed={expanded}
              aria-label={expanded ? "Collapse transactions" : "Expand transactions"}
              title={expanded ? "Collapse" : "Expand to full dashboard"}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-divider/60 text-default-400 transition-colors hover:bg-content2 hover:text-foreground"
            >
              {expanded ? <MinimizeIcon size={14} /> : <MaximizeIcon size={14} />}
            </button>
          ) : null}
        </div>
      </div>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <ReviewTable transactions={reviewTransactions} categories={categories} variant="dashboard" />
      </div>
    </div>
  );
}
