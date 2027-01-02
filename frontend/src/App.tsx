import { useEffect, useMemo, useRef, useState } from 'react';
import type { AnalystAnswer, SuggestionItem } from '@cda/shared';
import { EXAMPLE_QUESTIONS } from '@cda/shared';
import { askQuestion, fetchOverview, fetchSuggestions } from './api/client';
import { AssistantMessage } from './components/AssistantMessage';
import { VoiceControls } from './components/VoiceControls';
import { useTheme } from './hooks/useTheme';

interface ChatTurn {
  id: string;
  question: string;
  answer?: AnalystAnswer;
  error?: string;
  pending?: boolean;
  stage?: string;
}

const STAGES = [
  'Reading the question…',
  'Choosing an allow-listed query…',
  'Running a read-only lookup…',
];

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>(EXAMPLE_QUESTIONS);
  const [overview, setOverview] = useState<{
    branches: number;
    customers: number;
    applications: number;
    transactions: number;
  } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem('cda-chat');
    if (saved) {
      try {
        setTurns(JSON.parse(saved) as ChatTurn[]);
      } catch {
        window.localStorage.removeItem('cda-chat');
      }
    }
    void fetchSuggestions()
      .then(setSuggestions)
      .catch(() => undefined);
    void fetchOverview()
      .then(setOverview)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const node = threadRef.current;
    if (!node) return;
    const scrollToLatest = () => {
      const latest = node.lastElementChild;
      if (latest instanceof HTMLElement) {
        latest.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
      node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
    };
    scrollToLatest();
    const frame = window.requestAnimationFrame(scrollToLatest);
    const timer = window.setTimeout(scrollToLatest, 180);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [turns]);

  useEffect(() => {
    window.localStorage.setItem('cda-chat', JSON.stringify(turns.filter((turn) => !turn.pending)));
  }, [turns]);

  const history = useMemo(() => turns.filter((turn) => turn.answer || turn.error), [turns]);

  async function submit(question: string): Promise<void> {
    const trimmed = question.trim();
    if (!trimmed || busy) return;
    const id = crypto.randomUUID();
    setBusy(true);
    setDraft('');
    setTurns((current) => [
      ...current,
      { id, question: trimmed, pending: true, stage: STAGES[0] ?? 'Working…' },
    ]);

    const timers = [
      window.setTimeout(() => {
        setTurns((current) =>
          current.map((turn) =>
            turn.id === id ? { ...turn, stage: STAGES[1] ?? 'Working…' } : turn,
          ),
        );
      }, 280),
      window.setTimeout(() => {
        setTurns((current) =>
          current.map((turn) =>
            turn.id === id ? { ...turn, stage: STAGES[2] ?? 'Working…' } : turn,
          ),
        );
      }, 620),
    ];

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const historyTurns = turns
        .filter((turn) => turn.answer)
        .slice(-6)
        .map((turn) => ({
          question: turn.question,
          ...(turn.answer?.answerText ? { answerText: turn.answer.answerText } : {}),
          ...(turn.answer?.spec ? { spec: turn.answer.spec } : {}),
          ...(turn.answer?.context ? { context: turn.answer.context } : {}),
          ...(turn.answer?.resultRows ? { resultRows: turn.answer.resultRows } : {}),
        }));
      const answer = await askQuestion(trimmed, historyTurns, controller.signal);
      setTurns((current) =>
        current.map((turn) => (turn.id === id ? { id, question: trimmed, answer } : turn)),
      );
    } catch (error) {
      setTurns((current) =>
        current.map((turn) =>
          turn.id === id
            ? {
                id,
                question: trimmed,
                error: error instanceof Error ? error.message : 'The request failed.',
              }
            : turn,
        ),
      );
    } finally {
      timers.forEach((timer) => window.clearTimeout(timer));
      setBusy(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">C</div>
          <div>
            <h1>Conversational Data Analyst</h1>
            <p>Ask banking questions. Get answers from a controlled relational model.</p>
          </div>
        </div>
        <div className="topbar-actions">
          <button
            className="ghost-btn"
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
          >
            History
          </button>
          <button
            className="ghost-btn"
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              setTurns([]);
              window.localStorage.removeItem('cda-chat');
            }}
          >
            New chat
          </button>
          <button className="ghost-btn" type="button" onClick={toggleTheme}>
            {theme === 'light' ? 'Dark mode' : 'Light mode'}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <h2>Dataset</h2>
          <div className="stat-grid">
            <div className="stat">
              <strong>{overview?.branches ?? '—'}</strong>
              <span>Branches</span>
            </div>
            <div className="stat">
              <strong>{overview?.customers ?? '—'}</strong>
              <span>Customers</span>
            </div>
            <div className="stat">
              <strong>{overview?.applications ?? '—'}</strong>
              <span>Applications</span>
            </div>
            <div className="stat">
              <strong>{overview?.transactions ?? '—'}</strong>
              <span>Transactions</span>
            </div>
          </div>
          <h2>Session history</h2>
          <div className="history-list">
            {history.length === 0 ? (
              <p className="hint">Asked questions will appear here.</p>
            ) : null}
            {history.map((turn) => (
              <button
                className="history-item"
                key={turn.id}
                type="button"
                onClick={() => setDraft(turn.question)}
              >
                {turn.question}
                <small>{turn.answer?.explanation.templateLabel ?? turn.error ?? 'Asked'}</small>
              </button>
            ))}
          </div>
        </aside>

        <main className="chat-pane">
          <div className="thread" ref={threadRef}>
            {turns.length === 0 ? (
              <section className="empty-state">
                <h2>What should we look at?</h2>
                <p>
                  Ask about onboarding, rejection rates, branch performance, or transaction value.
                  Every answer is produced from allow-listed, parameterized queries.
                </p>
                <div className="chip-row">
                  {suggestions.map((item) => (
                    <button
                      className="chip"
                      key={item.id}
                      type="button"
                      onClick={() => void submit(item.question)}
                    >
                      {item.question}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {turns.map((turn) => (
              <div key={turn.id}>
                <div className="bubble-row user">
                  <div className="bubble user">{turn.question}</div>
                </div>
                <div className="bubble-row">
                  {turn.pending ? (
                    <div className="bubble assistant">
                      <p className="typing">{turn.stage}</p>
                      <div className="skeleton" aria-hidden="true">
                        <span style={{ width: '80%' }} />
                        <span style={{ width: '62%' }} />
                        <span style={{ width: '90%' }} />
                      </div>
                    </div>
                  ) : null}
                  {turn.error ? (
                    <div className="error-banner">
                      {turn.error}{' '}
                      <button
                        className="ghost-btn"
                        type="button"
                        onClick={() => void submit(turn.question)}
                      >
                        Retry
                      </button>
                    </div>
                  ) : null}
                  {turn.answer ? (
                    <AssistantMessage
                      answer={turn.answer}
                      onSuggestion={(question) => void submit(question)}
                    />
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <form
            className="composer"
            onSubmit={(event) => {
              event.preventDefault();
              void submit(draft);
            }}
          >
            {turns.length > 0 ? (
              <div className="chip-row" style={{ justifyContent: 'flex-start', marginBottom: 10 }}>
                {suggestions.slice(0, 4).map((item) => (
                  <button
                    className="chip"
                    key={item.id}
                    type="button"
                    onClick={() => void submit(item.question)}
                  >
                    {item.question}
                  </button>
                ))}
              </div>
            ) : null}
            <VoiceControls
              draft={draft}
              onDraft={setDraft}
              onAutoSend={(value) => void submit(value)}
              spokenText={
                [...turns].reverse().find((turn) => turn.answer)?.answer?.answerText ?? null
              }
            />
            <div className="composer-box">
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="e.g. Which branches have the highest rejection rate?"
                aria-label="Question"
                maxLength={500}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void submit(draft);
                  }
                }}
              />
              {busy ? (
                <button
                  className="ghost-btn"
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                >
                  Cancel
                </button>
              ) : null}
              <button className="send-btn" type="submit" disabled={busy || draft.trim() === ''}>
                Ask
              </button>
            </div>
            <p className="hint">
              Enter to send · Shift+Enter for a new line · Questions are sent to the configured AI
              provider
            </p>
          </form>
        </main>
      </div>
    </div>
  );
}
