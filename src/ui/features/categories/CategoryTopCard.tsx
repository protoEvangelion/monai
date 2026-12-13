import { Card, CardContent } from "@heroui/react";
import { CheckCircle2Icon, AlertTriangleIcon, InfoIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatCurrency } from "../../../lib/format";
import { centsToDollars } from "./categories.utils";
import { EditIncomeField } from "./EditIncomeField";

function BulletMetric({
  title,
  actualLabel,
  targetLabel,
  actual,
  target,
  variant,
}: {
  title: string;
  actualLabel: string;
  targetLabel: string;
  actual: number;
  target: number;
  variant: "income" | "spending";
}) {
  const maxValue = Math.max(actual, target, 1);
  const fillPercent = Math.min(100, (actual / maxValue) * 100);
  const targetPercent = Math.min(100, (target / maxValue) * 100);
  const delta = variant === "income" ? actual - target : target - actual;
  const isComplete = Math.abs(delta) < 0.005;
  const isBad = variant === "spending" && delta < 0;
  const isWarning = variant === "income" && delta < 0;
  const fillClass =
    variant === "income"
      ? actual >= target && target > 0
        ? "bg-success"
        : "bg-[#0ea5e9]"
      : actual > target && target > 0
        ? "bg-danger"
        : "bg-success";
  const deltaLabel = isComplete
    ? variant === "income"
      ? "on plan"
      : "on budget"
    : variant === "income"
      ? delta > 0
        ? `${formatCurrency(delta)} over plan`
        : `${formatCurrency(Math.abs(delta))} remaining`
      : isBad
        ? `${formatCurrency(Math.abs(delta))} over`
        : `${formatCurrency(delta)} left`;

  return (
    <div className="rounded-xl border border-divider/50 bg-background/55 p-3">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-default-400">
          {title}
        </p>
        <span
          className={`shrink-0 text-[11px] font-bold ${
            isComplete
              ? "text-success"
              : isBad
                ? "text-danger"
                : isWarning
                  ? "text-warning"
                  : "text-success"
          }`}
        >
          {deltaLabel}
        </span>
      </div>

      <div
        aria-label={`${title}: ${actualLabel}, ${targetLabel}`}
        className="relative h-5 overflow-hidden rounded-full border border-divider/50 bg-default-100 shadow-inner"
      >
        <div className={`h-full rounded-full ${fillClass}`} style={{ width: `${fillPercent}%` }} />
        <div
          className="absolute top-[-2px] h-7 w-0.5 rounded-full bg-foreground shadow-sm"
          style={{ left: `calc(${targetPercent}% - 1px)` }}
        />
      </div>

      <div className="mt-2 flex items-baseline justify-between gap-3 text-[11px] font-medium text-default-400">
        <span className="min-w-0 truncate text-left">{actualLabel}</span>
        <span className="min-w-0 truncate text-right">{targetLabel}</span>
      </div>
    </div>
  );
}

