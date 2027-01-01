import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ChartSpec } from '@cda/shared';
import { formatChartValue } from '../utils/format';

const SERIES_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];

interface ChartViewProps {
  chart: ChartSpec;
  kind: 'bar' | 'line';
}

export function ChartView({ chart, kind }: ChartViewProps) {
  const tooltipFormatter = (value: unknown) => {
    const numeric = typeof value === 'number' ? value : Number(value);
    return formatChartValue(Number.isFinite(numeric) ? numeric : 0, chart.valueFormat);
  };

  return (
    <div className="chart-frame" data-testid="chart-frame">
      <ResponsiveContainer width="100%" height="100%">
        {kind === 'line' ? (
          <LineChart data={chart.data} margin={{ top: 12, right: 16, left: 8, bottom: 8 }}>
            <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
            <XAxis
              dataKey={chart.xKey}
              tick={{ fill: 'var(--muted)', fontSize: 12 }}
              interval={chart.data.length > 12 ? 2 : 0}
              minTickGap={16}
            />
            <YAxis
              tick={{ fill: 'var(--muted)', fontSize: 12 }}
              tickFormatter={(value: number) => formatChartValue(value, chart.valueFormat)}
              width={78}
            />
            <Tooltip formatter={tooltipFormatter} />
            <Legend />
            {chart.series.map((series, index) => (
              <Line
                key={series.key}
                type="monotone"
                dataKey={series.key}
                name={series.label}
                stroke={SERIES_COLORS[index % SERIES_COLORS.length] ?? '#0f6b66'}
                strokeWidth={2.4}
                dot={false}
              />
            ))}
          </LineChart>
        ) : (
          <BarChart data={chart.data} margin={{ top: 12, right: 16, left: 8, bottom: 8 }}>
            <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
            <XAxis
              dataKey={chart.xKey}
              tick={{ fill: 'var(--muted)', fontSize: 12 }}
              interval={0}
              angle={chart.data.length > 6 ? -20 : 0}
              textAnchor={chart.data.length > 6 ? 'end' : 'middle'}
              height={chart.data.length > 6 ? 70 : 30}
            />
            <YAxis
              tick={{ fill: 'var(--muted)', fontSize: 12 }}
              tickFormatter={(value: number) => formatChartValue(value, chart.valueFormat)}
              width={78}
            />
            <Tooltip formatter={tooltipFormatter} />
            <Legend />
            {chart.series.map((series, index) => (
              <Bar
                key={series.key}
                dataKey={series.key}
                name={series.label}
                fill={SERIES_COLORS[index % SERIES_COLORS.length] ?? '#0f6b66'}
                radius={[6, 6, 0, 0]}
              />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
