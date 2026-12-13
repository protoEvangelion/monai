import { Card, CardContent } from "@heroui/react";
import { ChevronRightIcon } from "lucide-react";
import { useMemo, useState } from "react";
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { formatCurrency } from "../../../lib/format";
import { BudgetProgress } from "./BudgetProgress";
import { INCOME_GROUP_ID } from "./categories.metrics";

export type CategoryTableRow = {
  id: string;
  kind: "group" | "child";
  groupId: number;
  childId: number | null;
  name: string;
  icon: string | null;
  spent: number;
  budget: number;
  txCount: number;
  childCount: number;
  activeChildren: number;
};

export function CategoryTable({
  rows,
  selectedRowId,
  expandedGroupIds,
  onRowClick,
  onToggleExpand,
}: {
  rows: CategoryTableRow[];
  selectedRowId: string | null;
  expandedGroupIds: Set<number>;
  onRowClick: (item: CategoryTableRow) => void;
  onToggleExpand: (item: CategoryTableRow) => void;
}) {
  const [hoveredRowId, setHoveredRowId] = useState<string | null>(null);
  const columnHelper = createColumnHelper<CategoryTableRow>();

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "category",
        header: () => "Categories",
        cell: ({ row }) => {
          const item = row.original;
          const isGroup = item.kind === "group";
          const isActive = selectedRowId === item.id;

          if (isGroup) {
            const expanded = expandedGroupIds.has(item.groupId);
            return (
              <div className="flex min-w-0 items-center gap-3">
                {item.childCount > 0 ? (
                  <button
                    type="button"
                    aria-label={expanded ? "Collapse group" : "Expand group"}
                    className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-default-400 hover:bg-default-100"
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleExpand(item);
                    }}
                  >
                    <ChevronRightIcon
                      size={14}
                      className={
                        expanded ? "rotate-90 transition-transform" : "transition-transform"
                      }
                    />
                  </button>
                ) : (
                  <span className="h-6 w-6 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <button
                    type="button"
                    className={`block w-full cursor-pointer truncate text-left text-base font-semibold leading-tight ${isActive ? "text-primary" : "text-foreground"}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onRowClick(item);
                    }}
                  >
                    {item.name}
                  </button>
                </div>
              </div>
            );
          }

          return (
            <div className="min-w-0 pl-12">
              <button
                type="button"
                className={`block w-full cursor-pointer truncate text-left text-sm font-semibold ${isActive ? "text-primary" : "text-foreground"}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onRowClick(item);
                }}
              >
                {item.icon} {item.name}
              </button>
            </div>
          );
        },
      }),
      columnHelper.accessor("spent", {
        header: () => <span className="block text-right">Spent</span>,
        cell: ({ row, getValue }) => (
          <span
            className={`block text-right tabular-nums ${row.original.kind === "group" ? "text-base font-semibold text-foreground" : "text-sm font-semibold text-default-700"}`}
          >
            {formatCurrency(getValue())}
          </span>
        ),
      }),
      columnHelper.display({
        id: "progress",
        header: () => <span aria-hidden="true" />,
        cell: ({ row }) => (
          <BudgetProgress
            spent={row.original.spent}
            budget={row.original.budget}
            tone={
              row.original.kind === "group" && row.original.groupId === INCOME_GROUP_ID
                ? "income"
                : "spend"
            }
          />
        ),
      }),
      columnHelper.accessor("budget", {
        header: () => <span className="block text-left">Budgeted</span>,
        cell: ({ row, getValue }) => (
          <span
            className={`block text-left tabular-nums ${row.original.kind === "group" ? "text-base font-semibold text-foreground" : "text-sm font-semibold text-foreground"}`}
          >
            {formatCurrency(getValue())}
          </span>
        ),
      }),
    ],
    [columnHelper, expandedGroupIds, onRowClick, onToggleExpand, selectedRowId],
  );

  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const modelRows = table.getRowModel().rows;
  const incomeRow = modelRows.find(
    (row) => row.original.kind === "group" && row.original.groupId === INCOME_GROUP_ID,
  );
  const bodyRows = modelRows.filter((row) => row.id !== incomeRow?.id);

  const rowSurfaceClass = (id: string) =>
    selectedRowId === id
      ? "bg-[color-mix(in_oklch,var(--color-accent)_12%,transparent)]"
      : hoveredRowId === id
        ? "bg-[color-mix(in_oklch,var(--color-accent)_16%,transparent)]"
        : "";

  const renderDataRow = (row: (typeof modelRows)[number]) => {
    const item = row.original;
    const rowSurface = rowSurfaceClass(item.id);
    const cells = row.getVisibleCells();
    return (
      <tr
        key={row.id}
        className="cursor-pointer"
        onMouseEnter={() => setHoveredRowId(item.id)}
        onMouseLeave={() => setHoveredRowId((prev) => (prev === item.id ? null : prev))}
        onClick={() => onRowClick(item)}
      >
        {cells.map((cell, ci) => (
          <td
            key={cell.id}
            className={[
              "px-3 py-2.5 align-middle transition-[background-color,border-color,color] duration-150",
              rowSurface,
              cell.column.id === "progress" ? "text-center" : "text-left",
              ci === 0 ? "rounded-l-xl" : "",
              ci === cells.length - 1 ? "rounded-r-xl" : "",
            ].join(" ")}
          >
            {flexRender(cell.column.columnDef.cell, cell.getContext())}
          </td>
        ))}
      </tr>
    );
  };

  const columnGroup = () => (
    <colgroup>
      <col className="w-[34%]" />
      <col className="w-[18%]" />
      <col className="w-[30%]" />
      <col className="w-[18%]" />
    </colgroup>
  );

  const renderMobileRow = (item: CategoryTableRow) => {
    const isGroup = item.kind === "group";
    const isIncome = isGroup && item.groupId === INCOME_GROUP_ID;
    const expanded = expandedGroupIds.has(item.groupId);
    const hasBudget = item.budget > 0;

    return (
      <li
        key={item.id}
        className={`flex min-w-0 flex-col px-2 py-1 transition-colors duration-150 ${rowSurfaceClass(item.id)}`}
      >
        <div className="flex min-w-0 items-center gap-1">
          {isGroup && item.childCount > 0 ? (
            <button
              type="button"
              aria-label={expanded ? "Collapse group" : "Expand group"}
              onClick={() => onToggleExpand(item)}
              className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-default-400 active:bg-default-100"
            >
              <ChevronRightIcon
                size={16}
                className={expanded ? "rotate-90 transition-transform" : "transition-transform"}
              />
            </button>
          ) : (
            <span className="h-11 w-9 shrink-0" aria-hidden="true" />
          )}
          <button
            type="button"
            onClick={() => onRowClick(item)}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1.5 text-left active:opacity-70"
          >
            {item.icon ? (
              <span className="shrink-0 text-sm" aria-hidden="true">
                {item.icon}
              </span>
            ) : null}
            <span
              className={`min-w-0 flex-1 truncate ${isGroup ? "text-[15px] font-semibold" : "text-sm font-semibold"} ${selectedRowId === item.id ? "text-primary" : "text-foreground"}`}
            >
              {item.name}
            </span>
            <span
              className={`shrink-0 tabular-nums ${isGroup ? "text-[15px] font-semibold" : "text-sm font-semibold text-default-700"}`}
            >
              {formatCurrency(item.spent)}
            </span>
          </button>
        </div>
        {hasBudget ? (
          <div className="flex min-w-0 items-center gap-2 pl-9 pr-0.5">
            <div className="min-w-0 flex-1">
              <BudgetProgress
                spent={item.spent}
                budget={item.budget}
                tone={isIncome ? "income" : "spend"}
              />
            </div>
            <span className="shrink-0 text-[11px] tabular-nums text-default-400">
              of {formatCurrency(item.budget)}
            </span>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <Card className="w-full min-w-0 overflow-hidden bg-content1 shadow-none">
      <CardContent className="p-0">
        <ul className="flex flex-col divide-y divide-divider/20 py-1 md:hidden">
          {incomeRow ? renderMobileRow(incomeRow.original) : null}
          {bodyRows.map((row) => renderMobileRow(row.original))}
        </ul>
        <div className="hidden overflow-hidden md:block">
          {incomeRow ? (
            <table
              aria-label="Income"
              className="w-full table-fixed border-separate border-spacing-0"
            >
              {columnGroup()}
              <tbody>{renderDataRow(incomeRow)}</tbody>
            </table>
          ) : null}
          <table className="w-full table-fixed border-separate border-spacing-0">
            {columnGroup()}
            <thead>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      className={`px-3 py-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-default-400 ${
                        header.id === "category"
                          ? "w-[34%] text-left"
                          : header.id === "progress"
                            ? "w-[30%] text-center"
                            : "w-[18%] whitespace-nowrap text-left"
                      }`}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>{bodyRows.map((row) => renderDataRow(row))}</tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
