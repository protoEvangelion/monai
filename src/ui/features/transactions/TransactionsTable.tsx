import { useCallback, useEffect, useMemo, useRef, useState, type HTMLAttributes } from "react";
import {
  type ColumnFiltersState,
  type SortingState,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
} from "@tanstack/react-table";
import { useMantineReactTable } from "mantine-react-table";
import { useTransactionReviewActions } from "./transactions.actions";
import { CreateCategoryFromTransactionModal } from "./CreateCategoryFromTransactionModal";
import { SplitTransactionModal } from "./SplitTransactionModal";
import { TransactionsMantineGrid } from "./TransactionsMantineGrid";
import { TransactionSelectionToolbar } from "./TransactionSelectionToolbar";
import {
  useOptimisticTransactions,
  useTransactionActionSelection,
  useTransactionCategoryActions,
  useTransactionTableColumnPrefs,
} from "./transactions.hooks";
import type {
  CategoryGroup,
  TransactionTableServerState,
  Tx,
} from "./transactions.types";
import {
  applyLocalColumnFilters,
  getErrorMessage,
  LOCAL_COLUMN_FILTER_IDS,
} from "./transactions.utils";
import { showToast } from "../../shared/toast";
import { useSelectedToolbarTransactions } from "./transactions.selection.hooks";
import { useTransactionTableState } from "./transactions.table-state.hooks";
import {
  createMrtTransactionColumns,
  monthDateRangeFilter,
  type TransactionTableVariant,
} from "./transactions.mantine-columns";
import { CategoryTransactionsBulkBar } from "../categories/CategoryTransactionsBulkBar";
import { DashboardAiCategorizeButton } from "./DashboardAiCategorizeButton";
import { DashboardAmazonNotesButton } from "./DashboardAmazonNotesButton";
import type { getCategories } from "../../../server/categories.fns";
import {
  setTransactionsInternalTransfer,
  setTransactionsType,
  updateTransactionsCategory,
} from "../../../server/transactions.fns";

type LoadedGroup = Awaited<ReturnType<typeof getCategories>>[number];

function toMrtColumnFilters({
  amountFilter,
  categoryFilter,
  dateFilter,
  lockedDateRange,
  lockedCategoryFilter,
  maxAmount,
  search,
  showAll,
  variant,
}: {
  amountFilter: { min: string; max: string } | null;
  categoryFilter: string;
  dateFilter: { start: string; end: string } | null;
  lockedCategoryFilter?: string;
  lockedDateRange?: [string, string];
  maxAmount: number;
  search: string;
  showAll: boolean;
  variant: TransactionTableVariant;
}): ColumnFiltersState {
  const filters: ColumnFiltersState =
    variant === "category"
      ? []
      : [{ id: "reviewStatus", value: showAll ? "all" : "not-reviewed" }];

  const categoryValue = lockedCategoryFilter ?? categoryFilter;
  if (categoryValue && categoryValue !== "all") {
    filters.push({ id: "category", value: categoryValue });
  }

  const dateValue = lockedDateRange ?? (dateFilter ? [dateFilter.start, dateFilter.end] : null);
  if (dateValue) {
    filters.push({
      id: "date",
      value: [new Date(dateValue[0]), new Date(dateValue[1])],
    });
  }

  if (amountFilter && (amountFilter.min || amountFilter.max)) {
    // Both bounds must be numbers: MRT discards a range whose max is below its
    // min or empty. An unset bound falls back to 0 / the ceiling, and
    // mrtAmountRangeFilterFn ignores non-positive bounds.
    filters.push({
      id: "amount",
      value: [
        Number(amountFilter.min) || 0,
        Number(amountFilter.max) || Math.max(100, Math.ceil(maxAmount)),
      ],
    });
  }

  if (search.trim()) {
    filters.push({ id: "name", value: search.trim() });
  }

  return filters;
}

function dateStringsFromFilterValue(value: unknown) {
  if (!Array.isArray(value)) return null;
  const [start, end] = value;
  const startStr =
    start instanceof Date
      ? start.toISOString().slice(0, 10)
      : typeof start === "string"
        ? start
        : "";
  const endStr =
    end instanceof Date ? end.toISOString().slice(0, 10) : typeof end === "string" ? end : "";
  return startStr && endStr ? { start: startStr, end: endStr } : null;
}

function filterValueEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => filterValueEqual(item, b[index]));
  }
  return false;
}

