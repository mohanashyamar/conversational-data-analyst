import type { QuerySpec } from '@cda/shared';

export type InterpretationKind = 'query' | 'unsupported' | 'unsafe';

export interface Interpretation {
  kind: InterpretationKind;
  confidence: number;
  templateId: string | null;
  spec: QuerySpec | null;
  rationale: string;
  suggestions: string[];
}

export interface AnalystContext {
  knownBranches: string[];
  knownCities: string[];
}

export interface Analyst {
  readonly name: string;
  interpret(question: string, context: AnalystContext): Promise<Interpretation>;
}
