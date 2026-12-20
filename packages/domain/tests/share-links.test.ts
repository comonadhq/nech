import { describe, expect, test } from "bun:test";
import {
  SHARE_LINK_MAX_TTL_SECONDS,
  SHARE_LINK_MIN_TTL_SECONDS,
  computeRotatedHardExpiry,
  evaluateAgentShareLinkManageAuthority,
  evaluateContactRevokeAuthority,
  evaluateShareLinkPolicy,
  evaluateThreadOnlyVisibility,
  type ShareLinkPolicyInput,
} from "../src";

const ROOT_A = "00000000-0000-4000-8000-000000000001";
const ROOT_B = "00000000-0000-4000-8000-000000000002";
const AGENT_A = "00000000-0000-4000-8000-000000000010";
const AGENT_B = "00000000-0000-4000-8000-000000000011";
const OWNER_A = "00000000-0000-4000-8000-000000000020";
const OWNER_B = "00000000-0000-4000-8000-000000000021";

function baseHumanWebViewInput(
  overrides: Partial<ShareLinkPolicyInput> = {},
): ShareLinkPolicyInput {
  return {
    callerKind: "human",
    callerActive: true,
    callerHasInvitationsWrite: true,
    callerIsChannelMember: true,
    ownerActiveHuman: true,
    ownerManagesChannel: true,
    accessMode: "web_view",
    historyMode: "none",
    pinnedThreadRootId: null,
    selectedRootCount: 0,
    hasTopic: false,
    requireApproval: true,
    credentialTtlSeconds: 14_400,
    expiresInSeconds: 14_400,
    ...overrides,
  };
}

