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
  clear: (ids: number[]) => void;
  rows: Tx[];
};

/**
 * Optimistic row state.
 *
 * Every write in the table (category, review state, type, date) used to wait
 * for the server fn plus a route refetch before the row changed, which reads as
 * a dropped click. Instead, the handler applies the patch it expects the server
 * to produce, and the loader's answer replaces it afterwards.
 *
 * The contract: `apply` before the request, `clear` in a `finally`. Clearing on
 * failure is the rollback - there is nothing else to undo, because the overlay
 * is only ever a render-time view of the rows.
 */
export function useOptimisticTransactions({
  categories,
  transactions,
}: {
  categories: CategoryGroup[];
  transactions: Tx[];
}): OptimisticTransactions {
  const [overrides, setOverrides] = useState<Record<number, TransactionPatch>>({});

  const apply = useCallback((ids: number[], patch: TransactionPatch) => {
    if (!ids.length) return;
    setOverrides((current) => {
      const next = { ...current };
      for (const id of ids) next[id] = { ...current[id], ...patch };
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

  const clear = useCallback((ids: number[]) => {
    setOverrides((current) => {
      if (!ids.some((id) => id in current)) return current;
      const next = { ...current };
      for (const id of ids) delete next[id];
      return next;
    });
  }, []);

  const rows = useMemo(
    () => transactions.map((tx) => (overrides[tx.id] ? { ...tx, ...overrides[tx.id] } : tx)),
    [overrides, transactions],
  );

  return { apply, applyCategory, clear, rows };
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
      showToast({
        title: "Couldn't update category",
        description: getErrorMessage(error),
        tone: "danger",
      });
    } finally {
      optimistic?.clear([txId]);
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
      showToast({
        title: "Couldn't update transaction type",
        description: getErrorMessage(error),
        tone: "danger",
      });
    } finally {
      optimistic?.clear([txId]);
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
