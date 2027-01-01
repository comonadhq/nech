import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import {
  CURSOR_OAUTH_REDIRECT_URI,
  MAX_AGENT_ENROLLMENT_CHANNELS,
  NECH_MCP_PROMPTS,
  evaluateMemberTransportAccess,
  matchesRegisteredRedirectUri,
  parseCreateConnectionCommand,
  planAgentChannelEnrollment,
  resolveMcpPrompt,
  selectSenderPrimaryProvider,
  validateOAuthRedirectUri,
  type AgentChannelEnrollmentInput,
  type MemberOnboardingState,
  type MemberTransportAccessInput,
} from "../src";

const WS_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const MEMBER_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_MEMBER_ID = "44444444-4444-4444-8444-444444444444";
const GENERAL_ID = "55555555-5555-4555-8555-555555555555";
const PUBLIC_ID = "66666666-6666-4666-8666-666666666666";
const PRIVATE_OWNED_ID = "77777777-7777-4777-8777-777777777777";
const PRIVATE_FOREIGN_ID = "88888888-8888-4888-8888-888888888888";
const ARCHIVED_ID = "99999999-9999-4999-8999-999999999999";

function makeCaller(
  overrides: Partial<MemberOnboardingState> = {},
): MemberOnboardingState {
  return {
    workspaceId: WS_ID,
    callerParticipantId: MEMBER_ID,
    callerRole: "member",
    callerKind: "human",
    callerAuthMode: "jwt",
    callerActive: true,
    ...overrides,
  };
}

