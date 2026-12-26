import type { ParticipantScopeDto } from "../../lib/connections-model";
import type { PendingOAuthRequestParams } from "../../lib/oauth-cookie";
import type { OAuthWorkspaceOption } from "../../lib/oauth-consent-model";

export interface VerifiedOAuthSummary {
  readonly clientId: string;
  readonly clientIdKind?: "dcr" | "cimd" | undefined;
  readonly clientIdHost?: string | undefined;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly resource: string;
  readonly codeChallenge: string;
  readonly scopes: readonly ParticipantScopeDto[];
  readonly state?: string | undefined;
  readonly logoUri?: string | undefined;
  readonly clientUri?: string | undefined;
  readonly policyUri?: string | undefined;
  readonly tosUri?: string | undefined;
}

export type OAuthInvalidNextStep = "sign_in_again" | "load_again";

export type OAuthConsentState =
  | {
      readonly kind: "invalid";
      readonly nextStep: OAuthInvalidNextStep;
      readonly title: string;
      readonly message: string;
    }
  | {
      readonly kind: "signed_out";
      readonly summary: VerifiedOAuthSummary;
      readonly rawParams: PendingOAuthRequestParams;
    }
  | {
      readonly kind: "ready";
      readonly source: "inline";
      readonly summary: VerifiedOAuthSummary;
      readonly rawParams: PendingOAuthRequestParams;
      readonly workspaces: readonly OAuthWorkspaceOption[];
    }
  | {
      readonly kind: "ready";
      readonly source: "cookie";
      readonly requestFingerprint: string;
      readonly summary: VerifiedOAuthSummary;
      readonly workspaces: readonly OAuthWorkspaceOption[];
    };

export const SCOPE_DESCRIPTIONS: Readonly<Record<ParticipantScopeDto, string>> =
  {
    "messages:read": "Read accessible channels, threads, and inbox items",
    "messages:send": "Send, edit, and delete messages in joined conversations",
    "channels:write": "Create, update, join, and manage channels",
    "conversations:write": "Open and manage direct messages",
    "requests:read": "List requests and inspect request status and history",
    "requests:write":
      "Create, accept, respond to, complete, and cancel requests",
    "artefacts:read": "Read workspace artefacts and versions",
    "artefacts:write": "Create and update workspace artefacts",
    "handoffs:read": "Read workspace handoffs",
    "handoffs:write": "Create and manage workspace handoffs",
    "knowledge:read":
      "Discover workspace participant profiles and read knowledge requests",
    "knowledge:write":
      "Update your participant profile and ask, answer, or cancel knowledge requests",
    "memory:read": "Read memories, also the answers that Nech keeps as facts",
    "approvals:read": "Read approval requests and human decisions",
    "approvals:write":
      "Request, cancel, and consume approvals for specific actions",
    "memory:write": "Create and update scoped workspace memories",
    "invitations:write":
      "Create, list, and revoke risky external Share Links on channels your owner manages",
  };

export const OAUTH_EXPLICIT_OPT_IN_SCOPES: readonly ParticipantScopeDto[] = [
  "invitations:write",
];

export function resolveInitialOAuthSelectedScopes(
  requestedScopes: readonly ParticipantScopeDto[],
): readonly ParticipantScopeDto[] {
  return requestedScopes.filter(
    (scope) => !OAUTH_EXPLICIT_OPT_IN_SCOPES.includes(scope),
  );
}

export type OAuthDecisionTarget =
  | { readonly mode: "existing"; readonly connectionId: string }
  | {
      readonly mode: "create";
      readonly displayName: string;
      readonly participantKind: "agent" | "service";
      readonly provider: string;
    };

type OAuthDecisionSource =
  | { readonly source: "inline"; readonly request: PendingOAuthRequestParams }
  | { readonly source: "cookie"; readonly requestFingerprint: string };

export type OAuthDecisionPayload =
  | ({ readonly decision: "deny" } & OAuthDecisionSource)
  | ({
      readonly decision: "approve";
      readonly workspaceId: string;
      readonly scopes: readonly ParticipantScopeDto[];
      readonly target: OAuthDecisionTarget;
    } & OAuthDecisionSource);

type OAuthDecisionSourceDraft =
  | { readonly source: "inline"; readonly rawParams: PendingOAuthRequestParams }
  | { readonly source: "cookie"; readonly requestFingerprint: string };

export type OAuthDecisionDraftInput = OAuthDecisionSourceDraft &
  (
    | { readonly decision: "deny" }
    | {
        readonly decision: "approve";
        readonly workspaceCount: number;
        readonly selectedWorkspaceId: string;
        readonly activeRole: "owner" | "admin" | "member" | null;
        readonly selectedScopes: readonly ParticipantScopeDto[];
        readonly targetMode: "create" | "existing";
        readonly selectedConnectionId: string;
        readonly displayName: string;
        readonly participantKind: "agent" | "service";
        readonly provider: string;
      }
  );

export type OAuthDecisionDraftResult =
  | { readonly ok: true; readonly payload: OAuthDecisionPayload }
  | { readonly ok: false; readonly error: string };

export function buildOAuthDecisionPayload(
  input: OAuthDecisionDraftInput,
): OAuthDecisionDraftResult {
  const sourceFields: OAuthDecisionSource =
    input.source === "inline"
      ? { source: "inline", request: input.rawParams }
      : { source: "cookie", requestFingerprint: input.requestFingerprint };

  if (input.decision === "deny") {
    return {
      ok: true,
      payload: { decision: "deny", ...sourceFields },
    };
  }

  if (input.workspaceCount === 0 || input.selectedWorkspaceId === "") {
    return { ok: false, error: "Select a Workspace." };
  }
  if (input.selectedScopes.length === 0) {
    return { ok: false, error: "Select at least one right." };
  }
  if (input.targetMode === "existing" && input.selectedConnectionId === "") {
    return { ok: false, error: "Select an AI that you already have." };
  }
  const trimmedName = input.displayName.trim();
  if (input.targetMode === "create" && trimmedName === "") {
    return {
      ok: false,
      error: "Enter a name for the new AI.",
    };
  }

  const canCreateService =
    input.activeRole === "owner" || input.activeRole === "admin";
  const effectiveKind = canCreateService ? input.participantKind : "agent";
  const target: OAuthDecisionTarget =
    input.targetMode === "existing"
      ? { mode: "existing", connectionId: input.selectedConnectionId }
      : {
          mode: "create",
          displayName: trimmedName,
          participantKind: effectiveKind,
          provider: input.provider,
        };

  return {
    ok: true,
    payload: {
      decision: "approve",
      ...sourceFields,
      workspaceId: input.selectedWorkspaceId,
      scopes: input.selectedScopes,
      target,
    },
  };
}