export function CategoryTopCard({
  expectedIncome,
  actualIncome,
  totalSpent,
  totalBudget,
  remainingToAssignCents,
  incomeInput,
  savingIncome,
  onIncomeInputChange,
  onSaveIncome,
}: {
  expectedIncome: number;
  actualIncome: number;
  totalSpent: number;
  totalBudget: number;
  remainingToAssignCents: number;
  incomeInput: string;
  savingIncome: boolean;
  onIncomeInputChange: (value: string) => void;
  onSaveIncome: () => void;
}) {
  const isBalanced = remainingToAssignCents === 0 && expectedIncome > 0;
  const isOverAssigned = remainingToAssignCents < 0;
  const remainingToAssign = centsToDollars(Math.abs(remainingToAssignCents));
  const incomeChanged = Math.max(0, Number(incomeInput) || 0) !== expectedIncome;

  const realityBalanceRaw = actualIncome - totalSpent;
  const realityBalance = Math.abs(realityBalanceRaw) < 0.005 ? 0 : realityBalanceRaw;

  const statusLabel = isBalanced
    ? "Balanced"
    : isOverAssigned
      ? `${formatCurrency(remainingToAssign)} overassigned`
      : `${formatCurrency(remainingToAssign)} left to assign`;
  const statusDetail = isBalanced
    ? "Every dollar assigned"
    : isOverAssigned
      ? "Reduce allocations"
      : "Assign remaining income";

  const [infoOpen, setInfoOpen] = useState(false);
  const infoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!infoOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event instanceof PointerEvent && infoRef.current?.contains(event.target as Node)) {
        return;
      }
      setInfoOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [infoOpen]);

  return (
    <Card className="border border-divider/60 bg-content1 shadow-none">
      <CardContent className="p-0">
        <div
          className={`relative border-l-4 ${
            isBalanced
              ? "border-l-success"
              : isOverAssigned
                ? "border-l-danger"
                : "border-l-warning"
          }`}
        >
          <div className="grid gap-4 px-4 py-4 md:grid-cols-2 md:items-start lg:grid-cols-3">
            {/* Status */}
            <div className="flex min-w-0 items-center gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                  isBalanced
                    ? "bg-success-soft text-success"
                    : isOverAssigned
                      ? "bg-danger-soft text-danger"
                      : "bg-warning-soft text-warning"
                }`}
              >
                {isBalanced ? <CheckCircle2Icon size={22} /> : <AlertTriangleIcon size={22} />}
              </div>
              <div className="relative min-w-0">
                <div className="flex items-center gap-x-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.1em] text-default-500 sm:tracking-[0.22em]">
                  <span>Zero-Based Budget</span>
                  <button
                    type="button"
                    aria-label="About zero-based budgeting"
                    aria-expanded={infoOpen}
                    onClick={() => setInfoOpen((open) => !open)}
                    className="-my-1.5 inline-flex h-7 w-7 items-center justify-center rounded-full text-default-500 transition-colors hover:text-primary"
                  >
                    <InfoIcon size={12} />
                  </button>
                </div>
                <p
                  className={`text-lg font-black leading-tight sm:text-xl ${
                    isBalanced ? "text-success" : isOverAssigned ? "text-danger" : "text-warning"
                  }`}
                >
                  {statusLabel}
                </p>
                <p className="truncate text-xs text-default-500">{statusDetail}</p>
                {infoOpen ? (
                  <div
                    ref={infoRef}
                    role="dialog"
                    aria-label="About zero-based budgeting"
                    className="absolute left-0 top-full z-30 mt-2 w-[min(18rem,calc(100vw-8.5rem))] rounded-xl border border-divider/60 bg-background p-3 text-left text-sm normal-case tracking-normal text-default-700 shadow-xl ring-1 ring-black/5"
                  >
                    <p className="text-sm font-bold text-foreground">Why zero-based budgeting?</p>
                    <p className="mt-1.5 leading-5 text-default-500">
                      This view helps you give every expected income dollar a job before the month
                      starts, so the plan is intentional instead of reactive.
                    </p>
                    <p className="mt-2">See immediately whether income is fully assigned.</p>
                    <p className="mt-1">Catch overbudgeting before spending begins.</p>
                    <p className="mt-1">Separate the monthly plan from actual spending.</p>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Edit income */}
            <div className="min-w-0">
              <EditIncomeField
                incomeInput={incomeInput}
                incomeChanged={incomeChanged}
                savingIncome={savingIncome}
                onIncomeInputChange={onIncomeInputChange}
                onSaveIncome={onSaveIncome}
              />
            </div>

            {/* Progress metrics */}
            <div className="grid min-w-0 gap-3 md:col-span-2 lg:col-span-1">
              <BulletMetric
                title="Income"
                actualLabel={`Received ${formatCurrency(actualIncome)}`}
                targetLabel={`Planned ${formatCurrency(expectedIncome)}`}
                actual={actualIncome}
                target={expectedIncome}
                variant="income"
              />
              <BulletMetric
                title="Budget"
                actualLabel={`Spent ${formatCurrency(totalSpent)}`}
                targetLabel={`Budgeted ${formatCurrency(totalBudget)}`}
                actual={totalSpent}
                target={totalBudget}
                variant="spending"
              />
              <div className="flex items-center justify-between gap-3 rounded-xl bg-content2/55 px-3 py-2 text-xs font-semibold">
                <span className="text-default-500">Actual cash flow</span>
                <span className={realityBalance < 0 ? "text-danger" : "text-success"}>
                  {formatCurrency(realityBalance)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
