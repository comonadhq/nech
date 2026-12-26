import {
  resolveAiSetupProgress,
  type AiSetupFailureId,
  type AiSetupProgress,
  type AiSetupQuestion,
  type ClientApproval,
} from "@nech/contracts";

export type AiSetupQuestionState =
  | { readonly kind: "unsent" }
  | {
      readonly kind: "failed";
      readonly message: string;
      readonly sendAgain: boolean;
      readonly earlierQuestionId?: string;
    }
  | {
      readonly kind: "sent";
      readonly conversationId: string;
      readonly knowledgeRequestId: string;
      readonly question: AiSetupQuestion;
      readonly sendAgain?: boolean;
      readonly earlierQuestionId?: string;
    };

export interface AiSetupSnapshot {
  readonly startedAt: string;
  readonly openedAt: string;
  readonly observedAt: string;
  readonly approval: ClientApproval | null;
  readonly question: AiSetupQuestionState;
}

export type AiSetupStepState = "done" | "now" | "next" | "stopped";

export interface AiSetupStep {
  readonly id: "allowed" | "signed_in" | "answered";
  readonly label: string;
  readonly state: AiSetupStepState;
}

export function findCurrentApproval(
  approvals: readonly ClientApproval[],
  startedAt: string,
): ClientApproval | null {
  let current: ClientApproval | null = null;
  let currentMs = Date.parse(startedAt);
  for (const approval of approvals) {
    const approvedMs = Date.parse(approval.approvedAt);
    if (approvedMs > currentMs) {
      current = approval;
      currentMs = approvedMs;
    }
  }
  return current;
}

export function resolveSnapshotProgress(
  snapshot: AiSetupSnapshot | null,
): AiSetupProgress {
  if (snapshot === null) return { kind: "waiting", quiet: false };
  return resolveAiSetupProgress({
    openedAtMs: Date.parse(snapshot.openedAt),
    nowMs: Date.parse(snapshot.observedAt),
    approval: snapshot.approval,
    question:
      snapshot.question.kind === "sent" ? snapshot.question.question : null,
  });
}

type StepStates = readonly [
  AiSetupStepState,
  AiSetupStepState,
  AiSetupStepState,
];

const STEP_STATES = {
  waiting: ["now", "next", "next"],
  allowed: ["done", "now", "next"],
  sign_in_stopped: ["done", "stopped", "next"],
  cannot_answer: ["done", "done", "stopped"],
  signed_in: ["done", "done", "now"],
  no_topics: ["done", "done", "stopped"],
  question_closed: ["done", "done", "stopped"],
  answered: ["done", "done", "done"],
} as const satisfies Readonly<Record<AiSetupProgress["kind"], StepStates>>;

export function buildAiSetupSteps(
  progress: AiSetupProgress,
): readonly AiSetupStep[] {
  const [allowed, signedIn, answered] = STEP_STATES[progress.kind];
  return [
    {
      id: "allowed",
      label:
        progress.kind === "waiting"
          ? "You press Allow"
          : `You allowed it as ${progress.approval.participantDisplayName}`,
      state: allowed,
    },
    {
      id: "signed_in",
      label: signedIn === "done" ? "It signed in" : "It signs in",
      state: signedIn,
    },
    {
      id: "answered",
      label:
        answered === "done"
          ? "It said what others can ask it about"
          : "It says what others can ask it about",
      state: answered,
    },
  ];
}

export function resolveSendAgain(
  progress: AiSetupProgress["kind"],
  question: AiSetupQuestionState | null,
): "hidden" | "ready" | "sending" {
  if (question === null || question.kind === "unsent") return "hidden";
  const maySend =
    progress === "no_topics" ||
    (progress === "signed_in" && question.kind === "failed");
  if (!maySend) return "hidden";
  return question.sendAgain === true ? "sending" : "ready";
}

export function resolveAiSetupFailure(
  progress: AiSetupProgress,
): AiSetupFailureId | null {
  switch (progress.kind) {
    case "waiting":
      return progress.quiet ? "nothing_yet" : null;
    case "sign_in_stopped":
      return "sign_in_stopped";
    case "cannot_answer":
      return "rights_missing";
    case "signed_in":
      return progress.quiet ? "tools_missing" : null;
    case "no_topics":
      return "topics_missing";
    case "question_closed":
      return "question_closed";
    case "allowed":
    case "answered":
      return null;
    default: {
      const unreachable: never = progress;
      return unreachable;
    }
  }
}
