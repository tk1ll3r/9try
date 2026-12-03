import { ArrowDown } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../../../kernel/i18n";

export interface Column<Row> {
  key: string;
  label: string;
  cell(row: Row): ReactNode;
  sort?: string;
  align?: "end";
  wide?: boolean;
}

/**
 * Responsive sortable table with optional multi-select checkboxes (for bulk actions).
 * Wide screen: sticky-header table; narrow screen: elevated stacked cards.
 */
export function DataTable<Row>({ label, columns, rows, rowKey, onOpen, openLabel, selectLabel, sort, onSort, menu, selected, onToggle, onToggleAll }: {
  label: string; columns: Column<Row>[]; rows: Row[]; rowKey(row: Row): string;
  onOpen?(row: Row): void; openLabel?(row: Row): string; selectLabel?(row: Row): string; sort?: string; onSort?(sort: string): void; menu?(row: Row): ReactNode;
  selected?: ReadonlySet<string>; onToggle?(id: string): void; onToggleAll?(all: boolean): void;
}) {
  const selectable = !!selected && !!onToggle;
  const allSelected = selectable && rows.length > 0 && rows.every(r => selected.has(rowKey(r)));

  return <div className="admin-table-wrap">
    <table className="admin-table">
      <caption className="sr-only">{label}</caption>
      <thead><tr>
        {selectable && <th scope="col" className="admin-check-cell">
          <label className="admin-check-hit">
            <input type="checkbox" className="size-4 accent-[var(--chart-1)]" checked={allSelected}
              aria-label={t("Chọn tất cả dòng hiện tại")}
              onChange={e => onToggleAll?.(e.target.checked)} />
          </label>
        </th>}
        {columns.map(column => <th key={column.key} scope="col" className={`${column.align === "end" ? "num" : ""} ${column.wide ? "wide" : ""}`}
          aria-sort={column.sort && column.sort === sort ? "descending" : undefined}>
          {column.sort && onSort
            ? <button type="button" className="admin-sort" data-on={column.sort === sort || undefined} onClick={() => onSort(column.sort!)}>
              {column.label}<ArrowDown size={13} aria-hidden="true" />
            </button>
            : column.label}
        </th>)}
        {menu && <th scope="col"><span className="sr-only">{t("Thao tác")}</span></th>}
      </tr></thead>
      <tbody>{rows.map(row => {
        const key = rowKey(row);
        const isSelected = selectable && selected.has(key);
        return <tr key={key} data-selected={isSelected ? "true" : undefined}>
          {selectable && <td className="admin-check-cell">
            <label className="admin-check-hit">
              <input type="checkbox" className="size-4 accent-[var(--chart-1)]" checked={isSelected}
                aria-label={selectLabel ? selectLabel(row) : openLabel ? t("Chọn {0}", openLabel(row)) : t("Chọn dòng")}
                onChange={() => onToggle(key)} />
            </label>
          </td>}
          {columns.map((column, index) => <td key={column.key}
            className={`${column.align === "end" ? "num" : ""} ${column.wide ? "wide" : ""}`}
            data-label={column.label}
            data-show-label={index > 0 ? "true" : undefined}>
            {index === 0 && onOpen
              ? <button type="button" className="admin-row-open" onClick={() => onOpen(row)} aria-label={openLabel?.(row)}>{column.cell(row)}</button>
              : column.cell(row)}
          </td>)}
          {menu && <td className="admin-row-menu">{menu(row)}</td>}
        </tr>;
      })}</tbody>
    </table>
  </div>;
}