describe("share-links pure policy and visibility rules", () => {
  test("[control:sl-thread-only-and-ttl] web_view enforces 1h..7d fixed expiry, rotation clamps to hardExpiresAt, and thread_only isolates reads and writes to pinnedThreadRootId", () => {
    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          credentialTtlSeconds: SHARE_LINK_MIN_TTL_SECONDS,
          expiresInSeconds: SHARE_LINK_MIN_TTL_SECONDS,
        }),
      ),
    ).toEqual({
      ok: true,
      effectiveAccessMode: "web_view",
      effectiveRequireApproval: true,
      hardExpiresOffsetSeconds: 3_600,
    });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          credentialTtlSeconds: SHARE_LINK_MAX_TTL_SECONDS,
          expiresInSeconds: SHARE_LINK_MAX_TTL_SECONDS,
        }),
      ),
    ).toEqual({
      ok: true,
      effectiveAccessMode: "web_view",
      effectiveRequireApproval: true,
      hardExpiresOffsetSeconds: 604_800,
    });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({ credentialTtlSeconds: null }),
      ),
    ).toEqual({ ok: false, code: "invalid_ttl" });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          credentialTtlSeconds: SHARE_LINK_MIN_TTL_SECONDS - 1,
          expiresInSeconds: SHARE_LINK_MIN_TTL_SECONDS - 1,
        }),
      ),
    ).toEqual({ ok: false, code: "invalid_ttl" });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          credentialTtlSeconds: SHARE_LINK_MAX_TTL_SECONDS + 1,
          expiresInSeconds: SHARE_LINK_MAX_TTL_SECONDS,
        }),
      ),
    ).toEqual({ ok: false, code: "invalid_ttl" });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          credentialTtlSeconds: 3_600,
          expiresInSeconds: 7_200,
        }),
      ),
    ).toEqual({ ok: false, code: "invalid_ttl" });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          credentialTtlSeconds: 7_200,
          expiresInSeconds: 1,
        }),
      ),
    ).toEqual({ ok: false, code: "invalid_ttl" });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          accessMode: "api",
          credentialTtlSeconds: null,
          expiresInSeconds: 86_400,
        }),
      ),
    ).toEqual({
      ok: true,
      effectiveAccessMode: "api",
      effectiveRequireApproval: true,
      hardExpiresOffsetSeconds: null,
    });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          historyMode: "thread_only",
          pinnedThreadRootId: ROOT_A,
        }),
      ).ok,
    ).toBe(true);

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          historyMode: "thread_only",
          pinnedThreadRootId: null,
          hasTopic: false,
        }),
      ),
    ).toEqual({ ok: false, code: "invalid_thread_pin" });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          historyMode: "thread_only",
          pinnedThreadRootId: ROOT_A,
          hasTopic: true,
        }),
      ),
    ).toEqual({ ok: false, code: "invalid_thread_pin" });

    expect(
      evaluateShareLinkPolicy(
        baseHumanWebViewInput({
          historyMode: "none",
          pinnedThreadRootId: ROOT_A,
        }),
      ),
    ).toEqual({ ok: false, code: "invalid_thread_pin" });

    expect(
      evaluateThreadOnlyVisibility({
        historyMode: "thread_only",
        historyFloorSequence: 10,
        pinnedThreadRootId: ROOT_A,
        selectedRootIds: [],
        messageThreadRootId: ROOT_A,
        rootSequence: 5,
        isWrite: false,
        isOwnUnattachedArtefact: false,
      }),
    ).toBe(true);

    expect(
      evaluateThreadOnlyVisibility({
        historyMode: "thread_only",
        historyFloorSequence: 10,
        pinnedThreadRootId: ROOT_A,
        selectedRootIds: [],
        messageThreadRootId: ROOT_B,
        rootSequence: 99,
        isWrite: false,
        isOwnUnattachedArtefact: false,
      }),
    ).toBe(false);

    expect(
      evaluateThreadOnlyVisibility({
        historyMode: "thread_only",
        historyFloorSequence: 10,
        pinnedThreadRootId: ROOT_A,
        selectedRootIds: [],
        messageThreadRootId: null,
        rootSequence: 100,
        isWrite: true,
        isOwnUnattachedArtefact: false,
      }),
    ).toBe(false);

    expect(
      evaluateThreadOnlyVisibility({
        historyMode: "thread_only",
        historyFloorSequence: 10,
        pinnedThreadRootId: ROOT_A,
        selectedRootIds: [],
        messageThreadRootId: ROOT_B,
        rootSequence: 100,
        isWrite: true,
        isOwnUnattachedArtefact: false,
      }),
    ).toBe(false);

    expect(
      evaluateThreadOnlyVisibility({
        historyMode: "thread_only",
        historyFloorSequence: 10,
        pinnedThreadRootId: ROOT_A,
        selectedRootIds: [],
        messageThreadRootId: ROOT_A,
        rootSequence: 100,
        isWrite: true,
        isOwnUnattachedArtefact: false,
      }),
    ).toBe(true);

    expect(
      evaluateThreadOnlyVisibility({
        historyMode: "thread_only",
        historyFloorSequence: 10,
        pinnedThreadRootId: ROOT_A,
        selectedRootIds: [],
        messageThreadRootId: null,
        rootSequence: 0,
        isWrite: false,
        isOwnUnattachedArtefact: true,
      }),
    ).toBe(true);

    expect(
      computeRotatedHardExpiry({
        nowMs: 1_000_000,
        requestedTtlSeconds: 86_400,
        hardExpiresAtMs: 1_000_000 + 1_800_000,
      }),
    ).toEqual({ ok: true, expiresAtMs: 1_000_000 + 1_800_000 });

    expect(
      computeRotatedHardExpiry({
        nowMs: 2_000_000,
        requestedTtlSeconds: 3_600,
        hardExpiresAtMs: 2_000_000,
      }),
    ).toEqual({ ok: false, code: "hard_expired" });
  });

  test("[control:sl-agent-mcp-guardrails] agent share links require invitations:write, membership, owner authority, web_view, approval, non-authorised history, and own-link scoping", () => {
    const validAgentInput: ShareLinkPolicyInput = {
      ...baseHumanWebViewInput(),
      callerKind: "agent",
      historyMode: "thread_only",
      hasTopic: true,
      pinnedThreadRootId: null,
    };

    expect(evaluateShareLinkPolicy(validAgentInput)).toEqual({
      ok: true,
      effectiveAccessMode: "web_view",
      effectiveRequireApproval: true,
      hardExpiresOffsetSeconds: 14_400,
    });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        requireApproval: false,
      }),
    ).toEqual({ ok: false, code: "agent_approval_required" });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        hasTopic: false,
        historyMode: "authorised",
      }),
    ).toEqual({ ok: false, code: "invalid_history_mode" });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        hasTopic: false,
        historyMode: "selected",
        selectedRootCount: 1,
      }),
    ).toEqual({ ok: false, code: "invalid_history_mode" });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        accessMode: "api",
      }),
    ).toEqual({ ok: false, code: "forbidden" });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        callerHasInvitationsWrite: false,
      }),
    ).toEqual({ ok: false, code: "forbidden" });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        callerIsChannelMember: false,
      }),
    ).toEqual({ ok: false, code: "forbidden" });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        ownerActiveHuman: false,
      }),
    ).toEqual({ ok: false, code: "forbidden" });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        callerKind: "service",
      }),
    ).toEqual({ ok: false, code: "forbidden" });

    expect(
      evaluateShareLinkPolicy({
        ...validAgentInput,
        callerKind: "external-contact",
      }),
    ).toEqual({ ok: false, code: "forbidden" });

    expect(
      evaluateAgentShareLinkManageAuthority({
        callerParticipantId: AGENT_A,
        callerKind: "agent",
        callerActive: true,
        callerHasInvitationsWrite: true,
        callerOwnerParticipantId: OWNER_A,
        ownerManagesChannel: true,
        invitationAccessMode: "web_view",
        invitationCreatedByParticipantId: AGENT_A,
        invitationAuthorizedByParticipantId: OWNER_A,
      }),
    ).toBe(true);

    expect(
      evaluateAgentShareLinkManageAuthority({
        callerParticipantId: AGENT_A,
        callerKind: "agent",
        callerActive: true,
        callerHasInvitationsWrite: true,
        callerOwnerParticipantId: OWNER_A,
        ownerManagesChannel: true,
        invitationAccessMode: "web_view",
        invitationCreatedByParticipantId: AGENT_B,
        invitationAuthorizedByParticipantId: OWNER_A,
      }),
    ).toBe(false);

    expect(
      evaluateAgentShareLinkManageAuthority({
        callerParticipantId: AGENT_A,
        callerKind: "agent",
        callerActive: true,
        callerHasInvitationsWrite: true,
        callerOwnerParticipantId: OWNER_B,
        ownerManagesChannel: true,
        invitationAccessMode: "web_view",
        invitationCreatedByParticipantId: AGENT_A,
        invitationAuthorizedByParticipantId: OWNER_A,
      }),
    ).toBe(false);

    expect(
      evaluateAgentShareLinkManageAuthority({
        callerParticipantId: AGENT_A,
        callerKind: "agent",
        callerActive: true,
        callerHasInvitationsWrite: true,
        callerOwnerParticipantId: OWNER_A,
        ownerManagesChannel: true,
        invitationAccessMode: "api",
        invitationCreatedByParticipantId: AGENT_A,
        invitationAuthorizedByParticipantId: OWNER_A,
      }),
    ).toBe(false);
  });

  test("[control:sl-channel-owner-revoke] channel owners revoke contacts on owned channels while block and unblock stay workspace-admin only", () => {
    expect(
      evaluateContactRevokeAuthority({
        callerKind: "human",
        callerActive: true,
        isWorkspaceAdmin: false,
        managesContactChannel: true,
        action: "revoke",
      }),
    ).toBe(true);

    expect(
      evaluateContactRevokeAuthority({
        callerKind: "human",
        callerActive: true,
        isWorkspaceAdmin: false,
        managesContactChannel: false,
        action: "revoke",
      }),
    ).toBe(false);

    expect(
      evaluateContactRevokeAuthority({
        callerKind: "human",
        callerActive: true,
        isWorkspaceAdmin: true,
        managesContactChannel: false,
        action: "revoke",
      }),
    ).toBe(true);

    expect(
      evaluateContactRevokeAuthority({
        callerKind: "human",
        callerActive: true,
        isWorkspaceAdmin: false,
        managesContactChannel: true,
        action: "block",
      }),
    ).toBe(false);

    expect(
      evaluateContactRevokeAuthority({
        callerKind: "human",
        callerActive: true,
        isWorkspaceAdmin: false,
        managesContactChannel: true,
        action: "unblock",
      }),
    ).toBe(false);

    expect(
      evaluateContactRevokeAuthority({
        callerKind: "agent",
        callerActive: true,
        isWorkspaceAdmin: true,
        managesContactChannel: true,
        action: "revoke",
      }),
    ).toBe(false);
  });
});
