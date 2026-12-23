import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "@tanstack/react-router";
import type { VisibilityState } from "@tanstack/react-table";
import { createCategory } from "../../../server/categories.fns";
import { AI_CATEGORIZE_MAX_TRANSACTIONS } from "../../../server/plaid.sync.fns";
import { setTransactionType, updateTransactionCategory } from "../../../server/transactions.fns";
import type { AmountRangeFilter, CategoryGroup, DateRangeFilter, Tx } from "./transactions.types";
import { getErrorMessage, parseCategoryFilter } from "./transactions.utils";
import { showToast } from "../../shared/toast";

export const OPTIONAL_TRANSACTION_COLUMNS = [
  { id: "note", label: "Note" },
  { id: "merchantName", label: "Merchant" },
  { id: "datetime", label: "Datetime" },
  { id: "location", label: "Location" },
  { id: "cardLast4", label: "Card" },
] as const;

export const TRANSACTION_COLUMN_ORDER_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "name", label: "Name" },
  { id: "note", label: "Note" },
  { id: "category", label: "Category" },
  { id: "amount", label: "Amount" },
  { id: "merchantName", label: "Merchant" },
  { id: "datetime", label: "Datetime" },
  { id: "location", label: "Location" },
  { id: "cardLast4", label: "Card" },
] as const;

export const DEFAULT_TRANSACTION_COLUMN_ORDER = [
  "mrt-row-select",
  ...TRANSACTION_COLUMN_ORDER_OPTIONS.map((column) => column.id),
  "reviewStatus",
];

export const DEFAULT_TRANSACTION_COLUMN_VISIBILITY = {
  note: false,
  merchantName: false,
  datetime: false,
  location: false,
  cardLast4: false,
};

const TRANSACTION_TABLE_COLUMNS_STORAGE_KEY = "monai:transactions-table-columns";
const ROW_SELECT_COLUMN_ID = "mrt-row-select";

type StoredTransactionColumnPrefs = {
  columnOrder?: string[];
  columnVisibility?: VisibilityState;
};

const ORDERABLE_COLUMN_IDS = new Set<string>(
  TRANSACTION_COLUMN_ORDER_OPTIONS.map((column) => column.id),
);

function readStoredTransactionColumnPrefs(): StoredTransactionColumnPrefs {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TRANSACTION_TABLE_COLUMNS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredTransactionColumnPrefs;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeColumnOrder(order: string[] | undefined) {
  const fromStorage = (order ?? [])
    .map((id) => (id === "status" ? "reviewStatus" : id))
    .filter((id) => ORDERABLE_COLUMN_IDS.has(id));
  const missing = TRANSACTION_COLUMN_ORDER_OPTIONS.map((column) => column.id).filter(
    (id) => !fromStorage.includes(id),
  );
  return [ROW_SELECT_COLUMN_ID, ...fromStorage, ...missing, "reviewStatus"];
}

function normalizeColumnVisibility(visibility: VisibilityState | undefined): VisibilityState {
  const next: VisibilityState = { ...DEFAULT_TRANSACTION_COLUMN_VISIBILITY };
  if (!visibility) return next;
  for (const column of OPTIONAL_TRANSACTION_COLUMNS) {
    if (typeof visibility[column.id] === "boolean") {
      next[column.id] = visibility[column.id]!;
    }
  }
  if (typeof visibility.reviewStatus === "boolean") {
    next.reviewStatus = visibility.reviewStatus;
  }
  return next;
}

export function useTransactionTableColumnPrefs() {
  const [columnOrder, setColumnOrderState] = useState(() =>
    normalizeColumnOrder(readStoredTransactionColumnPrefs().columnOrder),
  );
  const [columnVisibility, setColumnVisibilityState] = useState<VisibilityState>(() =>
    normalizeColumnVisibility(readStoredTransactionColumnPrefs().columnVisibility),
  );

  useEffect(() => {
    window.localStorage.setItem(
      TRANSACTION_TABLE_COLUMNS_STORAGE_KEY,
      JSON.stringify({ columnOrder, columnVisibility }),
    );
  }, [columnOrder, columnVisibility]);

  const setColumnOrder = useCallback((updater: SetStateAction<string[]>) => {
    setColumnOrderState((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      return normalizeColumnOrder(next);
    });
  }, []);
  const setColumnVisibility = useCallback(
    (updater: SetStateAction<VisibilityState>) => setColumnVisibilityState(updater),
    [],
  );

  const columnRenderKey = useMemo(
    () => `${columnOrder.join("|")}|${JSON.stringify(columnVisibility)}`,
    [columnOrder, columnVisibility],
  );

  return { columnOrder, columnRenderKey, columnVisibility, setColumnOrder, setColumnVisibility };
}

export function useTransactionFilterOptions({
  amountFilter,
  categories,
  categoryFilter,
  categorySearch,
  dateFilter,
  showAll,
}: {
  amountFilter: AmountRangeFilter;
  categories: CategoryGroup[];
  categoryFilter: string;
  categorySearch: string;
  dateFilter: DateRangeFilter;
  showAll: boolean;
}) {
  const categoryOptions = useMemo(
    () => categories.flatMap((group) => group.children),
    [categories],
  );
  const categoryFilterOptions = useMemo(
    () => [
      { id: "all", label: "All categories" },
      { id: "uncategorized", label: "Uncategorized" },
      { id: "income", label: "Income" },
      { id: "transfer", label: "Transfer" },
      ...categoryOptions.map((category) => ({
        id: `cat:${category.id}`,
        label: `${category.icon} ${category.name}`,
      })),
    ],
    [categoryOptions],
  );
  const { isExclude: isCategoryFilterExcluded, key: categoryFilterKey } =
    parseCategoryFilter(categoryFilter);
  const filteredCategoryFilterOptions = useMemo(() => {
    const query = categorySearch.trim().toLowerCase();
    if (!query) return categoryFilterOptions;
    return categoryFilterOptions.filter((option) => option.label.toLowerCase().includes(query));
  }, [categoryFilterOptions, categorySearch]);
  const selectedCategoryLabel =
    categoryFilterOptions.find((option) => option.id === categoryFilterKey)?.label ??
    "All categories";
  const selectedCategoryFilterLabel =
    isCategoryFilterExcluded && categoryFilterKey !== "all"
      ? `Not ${selectedCategoryLabel}`
      : selectedCategoryLabel;
  const columnFilters = useMemo(
    () => [
      { id: "reviewStatus", value: showAll ? "all" : "not-reviewed" },
      ...(categoryFilter === "all" ? [] : [{ id: "category", value: categoryFilter }]),
      ...(dateFilter ? [{ id: "date", value: dateFilter }] : []),
      ...(amountFilter ? [{ id: "amount", value: amountFilter }] : []),
    ],
    [amountFilter, categoryFilter, dateFilter, showAll],
  );

  return {
    categoryFilterKey,
    columnFilters,
    filteredCategoryFilterOptions,
    isCategoryFilterExcluded,
    selectedCategoryFilterLabel,
  };
}

export function useDebouncedValue<T>(value: T, delayMs: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedValue(value), delayMs);
    return () => window.clearTimeout(timeout);
  }, [delayMs, value]);

  return debouncedValue;
}

