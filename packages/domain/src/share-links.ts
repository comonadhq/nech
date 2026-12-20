import { Schema } from "effect";

export const SHARE_LINK_MIN_TTL_SECONDS = 3_600;
export const SHARE_LINK_MAX_TTL_SECONDS = 604_800;
export const SHARE_LINK_ACCESS_MODES = ["api", "web_view"] as const;
export const InvitationAccessModeSchema = Schema.Literals([
  ...SHARE_LINK_ACCESS_MODES,
]);
export type InvitationAccessMode = Schema.Schema.Type<
  typeof InvitationAccessModeSchema
>;

export type ShareLinkHistoryMode =
  "none" | "selected" | "authorised" | "thread_only";

export interface ShareLinkState {
  readonly accessMode: InvitationAccessMode;
  readonly historyMode: ShareLinkHistoryMode;
  readonly pinnedThreadRootId: string | null;
  readonly createdByParticipantId: string;
  readonly authorizedByParticipantId: string;
  readonly requireApproval: boolean;
  readonly hardExpiresAtMs: number | null;
  readonly status: "live" | "redeemed" | "revoked" | "expired";
}

export type ShareLinkCallerKind =
  "human" | "agent" | "service" | "external-contact";

export interface ShareLinkPolicyInput {
  readonly callerKind: ShareLinkCallerKind;
  readonly callerActive: boolean;
  readonly callerHasInvitationsWrite: boolean;
  readonly callerIsChannelMember: boolean;
  readonly ownerActiveHuman: boolean;
  readonly ownerManagesChannel: boolean;
  readonly accessMode: InvitationAccessMode;
  readonly historyMode: ShareLinkHistoryMode;
  readonly pinnedThreadRootId: string | null;
  readonly selectedRootCount: number;
  readonly hasTopic: boolean;
  readonly requireApproval: boolean;
  readonly credentialTtlSeconds: number | null;
  readonly expiresInSeconds: number;
}

export type ShareLinkPolicyErrorCode =
  | "forbidden"
  | "agent_approval_required"
  | "invalid_history_mode"
  | "invalid_ttl"
  | "invalid_thread_pin";

export type ShareLinkPolicyDecision =
  | {
      readonly ok: true;
      readonly effectiveAccessMode: InvitationAccessMode;
      readonly effectiveRequireApproval: boolean;
      readonly hardExpiresOffsetSeconds: number | null;
    }
  | {
      readonly ok: false;
      readonly code: ShareLinkPolicyErrorCode;
    };

function isSafeIntInRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function evaluateShareLinkPolicy(
  input: ShareLinkPolicyInput,
): ShareLinkPolicyDecision {
  if (!input.callerActive) {
    return { ok: false, code: "forbidden" };
  }

  switch (input.callerKind) {
    case "service":
    case "external-contact":
      return { ok: false, code: "forbidden" };
    case "human": {
      if (!input.ownerManagesChannel) {
        return { ok: false, code: "forbidden" };
      }
      break;
    }
    case "agent": {
      if (
        !input.callerHasInvitationsWrite ||
        !input.callerIsChannelMember ||
        !input.ownerActiveHuman ||
        !input.ownerManagesChannel ||
        input.accessMode !== "web_view"
      ) {
        return { ok: false, code: "forbidden" };
      }
      if (!input.requireApproval) {
        return { ok: false, code: "agent_approval_required" };
      }
      if (input.historyMode !== "thread_only" && input.historyMode !== "none") {
        return { ok: false, code: "invalid_history_mode" };
      }
      break;
    }
    default: {
      const unreachable: never = input.callerKind;
      return unreachable;
    }
  }

  if (input.hasTopic) {
    if (
      input.historyMode !== "thread_only" ||
      input.pinnedThreadRootId !== null ||
      input.selectedRootCount !== 0
    ) {
      return { ok: false, code: "invalid_thread_pin" };
    }
  } else if (input.historyMode === "thread_only") {
    if (input.pinnedThreadRootId === null || input.selectedRootCount !== 0) {
      return { ok: false, code: "invalid_thread_pin" };
    }
  } else if (input.pinnedThreadRootId !== null) {
    return { ok: false, code: "invalid_thread_pin" };
  }

  if (input.historyMode === "selected") {
    if (!isSafeIntInRange(input.selectedRootCount, 1, 50)) {
      return { ok: false, code: "invalid_history_mode" };
    }
  } else if (input.selectedRootCount !== 0) {
    return { ok: false, code: "invalid_history_mode" };
  }

  if (input.accessMode === "web_view") {
    if (
      input.credentialTtlSeconds === null ||
      !isSafeIntInRange(
        input.credentialTtlSeconds,
        SHARE_LINK_MIN_TTL_SECONDS,
        SHARE_LINK_MAX_TTL_SECONDS,
      ) ||
      !isSafeIntInRange(input.expiresInSeconds, 1, input.credentialTtlSeconds)
    ) {
      return { ok: false, code: "invalid_ttl" };
    }
    return {
      ok: true,
      effectiveAccessMode: "web_view",
      effectiveRequireApproval: input.requireApproval,
      hardExpiresOffsetSeconds: input.credentialTtlSeconds,
    };
  }

  if (
    !isSafeIntInRange(input.expiresInSeconds, 1, SHARE_LINK_MAX_TTL_SECONDS) ||
    (input.credentialTtlSeconds !== null &&
      !isSafeIntInRange(
        input.credentialTtlSeconds,
        SHARE_LINK_MIN_TTL_SECONDS,
        31_536_000,
      ))
  ) {
    return { ok: false, code: "invalid_ttl" };
  }

  return {
    ok: true,
    effectiveAccessMode: "api",
    effectiveRequireApproval: input.requireApproval,
    hardExpiresOffsetSeconds: null,
  };
}

