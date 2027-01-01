import type { KpiItem, TableSpec } from '@cda/shared';
import { formatCell } from '../utils/format';

export function KpiGrid({ items }: { items: KpiItem[] }) {
  return (
    <div className="kpi-grid" data-testid="kpi-grid">
      {items.map((item) => (
        <article className="kpi-card" key={item.id}>
          <span>{item.label}</span>
          <strong>{item.value}</strong>
          {item.hint ? <span>{item.hint}</span> : null}
        </article>
      ))}
    </div>
  );
}

export function DataTable({ table }: { table: TableSpec }) {
  return (
    <div className="table-wrap" data-testid="data-table">
      <table>
        <thead>
          <tr>
            {table.columns.map((column) => (
              <th key={column.key}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>
              {table.columns.map((column) => (
                <td key={column.key}>{formatCell(row[column.key] ?? null, column.format)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