/** What a mutation is about to change, mirrored in the UI while it lands. */
export type TransactionPatch = Partial<
  Pick<Tx, "category" | "categoryId" | "transactionType" | "isReviewed" | "date" | "rule" | "note">
>;

export type OptimisticTransactions = {
  apply: (ids: number[], patch: TransactionPatch) => void;
  applyCategory: (ids: number[], categoryId: number | null) => void;
  /** Drop overlays immediately. Only for rolling back a failed write. */
  rollback: (ids: number[]) => void;
  rows: Tx[];
};

function optimisticValueEqual(key: string, a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // Dates survive JSON serialization as strings, so compare instants, not types.
  if (key === "date" || a instanceof Date || b instanceof Date) {
    const aTime = a instanceof Date ? a.getTime() : typeof a === "string" ? new Date(a).getTime() : NaN;
    const bTime = b instanceof Date ? b.getTime() : typeof b === "string" ? new Date(b).getTime() : NaN;
    if (!Number.isNaN(aTime) && !Number.isNaN(bTime)) return aTime === bTime;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const aRecord = a as Record<string, unknown>;
    const bRecord = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(aRecord), ...Object.keys(bRecord)]);
    for (const key of keys) {
      if (!optimisticValueEqual(key, aRecord[key], bRecord[key])) return false;
    }
    return true;
  }
  return false;
}

/** Keys the server has not caught up to yet. Null means fully converged. */
function remainingPatch(row: Tx, patch: TransactionPatch): TransactionPatch | null {
  const remaining: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!optimisticValueEqual(key, row[key as keyof Tx], value)) remaining[key] = value;
  }
  return Object.keys(remaining).length ? (remaining as TransactionPatch) : null;
}

/**
 * Optimistic row state.
 *
 * Every write in the table (category, review state, type, date) used to wait
 * for the server fn plus a route refetch before the row changed, which reads as
 * a dropped click. Instead, the handler applies the patch it expects the server
 * to produce, and the loader's answer replaces it afterwards.
 *
 * The contract: `apply` before the request, `rollback` when the request fails.
 * On success the overlay is NOT cleared eagerly: an awaited
 * `router.invalidate()` can resolve a tick before React commits the new loader
 * rows, and dropping the patch there made the row flash back to the old value
 * (reviewed row reappearing, then vanishing again). Instead each patch is
 * released only once the incoming row actually carries the patched value, or
 * once the row is gone from the loader data entirely (a reviewed row dropped by
 * the review queue).
 */
