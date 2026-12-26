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

const CODES_WITH_NOTHING_STORED: readonly (string | null)[] = [
  "INVALID_INPUT",
  "CONFLICT",
  "REQUEST_UNAVAILABLE",
  "ARTEFACT_UNAVAILABLE",
  "MEMORY_UNAVAILABLE",
  "MEMORY_VERSION_CONFLICT",
];

export const canBeStoredAlready = (
  isAgain: boolean,
  code: string | null,
): boolean => isAgain && !CODES_WITH_NOTHING_STORED.includes(code);

export function describeRefusedAgain(status: number): string {
  switch (status) {
    case 402:
      return "The Workspace is read-only now, or its plan has reached a limit. Nech did not send it again.";
    case 400:
    case 403:
    case 404:
    case 409:
      return "This person or AI cannot get it in this chat now. Nech did not send it again.";
    default:
      return "Nech did not send it again. Try again in a minute.";
  }
}
