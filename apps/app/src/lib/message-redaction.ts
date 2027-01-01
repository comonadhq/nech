import type { RedactCorrelatedInputDto } from "@nech/contracts/schemas";
import type { WebMessageKind } from "./workspace-shell-model";

export type RedactionReason = RedactCorrelatedInputDto["reason"];

export const REDACTION_REASONS = [
  { code: "personal_data", label: "Personal data" },
  { code: "confidential", label: "Confidential" },
  { code: "legal_request", label: "Legal request" },
  { code: "other", label: "Other reason" },
] as const satisfies readonly {
  readonly code: RedactionReason;
  readonly label: string;
}[];

export interface RedactionQuestion {
  readonly title: string;
  readonly text: string;
  readonly facts: readonly string[];
}

const WAITING_TEXT =
  "When a text of an AI waits here for a yes, it goes away too.";
const OTHER_THINGS =
  "Files stay in the Library. Other replies in the thread stay until somebody deletes them.";
const SAVED_FACTS =
  "A fact that Nech kept from a different answer ends and loses its text when it stands only on these messages, also words that a person added. The answer in the thread of its own question stays. To remove it too, redact that question. A fact that somebody wrote in Memory and a proposal from “Extract memories” keep their text.";
const COPIES =
  "A copy that left the chat stays, such as a sent email, a workspace export or a ZIP file.";

export function askAboutRedaction(
  kind: WebMessageKind,
): RedactionQuestion | null {
  switch (kind) {
    case "request":
    case "response":
    case "event":
      return {
        title: "Remove the text of this request for good?",
        text: "The title, the task, the data, each answer with its data and each note go away in all messages of this request. Nobody can bring them back.",
        facts: [
          "This does not end the request. Its state, the names and the times stay.",
          WAITING_TEXT,
          OTHER_THINGS,
          SAVED_FACTS,
          COPIES,
        ],
      };
    case "handoff":
      return {
        title: "Remove the text of this handoff for good?",
        text: "The title, the goal, the summary, what must come back, the limits, the decisions, the open questions, the links, the result and each note go away in all messages of this handoff. Nobody can bring them back.",
        facts: [
          "This does not end the handoff. Its state, the names and the times stay.",
          "Its own ZIP files stop working, and their names lose the title.",
          WAITING_TEXT,
          OTHER_THINGS,
          SAVED_FACTS,
          COPIES,
        ],
      };
    case "knowledge_request":
    case "knowledge_response":
      return {
        title: "Remove the text of this question for good?",
        text: "The question and its purpose, the answer on its card with its sources and notes, and the fact that came from it go away. Nobody can bring them back.",
        facts: [
          "When the question is still open, it ends.",
          WAITING_TEXT,
          "Files stay in the Library. Other replies in the thread stay until somebody deletes them, also a reply that is the answer.",
          SAVED_FACTS,
          COPIES,
        ],
      };
    case "approval_request":
    case "approval_response":
      return {
        title: "Remove the text of this approval for good?",
        text: "The reason, what happens, the exact details and each note go away in all messages of this approval. Nobody can bring them back.",
        facts: [
          "This does not end the approval. A yes that somebody gave still counts. When it is still open, nobody can approve it in the app any more.",
          WAITING_TEXT,
          OTHER_THINGS,
          SAVED_FACTS,
          COPIES,
        ],
      };
    case "message":
    case "unknown":
      return null;
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export interface RedactionProblem {
  readonly text: string;
  readonly mayBeGone: boolean;
}

export function describeRedactionFailure(
  status: number | null,
  mayBeGone: boolean,
): RedactionProblem {
  if (status === null || status < 400 || status >= 500)
    return {
      text: "Nech does not know if the text is gone. Check your connection and try again. A second press is safe.",
      mayBeGone: true,
    };
  const result = mayBeGone
    ? "Nech does not know if the text is gone."
    : "Nech did not remove the text.";
  switch (status) {
    case 401:
      return {
        text: `${result} You are not signed in any more. Copy each text that you did not send, and then sign in again.`,
        mayBeGone,
      };
    case 403:
      return {
        text: `${result} Only an owner or an admin of the workspace can do this.`,
        mayBeGone,
      };
    default:
      return {
        text: `${result} Look at the message, and try again.`,
        mayBeGone,
      };
  }
}
