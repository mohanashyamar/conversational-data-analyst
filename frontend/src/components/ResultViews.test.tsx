import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DataTable, KpiGrid } from './ResultViews';

describe('result views', () => {
  it('renders KPI cards', () => {
    render(
      <KpiGrid
        items={[
          { id: 'retail', label: 'Retail', value: '1,225', hint: 'Applications' },
          { id: 'sme', label: 'SME', value: '521', hint: 'Applications' },
        ]}
      />,
    );
    expect(screen.getByTestId('kpi-grid')).toBeInTheDocument();
    expect(screen.getByText('Retail')).toBeInTheDocument();
    expect(screen.getByText('1,225')).toBeInTheDocument();
  });

  it('renders a formatted data table', () => {
    render(
      <DataTable
        table={{
          columns: [
            { key: 'branch', label: 'Branch', format: 'text' },
            { key: 'rejection_rate', label: 'Rejection rate', format: 'percent' },
          ],
          rows: [{ branch: 'Mumbai Fort', rejection_rate: 8.7 }],
        }}
      />,
    );
    expect(screen.getByTestId('data-table')).toBeInTheDocument();
    expect(screen.getByText('Mumbai Fort')).toBeInTheDocument();
    expect(screen.getByText('8.7%')).toBeInTheDocument();
  });
});
