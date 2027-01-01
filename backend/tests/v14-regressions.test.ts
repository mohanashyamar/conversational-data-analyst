import { describe, expect, it } from 'vitest';
import { extractEntities, normalizeQuestion } from '../src/nlu/extract.js';
import { handleGracefully } from '../src/nlu/graceful.js';
import { preplanQuestion } from '../src/nlu/preplanner.js';
import { answerQuestion, clearAnswerCache } from '../src/pipeline/answerQuestion.js';

describe('v14 regressions', () => {
  it('parses a June to August range instead of stopping at June', () => {
    const entities = extractEntities(
      'How many active Retail customers in the North region joined between June and August 2025?',
    );
    expect(entities.dateFrom).toBe('2025-06-01');
    expect(entities.dateTo).toBe('2025-08-31');
  });

  it('keeps the live rule path off questions with dates or more than one filter', () => {
    expect(
      preplanQuestion(
        'How many active Retail customers in the North region joined between June and August 2025?',
      ),
    ).toBeNull();
    expect(preplanQuestion('How many customers are there in Hyderabad?')?.kind).toBe('query');
  });

  it('says an unknown city is not in the data and lists available cities', async () => {
    clearAnswerCache();
    const { answer } = await answerQuestion(
      'Show me the count of approved applications in Indore during March 2024.',
    );
    expect(answer.answerText).toMatch(/Indore isn't in the data/);
    expect(answer.answerText).toMatch(/available cities are/);
    expect(answer.answerText).toMatch(/2024/);
  });

  it('states how vague wording such as big ones was interpreted', () => {
    const result = handleGracefully('Chennai... those transactions, you know, the big ones');
    expect(result.notes.join(' ')).toMatch(/largest transactions by amount/);
  });

  it('strips possessives and does not repeat a correction note', () => {
    expect(normalizeQuestion("How many customers are in Mumbai's branches?")).toContain('mumbai');
    expect(normalizeQuestion("How many customers are in Mumbai's branches?")).not.toContain(
      'mumbais',
    );
    const result = handleGracefully("How many customers are in Mumbai's branches?");
    const mumbaiNotes = result.notes.filter((note) => /mumbai/i.test(note));
    expect(new Set(mumbaiNotes).size).toBe(mumbaiNotes.length);
  });
});
