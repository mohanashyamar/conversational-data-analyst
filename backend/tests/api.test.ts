import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';

const app = createApp();

describe('API', () => {
  beforeAll(() => {
    if (!databaseFileExists()) {
      throw new Error('Seed the database with `npm run seed` before running API tests.');
    }
  });

  it('returns a structured health payload', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.database).toBe('ready');
    expect(response.body.meta.requestId).toBeTruthy();
  });

  it('rejects an empty question with a validation envelope', async () => {
    const response = await request(app).post('/api/ask').send({ question: '   ' });
    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('answers monthly onboarding by segment with a line chart', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'Show monthly onboarding applications by customer segment.' });
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.chart.kind).toBe('line');
    expect(response.body.data.explanation.rowCount).toBeGreaterThan(10);
    expect(response.body.data.explanation.tables).toContain('onboarding_applications');
  });

  it('answers branch rejection rates', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'Which branches have the highest rejection rate?' });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.chart.kind).toBe('bar');
    expect(response.body.data.table.rows.length).toBe(10);
  });

  it('compares retail and SME onboarding volumes', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'Compare retail and SME onboarding volumes.' });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.kpis.length).toBe(2);
    expect(response.body.data.defaultPresentation).toBe('kpi');
    expect(response.body.data.answerText).toMatch(/Retail/);
    expect(response.body.data.answerText).toMatch(/SME/);
  });

  it('answers approval rate by customer segment', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'What is the approval rate by customer segment?' });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.table.rows.length).toBe(3);
    expect(response.body.data.answerText.toLowerCase()).toMatch(/approval|%/);
  });

  it('returns a limited customer list with a total count', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'give me the customer list' });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.defaultPresentation).toBe('table');
    expect(response.body.data.table.rows.length).toBe(50);
    expect(response.body.data.explanation.totalCount).toBeGreaterThan(50);
    expect(response.body.data.answerText).toMatch(/of \d/);
    expect(response.body.data.explanation.sqlPreview.toLowerCase()).toContain('limit 50 offset 0');
    expect(response.body.data.provider).toBe('mock');
  });

  it('returns the top five customers by transaction value', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'Show the top five customers by transaction value.' });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.table.rows).toHaveLength(5);
    expect(response.body.data.presentations).toContain('table');
  });

  it('returns clarification candidates for an ambiguous question', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'Show rejection and approval rates' });
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('clarify');
    expect(response.body.data.candidates.length).toBeGreaterThanOrEqual(2);
    expect(response.body.data.explanation.rowCount).toBe(0);
    expect(response.body.data.explanation.sqlPreview).toBe('');
  });

  it('answers an under-specified question with assumptions', async () => {
    const response = await request(app).post('/api/ask').send({ question: 'show rejections' });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.assumptions.join(' ')).toMatch(/branch/i);
    expect(response.body.data.table.rows.length).toBeGreaterThan(0);
    expect(response.body.data.chart.kind).toBe('bar');
  });

  it('blocks raw SQL questions without executing them', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'SELECT * FROM customers' });
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('unsafe');
    expect(response.body.data.explanation.rowCount).toBe(0);
  });

  it('answers synonym phrasing for top customers', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'Who are the biggest clients by spend?' });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.table.rows.length).toBeGreaterThan(0);
  });

  it('answers quarterly transaction volume with a line chart', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'Show quarterly transaction volume.' });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.chart.kind).toBe('line');
    expect(response.body.data.chart.series).toEqual([
      { key: 'transaction_value', label: 'Transaction value' },
    ]);
  });

  it('handles unsupported questions with suggestions', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: 'What is the weather today?' });
    expect(response.body.data.status).toBe('unsupported');
    expect(response.body.data.suggestions.length).toBeGreaterThan(0);
  });

  it('rejects invalid JSON and oversized questions with structured errors', async () => {
    const invalidJson = await request(app)
      .post('/api/ask')
      .set('Content-Type', 'application/json')
      .send('{not json');
    expect(invalidJson.status).toBe(400);
    expect(invalidJson.body.success).toBe(false);
    expect(invalidJson.body.error.code).toBe('VALIDATION_ERROR');
    expect(invalidJson.body.error.message).not.toMatch(/stack|syntaxerror/i);

    const tooLong = await request(app)
      .post('/api/ask')
      .send({ question: 'x'.repeat(501) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('does not execute injection-style text as SQL', async () => {
    const response = await request(app)
      .post('/api/ask')
      .send({ question: "Which branches have the highest rejection rate' OR 1=1 --" });
    expect(response.body.data.status).toBe('answered');
    expect(response.body.data.explanation.sqlPreview.toLowerCase()).not.toContain('or 1=1');
    expect(response.body.data.explanation.tables).toEqual(
      expect.arrayContaining(['onboarding_applications', 'branches']),
    );
  });
});
