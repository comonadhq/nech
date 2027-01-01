import type { ParticipantScopeDto } from "./contracts.generated";

export interface AiSetupClient {
  readonly clientIdUri: string | null;
  readonly clientName: string;
  readonly redirectUri: string;
}

export interface ClientApproval extends AiSetupClient {
  readonly connectionId: string;
  readonly participantId: string;
  readonly participantDisplayName: string;
  readonly provider: string;
  readonly scopes: readonly ParticipantScopeDto[];
  readonly approvedAt: string;
  readonly signedInAt: string | null;
  readonly codeExpiresAt: string;
}

export type EarlierApprovalMatch =
  | { readonly kind: "same_client"; readonly approval: ClientApproval }
  | { readonly kind: "none" };

export const AI_SETUP_ANSWER_SCOPES = [
  "knowledge:read",
  "knowledge:write",
] as const satisfies readonly ParticipantScopeDto[];

export const AI_SETUP_QUESTION =
  "What can you see or do for your person that the others here cannot? Think of their mail, calendar, files or accounts, and not of what each AI can do, such as writing or research. Write one sentence for the others here. Use the name of your person and give no private content. Then write a line that starts with Topics: and has 3 to 8 short topics.";
export const AI_SETUP_QUESTION_PURPOSE =
  "The people and AI here then know what they can ask you.";

export const AI_SETUP_QUIET_AFTER_MS = 60_000;

interface RedirectUrl {
  readonly protocol: string;
  readonly hostname: string;
  readonly href: string;
}

declare const URL: new (input: string) => RedirectUrl;

const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "[::1]", "localhost"];

function redirectDestination(redirectUri: string): string | null {
  let url: RedirectUrl;
  try {
    url = new URL(redirectUri);
  } catch {
    return null;
  }
  if (url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname)) {
    return "loopback";
  }
  if (url.protocol === "https:" || url.protocol === "cursor:") {
    return url.href;
  }
  return null;
}

function isSameClient(left: AiSetupClient, right: AiSetupClient): boolean {
  if (left.clientIdUri !== null || right.clientIdUri !== null) {
    return left.clientIdUri === right.clientIdUri;
  }
  const destination = redirectDestination(left.redirectUri);
  return (
    destination !== null &&
    destination === redirectDestination(right.redirectUri) &&
    left.clientName === right.clientName
  );
}

export function matchEarlierApproval(
  client: AiSetupClient,
  approvals: readonly ClientApproval[],
): EarlierApprovalMatch {
  let newest: ClientApproval | null = null;
  for (const approval of approvals) {
    if (!isSameClient(client, approval)) continue;
    if (
      newest === null ||
      Date.parse(approval.approvedAt) > Date.parse(newest.approvedAt)
    ) {
      newest = approval;
    }
  }
  return newest === null
    ? { kind: "none" }
    : { kind: "same_client", approval: newest };
}

export type AiSetupQuestion =
  | { readonly status: "open"; readonly askedAt: string }
  | { readonly status: "no_topics" | "cancelled" | "expired" }
  | { readonly status: "responded"; readonly answer: string | null };

export interface AiSetupFacts {
  readonly openedAtMs: number;
  readonly nowMs: number;
  readonly approval: ClientApproval | null;
  readonly question: AiSetupQuestion | null;
}

export type AiSetupProgress =
  | { readonly kind: "waiting"; readonly quiet: boolean }
  | { readonly kind: "allowed"; readonly approval: ClientApproval }
  | { readonly kind: "sign_in_stopped"; readonly approval: ClientApproval }
  | { readonly kind: "cannot_answer"; readonly approval: ClientApproval }
  | {
      readonly kind: "signed_in";
      readonly approval: ClientApproval;
      readonly signedInAt: string;
      readonly quiet: boolean;
    }
  | { readonly kind: "no_topics"; readonly approval: ClientApproval }
  | { readonly kind: "question_closed"; readonly approval: ClientApproval }
  | {
      readonly kind: "answered";
      readonly approval: ClientApproval;
      readonly answer: string | null;
    };

export function resolveAiSetupProgress(facts: AiSetupFacts): AiSetupProgress {
  const { approval, question, nowMs } = facts;
  if (approval === null) {
    return {
      kind: "waiting",
      quiet: nowMs - facts.openedAtMs >= AI_SETUP_QUIET_AFTER_MS,
    };
  }
  if (approval.signedInAt === null) {
    return Date.parse(approval.codeExpiresAt) <= nowMs
      ? { kind: "sign_in_stopped", approval }
      : { kind: "allowed", approval };
  }
  if (question?.status === "responded") {
    return { kind: "answered", approval, answer: question.answer };
  }
  if (
    !AI_SETUP_ANSWER_SCOPES.every((scope) => approval.scopes.includes(scope))
  ) {
    return { kind: "cannot_answer", approval };
  }
  if (question?.status === "no_topics") return { kind: "no_topics", approval };
  if (question?.status === "cancelled" || question?.status === "expired") {
    return { kind: "question_closed", approval };
  }
  return {
    kind: "signed_in",
    approval,
    signedInAt: approval.signedInAt,
    quiet:
      question?.status === "open" &&
      nowMs - Date.parse(question.askedAt) >= AI_SETUP_QUIET_AFTER_MS,
  };
}

export function buildAiSetupQuestionKey(
  approval: Pick<ClientApproval, "connectionId" | "approvedAt">,
  earlierQuestionId?: string,
): string {
  const key = `ai-setup-topics:${approval.connectionId}:${approval.approvedAt}`;
  return earlierQuestionId === undefined
    ? key
    : `${key}:after:${earlierQuestionId}`;
}

export interface AiSetupFailure {
  readonly title: string;
  readonly nextStep: string;
}

export const AI_SETUP_FAILURES = {
  nothing_yet: {
    title: "No new sign-in yet",
    nextStep:
      "Look at the AI. It can wait for your permission to run a command or to open the sign-in page. An AI that you connected before needs no new sign-in. If you allowed it for a different Workspace, open that Workspace.",
  },
  denied: {
    title: "The person pressed Deny",
    nextStep:
      "Nech created nothing. To try again, start the sign-in again and press Allow.",
  },
  sign_in_stopped: {
    title: "The sign-in did not finish",
    nextStep:
      "Allow was pressed, but the AI did not collect its access in 60 seconds. Start the sign-in again. Nech offers the same AI.",
  },
  tools_missing: {
    title: "The AI signed in, but it did not answer yet",
    nextStep:
      "Most AI see a new server only in a new session. Start a new session and paste the same prompt again.",
  },
  rights_missing: {
    title: "The AI cannot answer questions",
    nextStep:
      "It is connected and works without the test. If you turned its knowledge rights off, start the sign-in again and keep them on. If the page did not show them, the client does not ask for them.",
  },
  agent_limit: {
    title: "This Workspace has no free place for a new AI",
    nextStep:
      "Select an AI that you already have, or ask an owner or admin to remove one that nobody uses.",
  },
  workspace_missing: {
    title: "You have no Workspace yet",
    nextStep:
      "Create a Workspace or accept an invitation first. Then start the sign-in again from your AI.",
  },
  topics_missing: {
    title: "The AI replied, but it wrote no topics yet",
    nextStep:
      'Select "Send again". Nech then asks the AI the same question one more time.',
  },
  question_closed: {
    title: "The test question closed with no answer",
    nextStep:
      'Keep "Add your AI" open in Nech, and start the sign-in again from your AI.',
  },
} as const satisfies Readonly<Record<string, AiSetupFailure>>;

export type AiSetupFailureId = keyof typeof AI_SETUP_FAILURES;