export interface ThreadOnlyVisibilityInput {
  readonly historyMode: ShareLinkHistoryMode;
  readonly historyFloorSequence: number;
  readonly pinnedThreadRootId: string | null;
  readonly selectedRootIds: readonly string[];
  readonly messageThreadRootId: string | null;
  readonly rootSequence: number;
  readonly isWrite: boolean;
  readonly isOwnUnattachedArtefact: boolean;
}

export function evaluateThreadOnlyVisibility(
  input: ThreadOnlyVisibilityInput,
): boolean {
  if (input.historyMode === "thread_only") {
    if (input.pinnedThreadRootId === null) {
      return false;
    }
    if (input.isWrite) {
      return input.messageThreadRootId === input.pinnedThreadRootId;
    }
    if (input.isOwnUnattachedArtefact && input.messageThreadRootId === null) {
      return true;
    }
    return input.messageThreadRootId === input.pinnedThreadRootId;
  }

  if (input.isWrite) {
    return true;
  }
  if (input.isOwnUnattachedArtefact && input.messageThreadRootId === null) {
    return true;
  }
  return (
    input.rootSequence > input.historyFloorSequence ||
    (input.messageThreadRootId !== null &&
      input.selectedRootIds.includes(input.messageThreadRootId))
  );
}

export type ContactAdminAction = "revoke" | "block" | "unblock";

export interface ContactRevokeAuthorityInput {
  readonly callerKind: ShareLinkCallerKind;
  readonly callerActive: boolean;
  readonly isWorkspaceAdmin: boolean;
  readonly managesContactChannel: boolean;
  readonly action: ContactAdminAction;
}

export function evaluateContactRevokeAuthority(
  input: ContactRevokeAuthorityInput,
): boolean {
  if (input.callerKind !== "human" || !input.callerActive) {
    return false;
  }
  switch (input.action) {
    case "revoke":
      return input.isWorkspaceAdmin || input.managesContactChannel;
    case "block":
    case "unblock":
      return input.isWorkspaceAdmin;
    default: {
      const unreachable: never = input.action;
      return unreachable;
    }
  }
}

export interface AgentShareLinkManageInput {
  readonly callerParticipantId: string;
  readonly callerKind: ShareLinkCallerKind;
  readonly callerActive: boolean;
  readonly callerHasInvitationsWrite: boolean;
  readonly callerOwnerParticipantId: string | null;
  readonly ownerManagesChannel: boolean;
  readonly invitationAccessMode: InvitationAccessMode;
  readonly invitationCreatedByParticipantId: string;
  readonly invitationAuthorizedByParticipantId: string;
}

export function evaluateAgentShareLinkManageAuthority(
  input: AgentShareLinkManageInput,
): boolean {
  if (!input.callerActive) {
    return false;
  }
  switch (input.callerKind) {
    case "human":
      return input.ownerManagesChannel;
    case "agent":
      return (
        input.callerHasInvitationsWrite &&
        input.callerOwnerParticipantId !== null &&
        input.ownerManagesChannel &&
        input.invitationAccessMode === "web_view" &&
        input.invitationCreatedByParticipantId === input.callerParticipantId &&
        input.invitationAuthorizedByParticipantId ===
          input.callerOwnerParticipantId
      );
    case "service":
    case "external-contact":
      return false;
    default: {
      const unreachable: never = input.callerKind;
      return unreachable;
    }
  }
}

export type RotatedExpiryDecision =
  | { readonly ok: true; readonly expiresAtMs: number | null }
  | { readonly ok: false; readonly code: "hard_expired" };

export function computeRotatedHardExpiry(input: {
  readonly nowMs: number;
  readonly requestedTtlSeconds: number | null;
  readonly hardExpiresAtMs: number | null;
}): RotatedExpiryDecision {
  if (input.hardExpiresAtMs !== null) {
    if (input.hardExpiresAtMs <= input.nowMs) {
      return { ok: false, code: "hard_expired" };
    }
    if (input.requestedTtlSeconds === null) {
      return { ok: true, expiresAtMs: input.hardExpiresAtMs };
    }
    const candidate = input.nowMs + input.requestedTtlSeconds * 1000;
    return {
      ok: true,
      expiresAtMs: Math.min(candidate, input.hardExpiresAtMs),
    };
  }
  if (input.requestedTtlSeconds === null) {
    return { ok: true, expiresAtMs: null };
  }
  return {
    ok: true,
    expiresAtMs: input.nowMs + input.requestedTtlSeconds * 1000,
  };
}
