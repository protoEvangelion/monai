import { Checkbox, Select, Text, Tooltip } from "@mantine/core";
import type { MRT_ColumnDef } from "mantine-react-table";
import { CheckIcon } from "lucide-react";
import { formatCurrency } from "../../../lib/format";
import { TransactionCategoryCell } from "./TransactionCategoryCell";
import { TransactionNoteCell } from "./TransactionNoteCell";
import type { CategoryGroup, Tx } from "./transactions.types";
import {
  GROUP_COLORS,
  categoryFilterFn,
  dateColumnLabel,
  dateInputValue,
  dateTimeColumnLabel,
  encodeCategoryFilter,
  mrtAmountRangeFilterFn,
  mrtDateRangeFilterFn,
  parseCategoryFilter,
  reviewStatusFilterFn,
  transactionDisplayName,
} from "./transactions.utils";

export type TransactionTableVariant = "full" | "dashboard" | "category";

type CreateMrtTransactionColumnsArgs = {
  categories: CategoryGroup[];
  catSearch: string;
  filteredGroups: CategoryGroup[];
  onCategoryChange: (txId: number, categoryId: number | null) => void;
  onCategorySearchChange: (value: string) => void;
  onCreateCategory: (tx: Tx) => void;
  onPickerTxIdChange: (txId: number | null) => void;
  onTransactionTypeChange: (txId: number, transactionType: "income" | "transfer") => void;
  pickerTxId: number | null;
  lockedCategoryFilter?: string;
  lockedDateRange?: [string, string];
  variant: TransactionTableVariant;
};

function getCategoryColor(categories: CategoryGroup[], catId: number | null | undefined) {
  if (!catId) return "#71717a";
  const idx = categories.findIndex((group) =>
    group.children.some((category) => category.id === catId),
  );
  return GROUP_COLORS[Math.max(0, idx) % GROUP_COLORS.length];
}

function categoryFilterOptions(categories: CategoryGroup[]) {
  return [
    { value: "all", label: "All categories" },
    { value: "uncategorized", label: "Uncategorized" },
    { value: "income", label: "Income" },
    { value: "transfer", label: "Transfer" },
    ...categories.flatMap((group) =>
      group.children.map((child) => ({
        value: `cat:${child.id}`,
        label: `${child.icon ?? ""} ${child.name}`.trim(),
      })),
    ),
  ];
}