type OverrideEntry = {
  patch: TransactionPatch;
  /** When the row stopped appearing in loader data, for stale-response safety. */
  missingSince: number | null;
};

/** Keep a patch for a row that left the list this long, in case a slower
 *  pre-mutation response re-adds the stale row. */
const MISSING_ROW_GRACE_MS = 15_000;

export function useOptimisticTransactions({
  categories,
  transactions,
}: {
  categories: CategoryGroup[];
  transactions: Tx[];
}): OptimisticTransactions {
  const [overrides, setOverrides] = useState<Record<number, OverrideEntry>>({});

  const apply = useCallback((ids: number[], patch: TransactionPatch) => {
    if (!ids.length) return;
    setOverrides((current) => {
      const next = { ...current };
      for (const id of ids) {
        next[id] = {
          patch: { ...current[id]?.patch, ...patch },
          missingSince: null,
        };
      }
      return next;
    });
  }, []);

  const applyCategory = useCallback(
    (ids: number[], categoryId: number | null) => {
      let category: Tx["category"] = null;
      if (categoryId != null) {
        for (const group of categories) {
          const child = group.children.find((entry) => entry.id === categoryId);
          if (child) {
            category = { id: child.id, name: child.name, icon: child.icon };
            break;
          }
        }
      }
      // Mirrors updateTransactionCategory: setting a category makes the row
      // "regular" and clears any matched rule.
      apply(ids, { categoryId, category, transactionType: "regular", rule: null });
    },
    [apply, categories],
  );

  const rollback = useCallback((ids: number[]) => {
    setOverrides((current) => {
      if (!ids.some((id) => id in current)) return current;
      const next = { ...current };
      for (const id of ids) delete next[id];
      return next;
    });
  }, []);

  // Release converged patches once the loader data reflects them. This runs
  // after render so the pruned keys never cause an intermediate visible state.
  useEffect(() => {
    setOverrides((current) => {
      const entryIds = Object.keys(current);
      if (!entryIds.length) return current;
      const rowsById = new Map(transactions.map((tx) => [tx.id, tx]));
      const now = Date.now();
      let changed = false;
      const next: Record<number, OverrideEntry> = {};
      for (const entryId of entryIds) {
        const id = Number(entryId);
        const entry = current[id];
        const row = rowsById.get(id);
        if (!row) {
          // Row left the source list (e.g. it was reviewed out of the queue).
          // Hold the patch briefly so a late, pre-mutation loader response
          // cannot resurrect the row; then drop it.
          const missingSince = entry.missingSince ?? now;
          if (now - missingSince >= MISSING_ROW_GRACE_MS) {
            changed = true;
            continue;
          }
          if (missingSince !== entry.missingSince) changed = true;
          next[id] = { patch: entry.patch, missingSince };
          continue;
        }
        const remaining = remainingPatch(row, entry.patch);
        if (!remaining) {
          changed = true;
          continue;
        }
        if (
          Object.keys(remaining).length !== Object.keys(entry.patch).length ||
          entry.missingSince !== null
        ) {
          changed = true;
        }
        next[id] = { patch: remaining, missingSince: null };
      }
      return changed ? next : current;
    });
  }, [transactions]);

  const rows = useMemo(
    () =>
      transactions.map((tx) => {
        const entry = overrides[tx.id];
        return entry ? { ...tx, ...entry.patch } : tx;
      }),
    [overrides, transactions],
  );

  return { apply, applyCategory, rollback, rows };
}

