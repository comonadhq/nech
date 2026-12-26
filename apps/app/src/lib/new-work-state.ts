import type { NewHandoffDraft } from "./new-handoff";
import type { NewRequestDraft, NewWorkMessage } from "./new-work";

export interface UnsentWork {
  readonly message: NewWorkMessage;
  readonly title: string;
  readonly key: string;
}

export interface NewWorkState<Draft> {
  readonly draft: Draft;
  readonly sending: UnsentWork | null;
  readonly unresolved: UnsentWork | null;
  readonly refusal: string | null;
}

export interface NewWorkDrafts {
  readonly request: NewWorkState<NewRequestDraft>;
  readonly handoff: NewWorkState<NewHandoffDraft>;
}

export function startNewWork<Draft>(draft: Draft): NewWorkState<Draft> {
  return { draft, sending: null, unresolved: null, refusal: null };
}