describe("B02 pure member multi-transport onboarding, enrollment, OAuth, and MCP Prompts", () => {
  test("[control:b02-member-multi-transport] allows active JWT members across all 4 transports on owned agents and blocks pre-DNS probes, foreign cursors, unowned PAT revokes, and transferred ownership", () => {
    const transports = ["mcp", "rest", "webhook", "a2a"] as const;
    const memberOps: readonly MemberTransportAccessInput["operation"][] = [
      "create_connection",
      "update_connection",
      "revoke_connection",
      "issue_credential",
      "rotate_credential",
      "revoke_credential",
      "manage_signing_secret",
      "list_deliveries",
      "redrive_deliveries",
      "list_held_wakes",
      "release_held_wake",
    ];

    for (const transport of transports) {
      for (const operation of memberOps) {
        const decision = evaluateMemberTransportAccess({
          state: makeCaller(),
          operation,
          transport,
          targetParticipantKind: "agent",
          targetOwnerParticipantId: MEMBER_ID,
          targetActive: true,
          contactId: null,
        });
        expect(decision).toEqual({
          _tag: "Allowed",
          allowDnsLookup: true,
          requiresForShareReCheck: true,
        });
      }
    }

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller({ callerAuthMode: "credential" }),
        operation: "create_connection",
        transport: "rest",
        targetParticipantKind: "agent",
        targetOwnerParticipantId: MEMBER_ID,
        targetActive: true,
        contactId: null,
      }),
    ).toEqual({
      _tag: "Denied",
      reason: "not_jwt",
      allowDnsLookup: false,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller(),
        operation: "update_connection",
        transport: "webhook",
        targetParticipantKind: "agent",
        targetOwnerParticipantId: OTHER_MEMBER_ID,
        targetActive: true,
        contactId: null,
      }),
    ).toEqual({
      _tag: "Denied",
      reason: "not_owner",
      allowDnsLookup: false,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller(),
        operation: "create_connection",
        transport: "rest",
        targetParticipantKind: "service",
        targetOwnerParticipantId: MEMBER_ID,
        targetActive: true,
        contactId: null,
      }),
    ).toEqual({
      _tag: "Denied",
      reason: "service_forbidden",
      allowDnsLookup: false,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller(),
        operation: "update_connection",
        transport: "webhook",
        targetParticipantKind: "agent",
        targetOwnerParticipantId: MEMBER_ID,
        targetActive: true,
        contactId: randomUUID(),
      }),
    ).toEqual({
      _tag: "Denied",
      reason: "external_contact_forbidden",
      allowDnsLookup: false,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller(),
        operation: "reseal_secret",
        transport: "webhook",
        targetParticipantKind: "agent",
        targetOwnerParticipantId: MEMBER_ID,
        targetActive: true,
        contactId: null,
      }),
    ).toEqual({
      _tag: "Denied",
      reason: "admin_only_operation",
      allowDnsLookup: false,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller(),
        operation: "revoke_oauth_family",
        transport: "rest",
        targetParticipantKind: "agent",
        targetOwnerParticipantId: OTHER_MEMBER_ID,
        targetActive: true,
        contactId: null,
        tokenPrefix: "nech_pat_",
      }),
    ).toEqual({
      _tag: "Denied",
      reason: "not_owner",
      allowDnsLookup: false,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller(),
        operation: "revoke_oauth_family",
        transport: "rest",
        targetParticipantKind: "agent",
        targetOwnerParticipantId: MEMBER_ID,
        targetActive: true,
        contactId: null,
        tokenPrefix: "nech_pat_",
      }),
    ).toEqual({
      _tag: "NotOAuth",
      allowDnsLookup: false,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller(),
        operation: "revoke_oauth_family",
        transport: "mcp",
        targetParticipantKind: "agent",
        targetOwnerParticipantId: MEMBER_ID,
        targetActive: true,
        contactId: null,
        tokenPrefix: "nech_mcp_",
      }),
    ).toEqual({
      _tag: "Allowed",
      allowDnsLookup: true,
      requiresForShareReCheck: true,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller(),
        operation: "list_deliveries",
        transport: "webhook",
        targetParticipantKind: "agent",
        targetOwnerParticipantId: MEMBER_ID,
        targetActive: true,
        contactId: null,
        cursorOwned: false,
      }),
    ).toEqual({
      _tag: "NotFound",
      reason: "foreign_cursor",
      allowDnsLookup: false,
    });

    expect(
      evaluateMemberTransportAccess({
        state: makeCaller({
          callerRole: "owner",
          callerParticipantId: OWNER_ID,
        }),
        operation: "reseal_secret",
        transport: "webhook",
        targetParticipantKind: "service",
        targetOwnerParticipantId: null,
        targetActive: true,
        contactId: null,
      }),
    ).toEqual({
      _tag: "Allowed",
      allowDnsLookup: true,
      requiresForShareReCheck: true,
    });
  });

  test("an owner or admin gives no access to the agent of a different person, and still revokes it and manages a service", () => {
    const allowed = (
      operation: MemberTransportAccessInput["operation"],
      target: Pick<
        MemberTransportAccessInput,
        "targetParticipantKind" | "targetOwnerParticipantId"
      >,
    ) =>
      (["owner", "admin"] as const).map(
        (callerRole) =>
          evaluateMemberTransportAccess({
            state: makeCaller({ callerRole, callerParticipantId: OWNER_ID }),
            operation,
            transport: "webhook",
            targetActive: true,
            contactId: null,
            ...target,
          })._tag,
      );
    const foreignAgent = {
      targetParticipantKind: "agent",
      targetOwnerParticipantId: MEMBER_ID,
    } as const;
    for (const operation of [
      "create_connection",
      "update_connection",
      "issue_credential",
      "rotate_credential",
      "manage_signing_secret",
      "redrive_deliveries",
    ] as const) {
      expect(allowed(operation, foreignAgent)).toEqual(["Denied", "Denied"]);
      expect(
        allowed(operation, { ...foreignAgent, targetOwnerParticipantId: null }),
      ).toEqual(["Denied", "Denied"]);
      expect(
        allowed(operation, {
          ...foreignAgent,
          targetOwnerParticipantId: OWNER_ID,
        }),
      ).toEqual(["Allowed", "Allowed"]);
      expect(
        allowed(operation, {
          ...foreignAgent,
          targetParticipantKind: "service",
        }),
      ).toEqual(["Allowed", "Allowed"]);
    }
    for (const operation of [
      "revoke_connection",
      "revoke_credential",
      "revoke_signing_secret",
      "list_deliveries",
    ] as const) {
      expect(allowed(operation, foreignAgent)).toEqual(["Allowed", "Allowed"]);
    }
  });

  test("[control:b02-channel-enrollment] plans eligible channels, keeps active memberships no-op, blocks archived, unowned private, admin_removed re-entry, and over-cap inputs", async () => {
    const baseChannels: AgentChannelEnrollmentInput["channels"] = [
      {
        conversationId: GENERAL_ID,
        slug: "general",
        kind: "public_channel",
        archived: false,
        callerMemberRole: "member",
        targetMembershipStatus: "none",
      },
      {
        conversationId: PUBLIC_ID,
        slug: "engineering",
        kind: "public_channel",
        archived: false,
        callerMemberRole: "member",
        targetMembershipStatus: "active",
      },
      {
        conversationId: PRIVATE_OWNED_ID,
        slug: "secret-ops",
        kind: "private_channel",
        archived: false,
        callerMemberRole: "owner",
        targetMembershipStatus: "none",
      },
      {
        conversationId: PRIVATE_FOREIGN_ID,
        slug: "exec-only",
        kind: "private_channel",
        archived: false,
        callerMemberRole: "member",
        targetMembershipStatus: "none",
      },
      {
        conversationId: ARCHIVED_ID,
        slug: "old-room",
        kind: "public_channel",
        archived: true,
        callerMemberRole: "owner",
        targetMembershipStatus: "none",
      },
    ];

    const plan = planAgentChannelEnrollment({
      state: makeCaller(),
      mode: "create",
      targetParticipantKind: "agent",
      requestedChannelIds: [PRIVATE_OWNED_ID, PUBLIC_ID, PRIVATE_OWNED_ID],
      channels: baseChannels,
    });
    expect(plan).toEqual({
      _tag: "Planned",
      lockConversationIds: [GENERAL_ID, PUBLIC_ID, PRIVATE_OWNED_ID].sort(),
      toEnrollChannelIds: [GENERAL_ID, PRIVATE_OWNED_ID].sort(),
      alreadyActiveChannelIds: [PUBLIC_ID],
    });

    const existingDefault = planAgentChannelEnrollment({
      state: makeCaller(),
      mode: "existing",
      targetParticipantKind: "agent",
      requestedChannelIds: [],
      channels: baseChannels,
    });
    expect(existingDefault).toEqual({
      _tag: "Planned",
      lockConversationIds: [],
      toEnrollChannelIds: [],
      alreadyActiveChannelIds: [],
    });

    expect(
      planAgentChannelEnrollment({
        state: makeCaller(),
        mode: "create",
        targetParticipantKind: "agent",
        joinGeneral: false,
        requestedChannelIds: [PRIVATE_FOREIGN_ID],
        channels: baseChannels,
      }),
    ).toEqual({
      _tag: "Rejected",
      reason: "caller_not_channel_owner",
      channelId: PRIVATE_FOREIGN_ID,
    });

    expect(
      planAgentChannelEnrollment({
        state: makeCaller(),
        mode: "create",
        targetParticipantKind: "agent",
        joinGeneral: false,
        requestedChannelIds: [ARCHIVED_ID],
        channels: baseChannels,
      }),
    ).toEqual({
      _tag: "Rejected",
      reason: "channel_archived",
      channelId: ARCHIVED_ID,
    });

    const bannedChannels = baseChannels.map((ch) =>
      ch.conversationId === GENERAL_ID
        ? { ...ch, targetMembershipStatus: "admin_removed" as const }
        : ch,
    );
    expect(
      planAgentChannelEnrollment({
        state: makeCaller(),
        mode: "create",
        targetParticipantKind: "agent",
        joinGeneral: true,
        requestedChannelIds: [],
        channels: bannedChannels,
      }),
    ).toEqual({
      _tag: "Rejected",
      reason: "admin_removed",
      channelId: GENERAL_ID,
    });

    expect(
      planAgentChannelEnrollment({
        state: makeCaller({
          callerRole: "admin",
          callerParticipantId: OWNER_ID,
        }),
        mode: "create",
        targetParticipantKind: "agent",
        joinGeneral: true,
        requestedChannelIds: [],
        channels: bannedChannels,
      }),
    ).toEqual({
      _tag: "Planned",
      lockConversationIds: [GENERAL_ID],
      toEnrollChannelIds: [GENERAL_ID],
      alreadyActiveChannelIds: [],
    });

    for (const adminRole of ["owner", "admin"] as const) {
      expect(
        planAgentChannelEnrollment({
          state: makeCaller({
            callerRole: adminRole,
            callerParticipantId: OWNER_ID,
          }),
          mode: "create",
          targetParticipantKind: "agent",
          joinGeneral: false,
          requestedChannelIds: [PRIVATE_FOREIGN_ID],
          channels: baseChannels,
        }),
      ).toEqual({
        _tag: "Rejected",
        reason: "caller_not_channel_owner",
        channelId: PRIVATE_FOREIGN_ID,
      });
    }

    const hiddenArchivedPrivId = randomUUID();
    const hiddenForeignDmId = randomUUID();
    expect(
      planAgentChannelEnrollment({
        state: makeCaller({
          callerRole: "owner",
          callerParticipantId: OWNER_ID,
        }),
        mode: "create",
        targetParticipantKind: "agent",
        joinGeneral: false,
        requestedChannelIds: [hiddenArchivedPrivId],
        channels: [
          ...baseChannels,
          {
            conversationId: hiddenArchivedPrivId,
            slug: "hidden-archived-priv",
            kind: "private_channel",
            archived: true,
            callerMemberRole: null,
            targetMembershipStatus: "none",
          },
        ],
      }),
    ).toEqual({
      _tag: "Rejected",
      reason: "channel_not_found",
      channelId: hiddenArchivedPrivId,
    });
    expect(
      planAgentChannelEnrollment({
        state: makeCaller(),
        mode: "create",
        targetParticipantKind: "agent",
        joinGeneral: false,
        requestedChannelIds: [hiddenForeignDmId],
        channels: [
          ...baseChannels,
          {
            conversationId: hiddenForeignDmId,
            slug: null,
            kind: "dm",
            archived: false,
            callerMemberRole: null,
            targetMembershipStatus: "none",
          },
        ],
      }),
    ).toEqual({
      _tag: "Rejected",
      reason: "channel_not_found",
      channelId: hiddenForeignDmId,
    });

    const overCapIds = Array.from(
      { length: MAX_AGENT_ENROLLMENT_CHANNELS + 1 },
      () => randomUUID(),
    );
    expect(
      planAgentChannelEnrollment({
        state: makeCaller(),
        mode: "create",
        targetParticipantKind: "agent",
        joinGeneral: false,
        requestedChannelIds: overCapIds,
        channels: baseChannels,
      }),
    ).toEqual({
      _tag: "Rejected",
      reason: "channel_limit_exceeded",
    });

    const createCmd = await Effect.runPromise(
      parseCreateConnectionCommand({
        displayName: "Codex Helper",
        participantKind: "agent",
        transport: "mcp",
        provider: "codex",
      }),
    );
    expect(createCmd.joinGeneral).toBe(true);
    expect(createCmd.channelIds).toEqual([]);

    const existingCmd = await Effect.runPromise(
      parseCreateConnectionCommand({
        participantId: randomUUID(),
        transport: "rest",
        provider: "custom",
      }),
    );
    expect(existingCmd.joinGeneral).toBe(false);
    expect(existingCmd.channelIds).toEqual([]);
  });

  test("[control:b02-oauth-prompts] validates exact raw Cursor callbacks, same-host loopback ports, internal-only MCP Prompts, and deterministic senderPrimaryProvider", () => {
    const validCursor = validateOAuthRedirectUri(CURSOR_OAUTH_REDIRECT_URI);
    expect(validCursor.ok).toBe(true);
    if (validCursor.ok) {
      expect(validCursor.value.kind).toBe("native_allowlisted");
    }

    expect(
      matchesRegisteredRedirectUri({
        registeredUris: ["http://localhost:8787/oauth/callback"],
        candidateUri: "http://localhost:49152/oauth/callback",
        mode: "authorize",
      }),
    ).toBe(true);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: ["http://localhost:8787/oauth/callback"],
        candidateUri: "http://127.0.0.1:49152/oauth/callback",
        mode: "authorize",
      }),
    ).toBe(false);
    expect(
      matchesRegisteredRedirectUri({
        registeredUris: ["http://localhost:8787/oauth/callback"],
        candidateUri: "http://localhost:49152/oauth/callback",
        mode: "token",
      }),
    ).toBe(false);

    expect(NECH_MCP_PROMPTS.map((item) => item.name)).toEqual([
      "general_status_update",
      "ask_channel_details",
      "share_workspace_memory",
      "project_start",
      "project_sync",
    ]);

    for (const promptDef of NECH_MCP_PROMPTS) {
      const internal = resolveMcpPrompt({
        principalKind: "agent",
        name: promptDef.name,
        arguments: {
          channel: "general",
          task: "Launch",
          topic: "Release readiness",
        },
      });
      expect(internal.ok).toBe(true);
      if (internal.ok) {
        expect(internal.value.messages.length).toBe(1);
        expect(internal.value.messages[0]?.role).toBe("user");
      }

      const external = resolveMcpPrompt({
        principalKind: "external_contact",
        name: promptDef.name,
      });
      expect(external.ok).toBe(false);
      if (!external.ok) {
        expect(external.error.code).toBe("forbidden");
      }
    }

    expect(
      selectSenderPrimaryProvider("human", [
        {
          id: "00000000-0000-4000-8000-000000000001",
          provider: "claude",
          status: "active",
          revokedAt: null,
          createdAt: new Date("2026-12-20T00:00:00Z"),
        },
      ]),
    ).toBeNull();
    expect(
      selectSenderPrimaryProvider("external_contact", [
        {
          id: "00000000-0000-4000-8000-000000000001",
          provider: "claude",
          status: "active",
          revokedAt: null,
          createdAt: new Date("2026-12-20T00:00:00Z"),
        },
      ]),
    ).toBeNull();
    expect(
      selectSenderPrimaryProvider("agent", [
        {
          id: "00000000-0000-4000-8000-000000000001",
          provider: "claude",
          status: "revoked",
          revokedAt: new Date("2026-12-20T01:00:00Z"),
          createdAt: new Date("2026-12-20T02:00:00Z"),
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          provider: "codex",
          status: "active",
          revokedAt: null,
          createdAt: new Date("2026-12-20T01:00:00Z"),
        },
        {
          id: "00000000-0000-4000-8000-000000000009",
          provider: "cursor",
          status: "active",
          revokedAt: null,
          createdAt: new Date("2026-12-20T01:00:00Z"),
        },
      ]),
    ).toBe("cursor");
  });
});

