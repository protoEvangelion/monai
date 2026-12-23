import {
  Button,
  Card,
  CardContent,
  Dropdown,
  DropdownItem,
  DropdownMenu,
  DropdownPopover,
  DropdownTrigger,
} from "@heroui/react";
import { useRouter } from "@tanstack/react-router";
import { CirclePlusIcon, GripVerticalIcon, PieChartIcon, PlusIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { getMonthlyBudgets, updateExpectedIncome } from "../../../server/budget.fns";
import { getCategories } from "../../../server/categories.fns";
import { getTransactions } from "../../../server/transactions.fns";
import { CategoryDetailPanel } from "./CategoryDetailPanel";
import { CategoryModal } from "./CategoryModal";
import { CategoryTable } from "./CategoryTable";
import { CategoryTopCard } from "./CategoryTopCard";
import { useCategoryModal } from "./categories.hooks";
import { useCategoriesViewModel } from "./categories.view-model";
import { useTimeTravel } from "../../hooks/useTimeTravel";

const SPLIT_STORAGE_KEY = "monai:categories-split";
const MIN_SPLIT = 0.35;
const MAX_SPLIT = 0.78;
const DEFAULT_SPLIT = 0.6;

/**
 * Width share of the left (table) column in the categories split view. The
 * ratio is kept in localStorage so the layout the user dragged to survives a
 * reload, and it only applies at `lg` and up (mobile stays stacked).
 */
function useCategorySplit() {
  const [ratio, setRatio] = useState(DEFAULT_SPLIT);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(SPLIT_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= MIN_SPLIT && saved <= MAX_SPLIT) {
        setRatio(saved);
      }
    } catch {
      // Private mode / blocked storage: keep the default split.
    }
  }, []);

  const saveRatio = useCallback(() => {
    setRatio((current) => {
      try {
        localStorage.setItem(SPLIT_STORAGE_KEY, String(current));
      } catch {
        // Ignore: the in-memory layout still works for this session.
      }
      return current;
    });
  }, []);

  return { ratio, setRatio, saveRatio };
}

type LoadedGroup = Awaited<ReturnType<typeof getCategories>>[number];
type LoadedTransaction = Awaited<ReturnType<typeof getTransactions>>[number];
type LoadedMonthlyBudget = Awaited<ReturnType<typeof getMonthlyBudgets>>[number];