export function createMrtTransactionColumns({
  categories,
  catSearch,
  filteredGroups,
  onCategoryChange,
  onCategorySearchChange,
  onCreateCategory,
  onPickerTxIdChange,
  onTransactionTypeChange,
  pickerTxId,
  lockedCategoryFilter,
  lockedDateRange,
  variant,
}: CreateMrtTransactionColumnsArgs): MRT_ColumnDef<Tx>[] {
  const isMinimal = variant === "category";
  const categoryOptions = categoryFilterOptions(categories);

  const dateColumn: MRT_ColumnDef<Tx> = {
    id: "date",
    accessorKey: "date",
    header: "Date",
    // Side by side, the date-range fields need ~90px each; at 190px the "Max"
    // box overlapped the Name filter.
    size: isMinimal ? 90 : 210,
    filterVariant: "date-range",
    enableColumnFilter: !lockedDateRange,
    filterFn: mrtDateRangeFilterFn,
    sortingFn: "datetime",
    accessorFn: (row) => new Date(row.date).getTime(),
    Cell: ({ row }) => (
      <Text
        size="xs"
        fw={600}
        c="dimmed"
        data-testid="transaction-date"
        data-date={dateInputValue(row.original.date)}
      >
        {dateColumnLabel(row.original.date)}
      </Text>
    ),
  };

  const nameColumn: MRT_ColumnDef<Tx> = {
    id: "name",
    accessorFn: (row) => transactionDisplayName(row),
    header: "Name",
    // Room for the text filter input plus a real amount of name.
    size: isMinimal ? 120 : 260,
    filterVariant: "text",
    Cell: ({ row }) => {
      const name = transactionDisplayName(row.original);
      const isSplitLeg = row.original.splitParentId != null;
      return (
        <div className="flex min-w-0 items-center gap-2">
          <Tooltip label={name} multiline maw={320} openDelay={300} withArrow>
            <Text size="sm" fw={600} truncate style={{ cursor: "default" }}>
              {name}
            </Text>
          </Tooltip>
          {isSplitLeg ? (
            <Text
              size="xs"
              fw={700}
              c="dimmed"
              style={{
                flexShrink: 0,
                borderRadius: 999,
                border: "1px solid var(--mantine-color-gray-4)",
                padding: "1px 6px",
                textTransform: "uppercase",
                letterSpacing: "0.04em",
              }}
            >
              Split
            </Text>
          ) : null}
        </div>
      );
    },
  };

  const amountColumn: MRT_ColumnDef<Tx> = {
    accessorKey: "amount",
    header: "Amount",
    // Wide enough for two number inputs: the range slider variant rendered no
    // inputs at this width, so there was no way to type an amount.
    size: isMinimal ? 100 : 180,
    minSize: isMinimal ? 90 : 150,
    filterVariant: "range",
    mantineFilterTextInputProps: {
      type: "number",
      // No `placeholder: ""` override: MRT supplies "Min"/"Max", and two blank
      // boxes gave no clue which bound was which.
      min: 0,
      step: 1,
    },
    filterFn: mrtAmountRangeFilterFn,
    Cell: ({ row }) => (
      <Text
        size="sm"
        fw={700}
        ta="right"
        c={row.original.amount < 0 ? "teal" : undefined}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {row.original.amount < 0 ? "+" : ""}
        {formatCurrency(Math.abs(row.original.amount))}
      </Text>
    ),
  };

  // Hidden by default; enabled from "Show/Hide columns". Plaid's mask is the
  // only reliable source: account names are things like "CREDIT CARD".
  const cardLast4Column: MRT_ColumnDef<Tx> = {
    id: "cardLast4",
    accessorFn: (row) => row.account?.mask ?? "",
    header: "Card",
    size: isMinimal ? 90 : 110,
    enableColumnFilter: false,
    Cell: ({ row }) => {
      const mask = row.original.account?.mask;
      if (!mask) return <span className="text-default-400">—</span>;
      return (
        <span
          className="font-mono text-xs text-default-600 tabular-nums"
          title={row.original.account?.name ?? undefined}
        >
          ****{mask}
        </span>
      );
    },
  };

  const categoryColumn: MRT_ColumnDef<Tx> = {
    id: "category",
    accessorFn: (row) => row.category?.name ?? "",
    header: "Category",
    size: isMinimal ? 160 : 200,
    enableSorting: false,
    enableColumnFilter: !lockedCategoryFilter,
    filterFn: categoryFilterFn,
    Filter: ({ column }) => {
      const value = String(column.getFilterValue() ?? "all");
      const { isExclude: exclude, key } = parseCategoryFilter(value);
      return (
        <div className="flex items-center gap-1.5">
          <Select
            comboboxProps={{ withinPortal: false }}
            data={categoryOptions}
            searchable
            size="xs"
            style={{ flex: 1, minWidth: 0 }}
            value={key}
            onChange={(next) =>
              column.setFilterValue(encodeCategoryFilter(next ?? "all", exclude && next !== "all"))
            }
          />
          <Checkbox
            aria-label="Exclude category"
            checked={exclude}
            disabled={key === "all"}
            size="xs"
            title="Exclude category"
            onChange={(event) =>
              column.setFilterValue(encodeCategoryFilter(key, event.currentTarget.checked))
            }
          />
        </div>
      );
    },
    Cell: ({ row }) => (
      <TransactionCategoryCell
        catSearch={catSearch}
        color={getCategoryColor(categories, row.original.category?.id)}
        filteredGroups={filteredGroups}
        onCategoryChange={onCategoryChange}
        onCategorySearchChange={onCategorySearchChange}
        onCreateCategory={onCreateCategory}
        onPickerTxIdChange={onPickerTxIdChange}
        onTransactionTypeChange={onTransactionTypeChange}
        pickerTxId={pickerTxId}
        tx={row.original}
      />
    ),
  };

  const noteColumn: MRT_ColumnDef<Tx> = {
    id: "note",
    accessorKey: "note",
    header: "Note",
    // Narrow panel: keep the input usable without pushing amount off-screen.
    size: isMinimal ? 130 : 240,
    minSize: isMinimal ? 110 : undefined,
    filterVariant: "text",
    Cell: ({ row }) => <TransactionNoteCell tx={row.original} />,
  };

  if (isMinimal) {
    return lockedCategoryFilter
      ? [dateColumn, nameColumn, noteColumn, amountColumn]
      : [dateColumn, nameColumn, categoryColumn, noteColumn, amountColumn];
  }

  const columns: MRT_ColumnDef<Tx>[] = [
    dateColumn,
    nameColumn,
    categoryColumn,
    noteColumn,
    amountColumn,
  ];
  columns.push(
    {
      accessorKey: "merchantName",
      header: "Merchant",
      size: 180,
      filterVariant: "text",
      Cell: ({ row }) => (
        <Text size="xs" fw={600} c="dimmed" truncate>
          {row.original.merchantName}
        </Text>
      ),
    },
    {
      id: "datetime",
      accessorKey: "datetime",
      header: "Datetime",
      size: 160,
      filterVariant: "text",
      accessorFn: (row) => dateTimeColumnLabel(row.datetime),
      Cell: ({ row }) => (
        <Text size="xs" c="dimmed">
          {dateTimeColumnLabel(row.original.datetime)}
        </Text>
      ),
    },
    {
      accessorKey: "location",
      header: "Location",
      size: 180,
      filterVariant: "text",
      Cell: ({ row }) => (
        <Text size="xs" c="dimmed" truncate>
          {row.original.location?.trim() || "No location"}
        </Text>
      ),
    },
    cardLast4Column,
    {
      id: "reviewStatus",
      accessorFn: (row) => (row.isReviewed ? "reviewed" : "not-reviewed"),
      header: "Review",
      size: 130,
      minSize: 110,
      enableSorting: false,
      enableResizing: false,
      filterFn: reviewStatusFilterFn,
      Filter: ({ column }) => (
        <Select
          comboboxProps={{ withinPortal: false }}
          data={[
            { value: "all", label: "All" },
            { value: "not-reviewed", label: "Needs review" },
            { value: "reviewed", label: "Reviewed" },
          ]}
          size="xs"
          value={String(column.getFilterValue() ?? "all")}
          onChange={(value) => column.setFilterValue(value ?? "all")}
        />
      ),
      Cell: ({ row }) =>
        row.original.isReviewed ? (
          <CheckIcon size={13} className="text-success" />
        ) : (
          <div className="h-2 w-2 rounded-full bg-primary" />
        ),
    },
  );

  return columns;
}

export function monthDateRangeFilter(viewDate: string) {
  const month = new Date(viewDate);
  const start = new Date(month.getFullYear(), month.getMonth(), 1);
  const end = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
}