function columnFiltersEqual(a: ColumnFiltersState, b: ColumnFiltersState) {
  if (a.length !== b.length) return false;
  return a.every(
    (filter, index) =>
      filter.id === b[index]?.id && filterValueEqual(filter.value, b[index]?.value),
  );
}

export function ReviewTable({
  categories,
  categoryBulkGroups,
  initialCategoryFilter,
  lockedCategoryFilter,
  onCategoryRefresh,
  searchQuery = "",
  serverState,
  showAll = false,
  transactions,
  variant = "full",
  viewDate,
}: {
  transactions: Tx[];
  categories: CategoryGroup[];
  showAll?: boolean;
  searchQuery?: string;
  serverState?: TransactionTableServerState;
  variant?: TransactionTableVariant;
  viewDate?: string;
  initialCategoryFilter?: string;
  lockedCategoryFilter?: string;
  categoryBulkGroups?: LoadedGroup[];
  onCategoryRefresh?: () => void;
}) {
  const [rowSelection, setRowSelection] = useState<Record<string, boolean>>({});
  const rowSelectionRef = useRef(rowSelection);
  rowSelectionRef.current = rowSelection;
  const [selectAllPages, setSelectAllPages] = useState(false);
  const [pickerTxId, setPickerTxId] = useState<number | null>(null);
  const [catSearch, setCatSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([{ id: "date", desc: true }]);
  const [categorySaving, setCategorySaving] = useState(false);
  const [splitTransactionTarget, setSplitTransactionTarget] = useState<Tx | null>(null);
  const isCategoryVariant = variant === "category";
  const categoryColumnOrder = useMemo(
    () =>
      lockedCategoryFilter
        ? ["mrt-row-select", "date", "name", "note", "amount"]
        : ["mrt-row-select", "date", "name", "category", "note", "amount"],
    [lockedCategoryFilter],
  );
  const { columnOrder, columnVisibility, setColumnOrder, setColumnVisibility } =
    useTransactionTableColumnPrefs();
  const tableColumnOrder = isCategoryVariant ? categoryColumnOrder : columnOrder;
  const tableColumnVisibility = isCategoryVariant ? {} : columnVisibility;
  const {
    amountFilter,
    categoryFilter,
    dateFilter,
    debouncedTableSearch,
    handleAmountFilterChange,
    handleCategoryFilterChange,
    handleDateFilterChange,
    handlePaginationChange,
    isServerMode,
    pagination,
    setSearchInput,
  } = useTransactionTableState({
    searchQuery,
    serverState,
    setRowSelection,
    setSelectAllPages,
    showAll,
  });

  const lockedDateRange = useMemo(
    () => (viewDate ? (monthDateRangeFilter(viewDate) as [string, string]) : undefined),
    [viewDate],
  );
  const effectiveCategoryFilter = lockedCategoryFilter ?? initialCategoryFilter ?? categoryFilter;
  const maxAmount = useMemo(
    () => Math.max(0, ...transactions.map((tx) => Math.abs(tx.amount))),
    [transactions],
  );

  const serverColumnFilters = useMemo(
    () =>
      toMrtColumnFilters({
        amountFilter,
        categoryFilter: effectiveCategoryFilter,
        dateFilter,
        lockedCategoryFilter,
        lockedDateRange,
        maxAmount,
        search: debouncedTableSearch,
        showAll,
        variant,
      }),
    [
      amountFilter,
      dateFilter,
      debouncedTableSearch,
      effectiveCategoryFilter,
      lockedCategoryFilter,
      lockedDateRange,
      maxAmount,
      showAll,
      variant,
    ],
  );

  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>(serverColumnFilters);

  useEffect(() => {
    setColumnFilters((prev) => {
      const localFilters = prev.filter((filter) =>
        LOCAL_COLUMN_FILTER_IDS.includes(filter.id as (typeof LOCAL_COLUMN_FILTER_IDS)[number]),
      );
      const next = [...serverColumnFilters, ...localFilters];
      if (columnFiltersEqual(prev, next)) return prev;
      return next;
    });
  }, [serverColumnFilters]);

  // Edits render from an overlay until the loader catches up, so the row flips
  // on click instead of after the round trip.
  const optimisticTransactions = useOptimisticTransactions({ categories, transactions });
  const visibleTransactions = optimisticTransactions.rows;

  const tableData = useMemo(() => {
    if (!isServerMode) return visibleTransactions;
    return applyLocalColumnFilters(visibleTransactions, columnFilters);
  }, [columnFilters, isServerMode, visibleTransactions]);

  const categoryActions = useTransactionCategoryActions({
    categories,
    optimistic: optimisticTransactions,
    onClosePicker: () => {
      setPickerTxId(null);
      setCatSearch("");
    },
  });

  const filteredGroups = useMemo(
    () =>
      catSearch
        ? categories
            .map((group) => ({
              ...group,
              children: group.children.filter((category) =>
                category.name.toLowerCase().includes(catSearch.toLowerCase()),
              ),
            }))
            .filter((group) => group.children.length > 0)
        : categories,
    [catSearch, categories],
  );

  const columns = useMemo(
    () =>
      createMrtTransactionColumns({
        categories,
        catSearch,
        filteredGroups,
        lockedCategoryFilter,
        lockedDateRange,
        onCategoryChange: categoryActions.handleCategoryChange,
        onCategorySearchChange: setCatSearch,
        onCreateCategory: categoryActions.openCreateCategoryModal,
        onPickerTxIdChange: setPickerTxId,
        onTransactionTypeChange: categoryActions.handleTransactionTypeChange,
        pickerTxId,
        variant,
      }),
    [
      catSearch,
      filteredGroups,
      lockedCategoryFilter,
      lockedDateRange,
      maxAmount,
      pickerTxId,
      categories,
      variant,
      categoryActions,
    ],
  );

  const handleColumnFiltersChange = useCallback(
    (updater: ColumnFiltersState | ((old: ColumnFiltersState) => ColumnFiltersState)) => {
      setColumnFilters((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (columnFiltersEqual(prev, next)) return prev;

        const category = next.find((filter) => filter.id === "category");
        const date = next.find((filter) => filter.id === "date");
        const amount = next.find((filter) => filter.id === "amount");
        const name = next.find((filter) => filter.id === "name");

        if (!lockedCategoryFilter && category) {
          handleCategoryFilterChange(String(category.value ?? "all"));
        }
        if (!lockedDateRange && date) {
          handleDateFilterChange(dateStringsFromFilterValue(date.value));
        }
        if (Array.isArray(amount?.value)) {
          const [min, max] = amount.value as [number, number];
          handleAmountFilterChange(
            min || max ? { min: min ? String(min) : "", max: max ? String(max) : "" } : null,
          );
        }
        if (name !== undefined) {
          setSearchInput(String(name.value ?? ""));
        } else if (prev.some((filter) => filter.id === "name")) {
          setSearchInput("");
        }

        return next;
      });
    },
    [
      handleAmountFilterChange,
      handleCategoryFilterChange,
      handleDateFilterChange,
      lockedCategoryFilter,
      lockedDateRange,
      setSearchInput,
    ],
  );

  const table = useMantineReactTable({
    columns,
    data: tableData,
    getRowId: (row) => String(row.id),
    enableColumnActions: false,
    // On for touch too: the handle is widened in styles.css so a finger can hit it.
    enableColumnResizing: true,
    columnResizeMode: "onChange",
    // Ordering stays on for the column-settings modal, but the drag handle
    // renders as a "⋮⋮⋮" glyph jammed against the sort icon, so hide it.
    enableColumnDragging: false,
    enableColumnOrdering: !isCategoryVariant,
    enableHiding: !isCategoryVariant,
    enableSorting: true,
    enableColumnFilters: true,
    enableGlobalFilter: false,
    enablePagination: true,
    enableRowSelection: true,
    enableSelectAll: true,
    enableDensityToggle: false,
    enableFullScreenToggle: false,
    enableStickyHeader: true,
    enableColumnPinning: true,
    columnFilterDisplayMode: "subheader",
    // "grid-no-grow" keeps header/filter cells in the same grid tracks as the
    // body (so they line up) but stops columns stretching past their declared
    // `size`. "grid" rescaled a 120px Date column to 182px; "semantic" let the
    // table grow past the card and clip Amount.
    layoutMode: "grid-no-grow",
    initialState: {
      density: isCategoryVariant ? "xs" : "md",
      showColumnFilters: true,
      columnPinning: { left: ["mrt-row-select"] },
      columnSizing: {
        reviewStatus: 96,
      },
      columnVisibility: isCategoryVariant
        ? {}
        : {
            note: false,
            merchantName: false,
            datetime: false,
            location: false,
            ...columnVisibility,
          },
      columnOrder: tableColumnOrder,
    },
    state: {
      columnFilters,
      columnOrder: tableColumnOrder,
      columnPinning: { left: ["mrt-row-select"] },
      columnVisibility: tableColumnVisibility,
      pagination,
      rowSelection,
      sorting,
    },
    onColumnFiltersChange: handleColumnFiltersChange,
    onColumnOrderChange: isCategoryVariant ? undefined : setColumnOrder,
    onColumnVisibilityChange: isCategoryVariant ? undefined : setColumnVisibility,
    onPaginationChange: handlePaginationChange,
    onRowSelectionChange: setRowSelection,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualFiltering: isServerMode,
    manualPagination: isServerMode,
    rowCount: serverState ? Number(serverState.total) || 0 : undefined,
    pageCount: serverState
      ? Math.max(1, Math.ceil((Number(serverState.total) || 0) / pagination.pageSize))
      : undefined,
    autoResetPageIndex: false,
    mantineSelectAllCheckboxProps: {
      "aria-label": "Select transactions",
      style: { cursor: "pointer" },
    },
    mantineSelectCheckboxProps: ({ row }) => ({
      "aria-label": `Select transaction ${row.original.merchantName}`,
      style: { cursor: "pointer" },
    }),
    // MRT zeroes out Mantine's th padding; without this the header labels butt
    // into the column border. Match the body padding so header text lines up
    // with the cells underneath it.
    mantineTableHeadCellProps: {
      style: {
        padding: "0.5rem 0.75rem",
        verticalAlign: "middle",
      },
    },
    mantineTableBodyCellProps: {
      style: {
        padding: "0.5rem 0.75rem",
      },
    },
    mantinePaperProps: {
      className: "mrt-table-paper",
      style: {
        border: "none",
        boxShadow: "none",
        background: "transparent",
        display: "flex",
        flex: "1 1 auto",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        overflow: "hidden",
      },
    },
    mantineTableContainerProps: {
      style: {
        flex: "1 1 auto",
        minHeight: 0,
        maxHeight: "none",
        overflow: "auto",
        background: "transparent",
      },
    },
    mantineTopToolbarProps: {
      style: {
        background: "transparent",
        borderBottom: "1px solid color-mix(in oklch, var(--border) 45%, transparent)",
      },
    },
    mantineBottomToolbarProps: {
      style: {
        background: "transparent",
        borderTop: "1px solid color-mix(in oklch, var(--border) 45%, transparent)",
      },
    },
    mantineTableBodyRowProps: ({ row }) =>
      ({
        "data-testid": `transaction-row-${row.original.id}`,
      }) as HTMLAttributes<HTMLTableRowElement>,
    positionToolbarAlertBanner: "none",
    renderTopToolbarCustomActions: () => (
      <div className="flex items-center gap-2">
        <DashboardAiCategorizeButton transactions={visibleTransactions} />
        <DashboardAmazonNotesButton />
      </div>
    ),
  });

  const { actionIds, aiTransactionCount, cappedTransactionIds, selectedIds } =
    useTransactionActionSelection({
      rowSelection,
      selectAllPages,
      setRowSelection,
      setSelectAllPages,
      table,
      totalRows: serverState?.total,
    });

  const {
    handleAICategorize,
    handleSetDate,
    handleSetCategory,
    handleSetReviewed,
    handleSetTransactionType,
    handleSplitTransaction,
    isAICategorizing,
    isSplitting,
    resetSelection,
  } = useTransactionReviewActions({
    actionIds,
    aiTransactionCount,
    optimistic: optimisticTransactions,
    setRowSelection,
    setSelectAllPages,
  });
  const selectedToolbarTransactions = useSelectedToolbarTransactions({
    cappedTransactionIds,
    selectAllPages,
    selectedIds,
    transactions,
  });
  const selectAllVisible = () => {
    setSelectAllPages(true);
    setRowSelection(Object.fromEntries(cappedTransactionIds.map((id) => [String(id), true])));
  };

  const categorySelectedTransactions = useMemo(
    () => visibleTransactions.filter((tx) => rowSelection[String(tx.id)]),
    [rowSelection, visibleTransactions],
  );
  const categoryAllSelectedAreInternal =
    categorySelectedTransactions.length > 0 &&
    categorySelectedTransactions.every((tx) => tx.transactionType === "transfer");

  const runCategoryMutation = async (
    ids: number[],
    fn: () => Promise<void>,
    applyOptimistic?: () => void,
  ) => {
    applyOptimistic?.();
    setCategorySaving(true);
    try {
      await fn();
      onCategoryRefresh?.();
    } catch (error) {
      optimisticTransactions.rollback(ids);
      showToast({
        title: "Couldn't update transactions",
        description: getErrorMessage(error),
        tone: "danger",
      });
    } finally {
      setCategorySaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-hidden">
        <TransactionsMantineGrid table={table} />
      </div>

      {variant === "category" && categoryBulkGroups ? (
        <CategoryTransactionsBulkBar
          allSelectedAreInternal={categoryAllSelectedAreInternal}
          saving={categorySaving}
          selectedGroups={categoryBulkGroups}
          selectedTransactions={categorySelectedTransactions}
          onClearSelection={() => setRowSelection({})}
          onSelectAll={() =>
            setRowSelection(Object.fromEntries(transactions.map((tx) => [String(tx.id), true])))
          }
          onSetCategory={(ids, categoryId) =>
            runCategoryMutation(
              ids,
              async () => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                await (updateTransactionsCategory as any)({ data: { ids, categoryId } });
              },
              () => optimisticTransactions.applyCategory(ids, categoryId),
            )
          }
          onSetInternalTransfer={(ids, isInternalTransfer) =>
            runCategoryMutation(
              ids,
              async () => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
                await (setTransactionsInternalTransfer as any)({ data: { ids, isInternalTransfer } });
              },
              () =>
                optimisticTransactions.apply(ids, {
                  transactionType: isInternalTransfer ? "transfer" : "regular",
                  rule: null,
                  ...(isInternalTransfer ? { categoryId: null, category: null } : {}),
                }),
            )
          }
          onSetTransactionType={(ids, transactionType) =>
            runCategoryMutation(
              ids,
              async () => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                await (setTransactionsType as any)({ data: { ids, transactionType } });
              },
              // The bulk bar only offers income/transfer, both of which drop
              // the category server-side.
              () =>
                optimisticTransactions.apply(ids, {
                  transactionType,
                  rule: null,
                  categoryId: null,
                  category: null,
                }),
            )
          }
        />
      ) : (
        <TransactionSelectionToolbar
          categories={categories}
          isAICategorizing={isAICategorizing}
          selectedTransactions={selectedToolbarTransactions}
          showMarkReviewed={!showAll}
          onAICategorize={handleAICategorize}
          onClearSelection={resetSelection}
          onSelectAll={selectAllVisible}
          onSetCategory={handleSetCategory}
          onSetDate={handleSetDate}
          onSetReviewed={handleSetReviewed}
          onSetTransactionType={handleSetTransactionType}
          onSplit={setSplitTransactionTarget}
        />
      )}

      <SplitTransactionModal
        categories={categories}
        isOpen={splitTransactionTarget != null}
        isSaving={isSplitting}
        transaction={splitTransactionTarget}
        onOpenChange={(open) => {
          if (!open && !isSplitting) setSplitTransactionTarget(null);
        }}
        onSplit={async (splits) => {
          if (!splitTransactionTarget) return;
          await handleSplitTransaction(splitTransactionTarget.id, splits);
          setSplitTransactionTarget(null);
        }}
      />

      <CreateCategoryFromTransactionModal
        categories={categories}
        isCreatingCategory={categoryActions.isCreatingCategory}
        isOpen={categoryActions.isCreateCategoryOpen}
        newCategoryBudget={categoryActions.newCategoryBudget}
        newCategoryIcon={categoryActions.newCategoryIcon}
        newCategoryName={categoryActions.newCategoryName}
        newCategoryParentId={categoryActions.newCategoryParentId}
        onCreate={categoryActions.handleCreateCategory}
        onOpenChange={(open) => {
          if (!open && !categoryActions.isCreatingCategory) {
            categoryActions.setIsCreateCategoryOpen(false);
          }
        }}
        setNewCategoryBudget={categoryActions.setNewCategoryBudget}
        setNewCategoryIcon={categoryActions.setNewCategoryIcon}
        setNewCategoryName={categoryActions.setNewCategoryName}
        setNewCategoryParentId={categoryActions.setNewCategoryParentId}
      />

    </div>
  );
}
