import type {
  AiProviderId,
  ClarificationCandidate,
  ConversationTurn,
  QuerySpec,
} from '@cda/shared';

export type InterpretationKind = 'query' | 'unsupported' | 'unsafe' | 'clarify' | 'chat';

export interface Interpretation {
  kind: InterpretationKind;
  confidence: number;
  templateId: string | null;
  spec: QuerySpec | null;
  rationale: string;
  suggestions: string[];
  assumptions?: string[];
  candidates?: ClarificationCandidate[];
  followUps?: string[];
  sql?: string;
  removed?: string[];
  language?: string;
  resultShape?: 'scalar' | 'ranking' | 'grouped' | 'comparison' | 'list';
  outputs?: Array<{
    name: string;
    unit: 'count' | 'currency' | 'percent' | 'ratio' | 'days' | 'text';
  }>;
  shareRequested?: boolean;
  provider?: AiProviderId;
  providerLabel?: string;
}

export interface AnalystContext {
  knownBranches: string[];
  knownCities: string[];
}

export interface Analyst {
  readonly name: string;
  interpret(
    question: string,
    context: AnalystContext,
    history?: ConversationTurn[],
  ): Promise<Interpretation>;
  review?(
    question: string,
    plan: string,
    rows: Array<Record<string, string | number | null>>,
  ): Promise<Interpretation | null>;
}

export class AnalystProviderError extends Error {
  constructor(
    message: string,
    readonly retryable = true,
  ) {
    super(message);
    this.name = 'AnalystProviderError';
  }
}

export class ModelOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelOutputError';
  }
}
