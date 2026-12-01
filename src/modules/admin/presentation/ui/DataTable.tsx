import { ArrowDown } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../../../kernel/i18n";

export interface Column<Row> {
  key: string;
  label: string;
  cell(row: Row): ReactNode;
  /** The server's sort for this column; the column header sorts by it when given. */
  sort?: string;
  align?: "end";
  /** Left out of the narrow layout (shown in the row's detail instead). */
  wide?: boolean;
}

/**
 * Rows in columns on a wide screen, stacked blocks on a phone. A row opens on a click (its first cell is a button);
 * a column header sorts when the column can be sorted (the sort is the server's, newest or largest first).
 */
export function DataTable<Row>({ label, columns, rows, rowKey, onOpen, openLabel, sort, onSort, menu }: {
  label: string; columns: Column<Row>[]; rows: Row[]; rowKey(row: Row): string;
  onOpen?(row: Row): void; openLabel?(row: Row): string; sort?: string; onSort?(sort: string): void; menu?(row: Row): ReactNode;
}) {
  return <div className="admin-table-wrap">
    <table className="admin-table">
      <caption className="sr-only">{label}</caption>
      <thead><tr>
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
      <tbody>{rows.map(row => <tr key={rowKey(row)}>
        {columns.map((column, index) => <td key={column.key} className={`${column.align === "end" ? "num" : ""} ${column.wide ? "wide" : ""}`} data-label={column.label}>
          {index === 0 && onOpen
            ? <button type="button" className="admin-row-open" onClick={() => onOpen(row)} aria-label={openLabel?.(row)}>{column.cell(row)}</button>
            : column.cell(row)}
        </td>)}
        {menu && <td className="admin-row-menu">{menu(row)}</td>}
      </tr>)}</tbody>
    </table>
  </div>;
}