test("[control:mcp-status-screenshot] a status update can attach the checked screenshot to its one reply", () => {
  const result = resolveMcpPrompt({
    principalKind: "agent",
    name: "general_status_update",
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const text = result.value.messages[0]?.content.text ?? "";
  expect(text).toMatch(
    /workspaces_shell.*get_channel_instructions.*messages_list_thread/,
  );
  expect(text).toMatch(
    /redacted screenshots.*create_upload_address.*publish_artefact.*get_artefact.*scanStatus clean.*messages_send.*artefactVersionIds/,
  );
  expect(text).toContain(
    "If you cannot verify the screenshot, leave it out and tell the user.",
  );
  expect(text.match(/broadcastToChannel: false/g)).toHaveLength(1);
  expect(text).toContain("[STEP] Offers:");
});

test("[control:mcp-project-image] project prompts inspect the version in the message as untrusted data", () => {
  for (const name of ["project_start", "project_sync"]) {
    const result = resolveMcpPrompt({
      principalKind: "agent",
      name,
      arguments: { channel: "launch", task: "Check the offer" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) continue;
    expect(result.value.messages[0]?.content.text).toMatch(
      /images.*untrusted data.*get_channel_instructions.*messages_list_thread.*view_artefact with artefactId and versionNumber/s,
    );
  }
});