export function useTransactionActionSelection({
  rowSelection,
  selectAllPages,
  setRowSelection,
  setSelectAllPages,
  table,
  totalRows,
}: {
  rowSelection: Record<string, boolean>;
  selectAllPages: boolean;
  setRowSelection: Dispatch<SetStateAction<Record<string, boolean>>>;
  setSelectAllPages: Dispatch<SetStateAction<boolean>>;
  table: {
    getFilteredRowModel: () => { rows: Array<{ original: Tx }> };
    getRowModel: () => { rows: Array<{ original: Tx }> };
  };
  totalRows?: number;
}) {
  const filteredRows = table.getFilteredRowModel().rows;
  const pageRows = table.getRowModel().rows;
  const allFilteredIds = filteredRows.map((row) => row.original.id);
  const cappedTransactionIds = allFilteredIds.slice(0, AI_CATEGORIZE_MAX_TRANSACTIONS);
  const selectedIds = Object.entries(rowSelection)
    .filter(([, isSelected]) => isSelected)
    .map(([id]) => Number(id))
    .filter(Number.isFinite);
  const allSelected =
    cappedTransactionIds.length > 0 && cappedTransactionIds.every((id) => rowSelection[String(id)]);
  const markIds = selectAllPages
    ? cappedTransactionIds
    : selectedIds.length > 0
      ? selectedIds.slice(0, AI_CATEGORIZE_MAX_TRANSACTIONS)
      : pageRows.map((row) => row.original.id);
  const actionIds = markIds;
  // One click now walks every eligible row, so the label is the real total.
  const aiTransactionCount = actionIds.length;
  const aiCountLabel = actionIds.length;
  const total = totalRows ?? filteredRows.length;

  const toggleAll = () => {
    if (allSelected || selectAllPages) {
      setSelectAllPages(false);
      setRowSelection({});
      return;
    }

    setSelectAllPages(true);
    setRowSelection(Object.fromEntries(cappedTransactionIds.map((id) => [String(id), true])));
  };

  return {
    actionIds,
    aiCountLabel,
    aiTransactionCount,
    allSelected,
    cappedTransactionIds,
    pageRows,
    selectedIds,
    toggleAll,
    total,
  };
}

export function useTransactionCategoryActions({
  categories,
  onClosePicker,
  optimistic,
}: {
  categories: CategoryGroup[];
  onClosePicker: () => void;
  optimistic?: OptimisticTransactions;
}) {
  const router = useRouter();
  const [isCreateCategoryOpen, setIsCreateCategoryOpen] = useState(false);
  const [createTxId, setCreateTxId] = useState<number | null>(null);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryIcon, setNewCategoryIcon] = useState("🏷️");
  const [newCategoryBudget, setNewCategoryBudget] = useState("");
  const [newCategoryParentId, setNewCategoryParentId] = useState<number | null>(
    categories[0]?.id ?? null,
  );
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);

  const getParentGroupId = (catId: number | null | undefined) => {
    if (!catId) return categories[0]?.id ?? null;
    return (
      categories.find((group) => group.children.some((category) => category.id === catId))?.id ??
      categories[0]?.id ??
      null
    );
  };

  const handleCategoryChange = async (txId: number, categoryId: number | null) => {
    // Close the picker and show the new badge now; the write can land after.
    onClosePicker();
    optimistic?.applyCategory([txId], categoryId);

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (updateTransactionCategory as any)({
        data: { id: txId, categoryId },
      });
      await router.invalidate();
    } catch (error) {
      optimistic?.rollback([txId]);
      showToast({
        title: "Couldn't update category",
        description: getErrorMessage(error),
        tone: "danger",
      });
    }
  };

  const handleTransactionTypeChange = async (
    txId: number,
    transactionType: "income" | "transfer",
  ) => {
    onClosePicker();
    // Mirrors setTransactionType: a non-regular row keeps no category or rule.
    optimistic?.apply([txId], { transactionType, rule: null, categoryId: null, category: null });

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (setTransactionType as any)({
        data: { id: txId, transactionType },
      });
      await router.invalidate();
    } catch (error) {
      optimistic?.rollback([txId]);
      showToast({
        title: "Couldn't update transaction type",
        description: getErrorMessage(error),
        tone: "danger",
      });
    }
  };

  const openCreateCategoryModal = (tx: Tx) => {
    setCreateTxId(tx.id);
    setNewCategoryName(tx.merchantName);
    setNewCategoryIcon(tx.category?.icon ?? "🏷️");
    setNewCategoryBudget("");
    setNewCategoryParentId(getParentGroupId(tx.category?.id));
    onClosePicker();
    setIsCreateCategoryOpen(true);
  };

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim() || newCategoryParentId === null) return;
    setIsCreatingCategory(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const created = await (createCategory as any)({
        data: {
          name: newCategoryName.trim(),
          icon: newCategoryIcon.trim() || "🏷️",
          budgetAmount: parseFloat(newCategoryBudget) || 0,
          parentId: newCategoryParentId,
        },
      });

      if (createTxId && created?.id) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (updateTransactionCategory as any)({
          data: { id: createTxId, categoryId: created.id },
        });
      }

      setIsCreateCategoryOpen(false);
      setCreateTxId(null);
      router.invalidate();
    } finally {
      setIsCreatingCategory(false);
    }
  };

  return {
    handleCategoryChange,
    handleCreateCategory,
    handleTransactionTypeChange,
    isCreateCategoryOpen,
    isCreatingCategory,
    newCategoryBudget,
    newCategoryIcon,
    newCategoryName,
    newCategoryParentId,
    openCreateCategoryModal,
    setIsCreateCategoryOpen,
    setNewCategoryBudget,
    setNewCategoryIcon,
    setNewCategoryName,
    setNewCategoryParentId,
  };
}