export function CategoriesScreen({
  groups,
  onSelectedCategoryKeyChange,
  selectedCategoryKey,
  transactions,
  budgets,
  viewDate,
}: {
  groups: LoadedGroup[];
  onSelectedCategoryKeyChange?: (categoryKey?: string) => void;
  selectedCategoryKey?: string;
  transactions: LoadedTransaction[];
  budgets: LoadedMonthlyBudget[];
  viewDate: string;
}) {
  const router = useRouter();
  const { setViewDate } = useTimeTravel();
  const refresh = useCallback(() => router.invalidate(), [router]);
  const { modal, setModal, deletingId, closeModal, handleModalSuccess, handleDelete } =
    useCategoryModal(refresh);
  const vm = useCategoriesViewModel({
    groups,
    onSelectedCategoryKeyChange,
    selectedCategoryKey,
    transactions,
    budgets,
    viewDate,
  });
  const [incomeInput, setIncomeInput] = useState("");
  const [savingIncome, setSavingIncome] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const splitDrag = useRef<{ startX: number; startRatio: number; width: number } | null>(null);
  const { ratio: splitRatio, setRatio: setSplitRatio, saveRatio: saveSplitRatio } =
    useCategorySplit();

  const clampSplit = useCallback(
    (value: number) => Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, value)),
    [],
  );

  const handleSplitPointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const width = splitRef.current?.getBoundingClientRect().width ?? 0;
      if (!width) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      splitDrag.current = { startX: event.clientX, startRatio: splitRatio, width };
    },
    [splitRatio],
  );

  const handleSplitPointerMove = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      const drag = splitDrag.current;
      if (!drag) return;
      const delta = ((event.clientX - drag.startX) / drag.width) * 100;
      setSplitRatio(clampSplit(drag.startRatio + delta / 100));
    },
    [clampSplit, setSplitRatio],
  );

  const handleSplitPointerUp = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (!splitDrag.current) return;
      splitDrag.current = null;
      event.currentTarget.releasePointerCapture?.(event.pointerId);
      saveSplitRatio();
    },
    [saveSplitRatio],
  );

  const handleSplitKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const step = event.key === "ArrowLeft" ? -0.03 : 0.03;
      setSplitRatio((current) => {
        const next = clampSplit(current + step);
        try {
          localStorage.setItem(SPLIT_STORAGE_KEY, String(next));
        } catch {
          // Storage blocked: the layout still updates for this session.
        }
        return next;
      });
    },
    [clampSplit, saveSplitRatio, setSplitRatio],
  );

  useEffect(() => {
    if (!vm.detailOpen) return;
    if (typeof window === "undefined") return;
    if (!window.matchMedia("(max-width: 1023px)").matches) return;
    detailRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [vm.detailOpen]);

  useEffect(() => {
    setIncomeInput(vm.expectedIncome ? String(vm.expectedIncome) : "");
  }, [vm.expectedIncome, vm.monthKey]);

  const saveExpectedIncome = useCallback(async () => {
    const amount = Math.max(0, Number(incomeInput) || 0);
    if (amount === vm.expectedIncome) return;
    setSavingIncome(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (updateExpectedIncome as any)({
        data: { month: viewDate, expectedIncome: amount },
      });
      refresh();
    } finally {
      setSavingIncome(false);
    }
  }, [incomeInput, refresh, viewDate, vm.expectedIncome]);

  return (
    <div className="mx-auto flex w-full max-w-none flex-col gap-5 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Categories</h1>
          <p className="mt-0.5 text-sm text-default-400">
            {groups.length} group{groups.length !== 1 ? "s" : ""} ·{" "}
            {groups.reduce((sum, group) => sum + group.children.length, 0)} categories
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Dropdown>
            <DropdownTrigger className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:brightness-95 active:scale-[0.98]">
              <CirclePlusIcon size={14} />
              New
            </DropdownTrigger>
            <DropdownPopover>
              <DropdownMenu aria-label="Create actions">
                <DropdownItem key="new-group" onAction={() => setModal({ mode: "create-group" })}>
                  <div className="flex items-center gap-2">
                    <PlusIcon size={13} />
                    <span>New Group</span>
                  </div>
                </DropdownItem>
                <DropdownItem
                  key="new-category"
                  isDisabled={!vm.selectedGroup}
                  onAction={() => {
                    if (!vm.selectedGroup) return;
                    setModal({
                      mode: "create-child",
                      parentId: vm.selectedGroup.id,
                      parentName: vm.selectedGroup.name,
                    });
                  }}
                >
                  <div className="flex items-center gap-2">
                    <PlusIcon size={13} />
                    <span>New Category</span>
                  </div>
                </DropdownItem>
              </DropdownMenu>
            </DropdownPopover>
          </Dropdown>
        </div>
      </div>

      <div className={vm.detailOpen ? "hidden lg:block" : "block"}>
        <CategoryTopCard
          expectedIncome={vm.expectedIncome}
          actualIncome={vm.actualIncome}
          totalSpent={vm.totals.totalSpent}
          totalBudget={vm.totals.totalBudget}
          remainingToAssignCents={vm.totals.remainingToAssignCents}
          incomeInput={incomeInput}
          savingIncome={savingIncome}
          onIncomeInputChange={setIncomeInput}
          onSaveIncome={saveExpectedIncome}
        />
      </div>

      {groups.length === 0 ? (
        <Card className="w-full border-divider/50 bg-background/60 backdrop-blur-md">
          <CardContent className="flex flex-col items-center justify-center py-20 gap-4 text-center">
            <div className="w-14 h-14 rounded-2xl bg-default-100 flex items-center justify-center">
              <PieChartIcon size={28} className="text-default-400" />
            </div>
            <div className="flex flex-col gap-1">
              <p className="font-semibold">No categories yet</p>
              <p className="text-sm text-default-400 max-w-xs">
                Create a group to start organizing your spending and setting budgets.
              </p>
            </div>
            <Button variant="primary" size="sm" onPress={() => setModal({ mode: "create-group" })}>
              <PlusIcon size={15} /> New Group
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div
          ref={splitRef}
          className="flex min-h-[56vh] flex-col items-stretch gap-4 lg:flex-row"
        >
          <div
            style={{ "--split": `${splitRatio * 100}%` } as CSSProperties}
            className={[
              "min-w-0 lg:shrink-0 lg:grow-0 lg:basis-[var(--split)]",
              vm.detailOpen ? "hidden lg:block" : "block",
            ].join(" ")}
          >
            <CategoryTable
              rows={vm.tableRows}
              selectedRowId={vm.selectedRowId}
              expandedGroupIds={vm.expandedGroupIds}
              onRowClick={vm.openDetailsForRow}
              onToggleExpand={vm.handleToggleExpand}
            />
          </div>
          <div
            ref={detailRef}
            className={[
              "relative min-w-0 scroll-mt-2 lg:flex lg:flex-1",
              vm.detailOpen ? "block" : "hidden lg:block",
            ].join(" ")}
          >
            {/*
              Drag handle sits on the left border of the detail panel, in the
              gap between the two columns, so it reads as a physical splitter.
              Pointer events drive the width; arrow keys do the same for a11y.
            */}
            <button
              type="button"
              aria-label="Resize categories layout"
              aria-orientation="vertical"
              aria-valuemin={Math.round(MIN_SPLIT * 100)}
              aria-valuemax={Math.round(MAX_SPLIT * 100)}
              aria-valuenow={Math.round(splitRatio * 100)}
              title="Drag to resize"
              onPointerDown={handleSplitPointerDown}
              onPointerMove={handleSplitPointerMove}
              onPointerUp={handleSplitPointerUp}
              onPointerCancel={handleSplitPointerUp}
              onKeyDown={handleSplitKeyDown}
              className="absolute -left-3 top-1/2 z-10 hidden h-16 w-5 -translate-y-1/2 cursor-col-resize touch-none items-center justify-center rounded-full border border-divider/70 bg-card/90 text-default-400 shadow-lg backdrop-blur transition-colors hover:border-primary/60 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary lg:flex"
            >
              <GripVerticalIcon size={14} aria-hidden="true" />
            </button>
            <CategoryDetailPanel
              selected={vm.detailSelected}
              selectedGroups={groups}
              viewDate={viewDate}
              monthLabel={vm.monthLabel}
              chartData={vm.chartData}
              yearMetrics={vm.yearMetrics}
              onRefresh={refresh}
              onClose={vm.closeDetails}
              onMonthSelect={setViewDate}
              onEditGroup={(group) =>
                setModal({
                  mode: "edit-group",
                  category: {
                    id: group.id,
                    name: group.name,
                    icon: group.icon,
                    budgetAmount: 0,
                  },
                })
              }
              onEditChild={(child) =>
                setModal({
                  mode: "edit-child",
                  category: {
                    id: child.id,
                    name: child.name,
                    icon: child.icon,
                    budgetAmount: child.budgetAmount,
                    parentId: child.parentId,
                  },
                })
              }
              onDeleteGroup={(id) => handleDelete(id, true)}
              onDeleteChild={(id) => handleDelete(id, false)}
              deletingId={deletingId}
            />
          </div>
        </div>
      )}

      {modal ? (
        <CategoryModal
          groups={groups.map((group) => ({
            id: group.id,
            name: group.name,
            icon: group.icon,
          }))}
          modal={modal}
          onClose={() => {
            closeModal();
            if (
              ["/categories/new-group", "/categories/new-category"].includes(
                router.state.location.pathname,
              )
            ) {
              router.navigate({ to: "/categories" });
            }
          }}
          onSuccess={handleModalSuccess}
        />
      ) : null}
    </div>
  );
}
