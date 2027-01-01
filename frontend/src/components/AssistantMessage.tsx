import { useMemo, useRef, useState } from 'react';
import type { AnalystAnswer, PresentationKind } from '@cda/shared';
import { copyChartPng, copyText, tableToCsv, tableToJson } from '../utils/export';
import { ChartView } from './ChartView';
import { DataTable, KpiGrid } from './ResultViews';

const LABELS: Record<PresentationKind, string> = {
  text: 'Answer',
  table: 'Table',
  kpi: 'KPI',
  bar: 'Bar',
  line: 'Line',
};

export function AssistantMessage({
  answer,
  onSuggestion,
}: {
  answer: AnalystAnswer;
  onSuggestion?: (question: string) => void;
}) {
  const available = answer.presentations.filter((kind) => {
    if (kind === 'table') return Boolean(answer.table);
    if (kind === 'kpi') return Boolean(answer.kpis?.length);
    if (kind === 'bar' || kind === 'line') return Boolean(answer.chart);
    return true;
  });
  const [view, setView] = useState<PresentationKind>(
    available.includes(answer.defaultPresentation) ? answer.defaultPresentation : 'text',
  );
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);

  const chartKind = view === 'line' ? 'line' : 'bar';

  const explanation = useMemo(() => answer.explanation, [answer.explanation]);

  async function handleCopy(kind: 'answer' | 'csv' | 'json' | 'chart'): Promise<void> {
    try {
      if (kind === 'answer') await copyText(answer.answerText);
      if (kind === 'csv' && answer.table) await copyText(tableToCsv(answer.table));
      if (kind === 'json' && answer.table) await copyText(tableToJson(answer.table));
      if (kind === 'chart' && chartRef.current) await copyChartPng(chartRef.current);
      setCopyStatus('Copied');
      window.setTimeout(() => setCopyStatus(null), 1400);
    } catch (error) {
      setCopyStatus(error instanceof Error ? error.message : 'Copy failed');
    }
  }

  return (
    <div className="bubble assistant">
      <p className="answer-text">{answer.answerText}</p>
      {answer.interpretedAs ? <p className="interpreted-as">{answer.interpretedAs}</p> : null}
      {answer.querySummary && answer.querySummary !== answer.interpretedAs ? (
        <p className="provider-label">{answer.querySummary}</p>
      ) : null}
      {answer.backupWarning ? <p className="provider-label">{answer.backupWarning}</p> : null}
      {answer.providerLabel ? (
        <p className="provider-label">Answered with {answer.providerLabel}</p>
      ) : null}

      {answer.assumptions && answer.assumptions.length > 0 ? (
        <div className="assumptions" aria-label="Assumptions used">
          <strong>Assumptions</strong>
          <ul>
            {answer.assumptions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {answer.status === 'clarify' && answer.candidates && answer.candidates.length > 0 ? (
        <div className="clarify-block">
          <p className="clarify-label">Did you mean?</p>
          <div className="chip-row" style={{ justifyContent: 'flex-start' }}>
            {answer.candidates.map((candidate) => (
              <button
                className="chip clarify-chip"
                key={candidate.question}
                type="button"
                title={candidate.question}
                onClick={() => onSuggestion?.(candidate.question)}
              >
                <span>{candidate.label}</span>
                <small>{candidate.question}</small>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {answer.status === 'answered' ? (
        <>
          <div className="toolbar" role="tablist" aria-label="Result presentation">
            {available.map((kind) => (
              <button
                key={kind}
                className={`tab ${view === kind ? 'active' : ''}`}
                onClick={() => setView(kind)}
                type="button"
              >
                {LABELS[kind]}
              </button>
            ))}
          </div>

          {view === 'kpi' && answer.kpis ? <KpiGrid items={answer.kpis} /> : null}
          {view === 'table' && answer.table ? <DataTable table={answer.table} /> : null}
          {(view === 'bar' || view === 'line') && answer.chart ? (
            <div ref={chartRef}>
              <ChartView chart={answer.chart} kind={chartKind} />
            </div>
          ) : null}

          <div className="toolbar">
            <button className="ghost-btn" type="button" onClick={() => void handleCopy('answer')}>
              Copy answer
            </button>
            {answer.table ? (
              <>
                <button className="ghost-btn" type="button" onClick={() => void handleCopy('csv')}>
                  Copy CSV
                </button>
                <button className="ghost-btn" type="button" onClick={() => void handleCopy('json')}>
                  Copy JSON
                </button>
              </>
            ) : null}
            {answer.chart ? (
              <button className="ghost-btn" type="button" onClick={() => void handleCopy('chart')}>
                Copy chart
              </button>
            ) : null}
            {copyStatus ? <span className="copy-status">{copyStatus}</span> : null}
          </div>
        </>
      ) : null}

      {answer.status !== 'clarify' && answer.suggestions.length > 0 ? (
        <div className="followups">
          {answer.status === 'answered' ? (
            <p className="clarify-label">Adjust this answer</p>
          ) : null}
          <div className="chip-row" style={{ justifyContent: 'flex-start' }}>
            {answer.suggestions.map((suggestion) => (
              <button
                className="chip"
                key={suggestion}
                type="button"
                onClick={() => onSuggestion?.(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <details className="explain">
        <summary>How I answered this</summary>
        <dl>
          <dt>Interpretation</dt>
          <dd>{explanation.interpretation}</dd>
          <dt>Tables</dt>
          <dd>{explanation.tables.join(', ') || 'None'}</dd>
          <dt>Query template</dt>
          <dd>
            {explanation.templateId} — {explanation.templateLabel}
          </dd>
          <dt>Rows</dt>
          <dd>
            {explanation.totalCount !== undefined
              ? `${explanation.rowCount} shown of ${explanation.totalCount}`
              : explanation.rowCount}
          </dd>
          {answer.providerLabel ? (
            <>
              <dt>Provider</dt>
              <dd>{answer.providerLabel}</dd>
            </>
          ) : null}
          <dt>Filters</dt>
          <dd>{explanation.filters.join('; ') || 'None'}</dd>
          <dt>Evidence</dt>
          <dd>{explanation.evidence ?? answer.evidence ?? 'Answered from the executed query'}</dd>
        </dl>
        {explanation.sqlPreview ? (
          <pre className="sql-preview">{explanation.sqlPreview}</pre>
        ) : null}
      </details>
    </div>
  );
}
