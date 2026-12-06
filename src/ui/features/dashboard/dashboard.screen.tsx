import { useEffect, useState } from "react";

import { useTimeTravel } from "../../hooks/useTimeTravel";
import { BudgetSummaryCard } from "./BudgetSummaryCard";
import { DashboardTransactionsCard } from "./DashboardTransactionsCard";
import { useDashboardMetrics } from "./dashboard.hooks";
import type {
  DashboardAccountsData,
  DashboardBudgetsData,
  DashboardCategoriesData,
  DashboardNetWorthData,
  DashboardTransactionsData,
} from "./dashboard.types";
import { NetWorthCard } from "./NetWorthCard";
import { TopCategoriesCard } from "./TopCategoriesCard";
import { UpcomingPaymentsCard } from "./UpcomingPaymentsCard";

export function DashboardScreen({
  categories,
  transactions,
  accounts,
  netWorthHistory,
  budgets,
}: {
  categories: DashboardCategoriesData;
  transactions: DashboardTransactionsData;
  accounts: DashboardAccountsData;
  netWorthHistory: DashboardNetWorthData;
  budgets: DashboardBudgetsData;
}) {
  const { viewDate } = useTimeTravel();
  // Expanded = the review queue takes the whole dashboard, which is what you
  // want when you are actually working through it instead of glancing at it.
  const [transactionsExpanded, setTransactionsExpanded] = useState(false);

  // Escape is the cheap exit from a full-bleed panel.
  useEffect(() => {
    if (!transactionsExpanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTransactionsExpanded(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [transactionsExpanded]);
  const metrics = useDashboardMetrics({
    categories,
    transactions,
    accounts,
    netWorthHistory,
    budgets,
    viewDate,
  });

  return (
    <div
      className={
        // Expanded needs a definite height at every breakpoint, so the root
        // fills the main area instead of hugging its content.
        transactionsExpanded
          ? "flex min-h-0 flex-1 flex-col gap-5"
          : "flex flex-col gap-5 xl:min-h-0 xl:flex-1"
      }
    >
      {/* The dashboard had no h1 and its cards started at h5, so the document
          outline was unusable for screen-reader navigation. */}
      <h1 className="sr-only">Dashboard</h1>

      {transactionsExpanded ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <DashboardTransactionsCard
            transactions={transactions}
            categories={categories}
            expanded
            onToggleExpand={() => setTransactionsExpanded(false)}
          />
        </div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-1 items-stretch gap-5 xl:grid-cols-3">
            <div className="xl:col-span-2">
              <NetWorthCard
                hasAccounts={accounts.length > 0}
                netWorth={metrics.netWorth}
                totalAssets={metrics.totalAssets}
                totalDebts={metrics.totalDebts}
                chartData={metrics.netWorthChartData}
              />
            </div>

            <BudgetSummaryCard
              totalBudgeted={metrics.totalBudgeted}
              totalSpent={metrics.totalSpent}
              totalLeft={metrics.totalLeft}
              expectedIncome={metrics.expectedIncome}
              actualIncome={metrics.actualIncome}
              remainingToAssignCents={metrics.remainingToAssignCents}
              isZeroBasedBalanced={metrics.isZeroBasedBalanced}
              overBudget={metrics.overBudget}
            />
          </div>

          <div className="grid min-h-[24rem] grid-cols-1 items-stretch gap-5 xl:min-h-0 xl:flex-1 xl:grid-cols-3 xl:grid-rows-[minmax(0,1fr)]">
            <div className="flex h-full min-h-0 flex-col xl:col-span-2">
              <DashboardTransactionsCard
                transactions={transactions}
                categories={categories}
                onToggleExpand={() => setTransactionsExpanded(true)}
              />
            </div>

            <div className="flex min-h-0 flex-col gap-5 overflow-y-auto">
              <TopCategoriesCard topGroups={metrics.topGroups} />
              <UpcomingPaymentsCard />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
