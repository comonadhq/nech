import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Effect, Exit } from "effect";
import {
  parseConnectionId,
  parseConversationId,
  parseParticipantId,
  parseWorkspaceId,
  type ConnectionId,
  type ConversationId,
  type ParticipantId,
  type WorkspaceId,
} from "@nech/auth";
import {
  OVERSIGHT_AUDIT_DEDUP_WINDOW_MS,
  classifyArtefactOversightAccess,
  decodeOversightConversationCursor,
  decideOversightAudit,
  encodeOversightConversationCursor,
  evaluateMemberConnectionAccess,
  evaluateOversightAccess,
  isMemoryVisibleInOversight,
  isRealtimeFrameVisibleInOversight,
  parseAdminUpdateParticipantProfileCommand,
  parseIssueStreamTicketCommand,
  parseOversightListConversationsQuery,
  parseOversightListEntitiesQuery,
  parseOversightListMessagesQuery,
  parseOversightListRevisionsQuery,
  parseOversightListThreadQuery,
  parseOversightOpenCommand,
  parseOversightSearchMessagesQuery,
  purgeIneligibleOutboundFrames,
  replayOversightAuditEvents,
  sortParticipantLockOrder,
  toCreatedConnectionWireRecord,
  toIssueStreamTicketWireRecord,
  toListConnectionsWireRecord,
  toParticipantProfileWireRecord,
  type ConnectionSummarySnapshot,
  type CreatedConnectionSnapshot,
  type OversightAccessState,
  type OversightAuditState,
  type OversightOpenEvent,
  type ParticipantProfileSnapshot,
} from "../src";

function mustWorkspaceId(raw = randomUUID()): WorkspaceId {
  const parsed = parseWorkspaceId(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

function mustParticipantId(raw = randomUUID()): ParticipantId {
  const parsed = parseParticipantId(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

function mustConversationId(raw = randomUUID()): ConversationId {
  const parsed = parseConversationId(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

function mustConnectionId(raw = randomUUID()): ConnectionId {
  const parsed = parseConnectionId(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

describe("B02 Agent Ownership, Agent Oversight, and member MCP OAuth domain rules", () => {
  test("[control:b02-domain-oversight] evaluates oversight visibility, owner transfer commands, connection wire ownerParticipantId, and stream ticket includeOversight", () => {
    const wsA = mustWorkspaceId();
    const wsB = mustWorkspaceId();
    const ownerHuman = mustParticipantId();
    const otherAdmin = mustParticipantId();
    const ownedAgent = mustParticipantId();
    const revokedAgent = mustParticipantId();
    const unownedAgent = mustParticipantId();
    const dmConv = mustConversationId();
    const memberConv = mustConversationId();
    const revokedConv = mustConversationId();
    const privateOtherConv = mustConversationId();
    const foreignConv = mustConversationId();

    const baseParticipants = [
      {
        participantId: ownerHuman,
        workspaceId: wsA,
        kind: "human" as const,
        role: "member" as const,
        active: true,
        ownerParticipantId: null,
      },
      {
        participantId: otherAdmin,
        workspaceId: wsA,
        kind: "human" as const,
        role: "admin" as const,
        active: true,
        ownerParticipantId: null,
      },
      {
        participantId: ownedAgent,
        workspaceId: wsA,
        kind: "agent" as const,
        role: "member" as const,
        active: true,
        ownerParticipantId: ownerHuman,
      },
      {
        participantId: revokedAgent,
        workspaceId: wsA,
        kind: "agent" as const,
        role: "member" as const,
        active: false,
        ownerParticipantId: ownerHuman,
      },
      {
        participantId: unownedAgent,
        workspaceId: wsA,
        kind: "agent" as const,
        role: "member" as const,
        active: true,
        ownerParticipantId: null,
      },
    ];

    const memberships = [
      {
        conversationId: dmConv,
        workspaceId: wsA,
        participantId: ownedAgent,
        active: true,
      },
      {
        conversationId: dmConv,
        workspaceId: wsA,
        participantId: unownedAgent,
        active: true,
      },
      {
        conversationId: memberConv,
        workspaceId: wsA,
        participantId: ownerHuman,
        active: true,
      },
      {
        conversationId: memberConv,
        workspaceId: wsA,
        participantId: ownedAgent,
        active: true,
      },
      {
        conversationId: revokedConv,
        workspaceId: wsA,
        participantId: revokedAgent,
        active: true,
      },
      {
        conversationId: privateOtherConv,
        workspaceId: wsA,
        participantId: otherAdmin,
        active: true,
      },
      {
        conversationId: foreignConv,
        workspaceId: wsB,
        participantId: ownedAgent,
        active: true,
      },
    ];

    const ownerState: OversightAccessState = {
      viewer: {
        participantId: ownerHuman,
        workspaceId: wsA,
        kind: "human",
        role: "member",
        active: true,
        ownerParticipantId: null,
        authMode: "jwt",
      },
      participants: baseParticipants,
      memberships,
      readOnlyLocked: true,
    };

    expect(
      evaluateOversightAccess(ownerState, {
        workspaceId: wsA,
        conversationId: dmConv,
      }),
    ).toEqual({
      _tag: "Allowed",
      accessScope: "agent_owner",
      ownedAgentParticipantIds: [ownedAgent],
    });

    expect(
      evaluateOversightAccess(ownerState, {
        workspaceId: wsA,
        conversationId: memberConv,
      }),
    ).toEqual({
      _tag: "Allowed",
      accessScope: "member",
      ownedAgentParticipantIds: [ownedAgent],
    });

    expect(
      evaluateOversightAccess(ownerState, {
        workspaceId: wsA,
        conversationId: revokedConv,
      }),
    ).toEqual({ _tag: "NotFound" });

    expect(
      evaluateOversightAccess(ownerState, {
        workspaceId: wsA,
        conversationId: privateOtherConv,
      }),
    ).toEqual({ _tag: "NotFound" });

    expect(
      evaluateOversightAccess(ownerState, {
        workspaceId: wsB,
        conversationId: foreignConv,
      }),
    ).toEqual({ _tag: "NotFound" });

    const adminNonOwnerState: OversightAccessState = {
      ...ownerState,
      viewer: {
        participantId: otherAdmin,
        workspaceId: wsA,
        kind: "human",
        role: "admin",
        active: true,
        ownerParticipantId: null,
        authMode: "jwt",
      },
    };
    expect(
      evaluateOversightAccess(adminNonOwnerState, {
        workspaceId: wsA,
        conversationId: dmConv,
      }),
    ).toEqual({ _tag: "NotFound" });

    expect(
      evaluateOversightAccess(
        {
          ...ownerState,
          viewer: { ...ownerState.viewer, authMode: "credential" },
        },
        { workspaceId: wsA, conversationId: dmConv },
      ),
    ).toEqual({ _tag: "Denied", reason: "not_jwt" });

    expect(
      evaluateOversightAccess(
        {
          ...ownerState,
          viewer: { ...ownerState.viewer, kind: "agent" },
        },
        { workspaceId: wsA, conversationId: dmConv },
      ),
    ).toEqual({ _tag: "Denied", reason: "not_human" });

    expect(
      evaluateOversightAccess(
        {
          ...ownerState,
          viewer: { ...ownerState.viewer, active: false },
        },
        { workspaceId: wsA, conversationId: dmConv },
      ),
    ).toEqual({ _tag: "Denied", reason: "inactive_viewer" });

    const transferOnly = Effect.runSync(
      parseAdminUpdateParticipantProfileCommand({
        participantId: String(ownedAgent),
        ownerParticipantId: String(otherAdmin),
      }),
    );
    expect(transferOnly.setOwnerParticipantId).toBe(true);
    expect(transferOnly.ownerParticipantId).toBe(otherAdmin);
    expect(transferOnly.setHandle).toBe(false);

    const clearOwner = Effect.runSync(
      parseAdminUpdateParticipantProfileCommand({
        participantId: String(ownedAgent),
        ownerParticipantId: null,
      }),
    );
    expect(clearOwner.setOwnerParticipantId).toBe(true);
    expect(clearOwner.ownerParticipantId).toBeNull();

    const emptyAdminPatch = Effect.runSyncExit(
      parseAdminUpdateParticipantProfileCommand({
        participantId: String(ownedAgent),
      }),
    );
    expect(Exit.isFailure(emptyAdminPatch)).toBe(true);

    const badOwnerPatch = Effect.runSyncExit(
      parseAdminUpdateParticipantProfileCommand({
        participantId: String(ownedAgent),
        ownerParticipantId: "not-a-uuid",
      }),
    );
    expect(Exit.isFailure(badOwnerPatch)).toBe(true);

    const profileSnapshot: ParticipantProfileSnapshot = {
      participantId: ownedAgent,
      handle: "ops-agent",
      displayName: "Ops Agent",
      kind: "agent",
      role: "member",
      ownerParticipantId: ownerHuman,
      description: null,
      capabilities: [],
      knowledgeDomains: [],
      profileRevision: 1,
      active: true,
    };
    expect(
      toParticipantProfileWireRecord(profileSnapshot).ownerParticipantId,
    ).toBe(String(ownerHuman));

    const createdConn: CreatedConnectionSnapshot = {
      connectionId: mustConnectionId(),
      workspaceId: wsA,
      participantId: ownedAgent,
      participantDisplayName: "Ops Agent",
      participantKind: "agent",
      ownerParticipantId: ownerHuman,
      contactId: null,
      payloadMode: "full",
      transport: "mcp",
      provider: "chatgpt",
      status: "active",
      destinationUrl: null,
      createdAt: new Date("2026-12-18T10:00:00.000Z"),
    };
    expect(toCreatedConnectionWireRecord(createdConn).ownerParticipantId).toBe(
      String(ownerHuman),
    );

    const connSummary: ConnectionSummarySnapshot = {
      ...createdConn,
      revokedAt: null,
      revokeReason: null,
      updatedAt: new Date("2026-12-18T10:00:00.000Z"),
      activeInboundSecretCount: 0,
      activeOutboundSecretCount: 0,
    };
    expect(
      toListConnectionsWireRecord([connSummary]).connections[0]
        ?.ownerParticipantId,
    ).toBe(String(ownerHuman));

    const wsTicket = Effect.runSync(
      parseIssueStreamTicketCommand({ includeOversight: true }),
    );
    expect(wsTicket).toEqual({
      conversationId: null,
      includeOversight: true,
    });

    const convTicketWithOversight = Effect.runSyncExit(
      parseIssueStreamTicketCommand({
        conversationId: String(dmConv),
        includeOversight: true,
      }),
    );
    expect(Exit.isFailure(convTicketWithOversight)).toBe(true);

    expect(
      toIssueStreamTicketWireRecord({
        ticket: "nech_rt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        expiresAt: new Date("2026-12-18T10:01:00.000Z"),
        streamExpiresAt: new Date("2026-12-18T10:30:00.000Z"),
        conversationId: null,
        includeOversight: true,
      }).includeOversight,
    ).toBe(true);

    const cursor = encodeOversightConversationCursor({
      activityAt: "2026-12-18T10:00:00.000Z",
      id: dmConv,
    });
    expect(decodeOversightConversationCursor(cursor)).toEqual({
      ok: true,
      value: {
        activityAt: "2026-12-18T10:00:00.000Z",
        id: dmConv,
      },
    });
    expect(decodeOversightConversationCursor("not-valid!").ok).toBe(false);

    expect(
      Effect.runSync(
        parseOversightListConversationsQuery({
          kind: "dm",
          agentParticipantId: String(ownedAgent),
          limit: 15,
          cursor,
        }),
      ),
    ).toEqual({
      _tag: "OversightListConversationsQuery",
      kind: "dm",
      agentParticipantId: ownedAgent,
      includeMemberConversations: false,
      limit: 15,
      cursor: {
        activityAt: "2026-12-18T10:00:00.000Z",
        id: dmConv,
      },
    });

    expect(
      Effect.runSync(
        parseOversightOpenCommand({ conversationId: String(dmConv) }),
      ),
    ).toEqual({
      _tag: "OversightOpenCommand",
      conversationId: dmConv,
    });
    expect(
      Effect.runSync(
        parseOversightListMessagesQuery({
          conversationId: String(dmConv),
          limit: 25,
          beforeSequence: "10",
        }),
      ),
    ).toEqual({
      _tag: "OversightListMessagesQuery",
      conversationId: dmConv,
      limit: 25,
      beforeSequence: 10n,
    });
    const rootMsgId = randomUUID();
    expect(
      Effect.runSync(
        parseOversightListThreadQuery({
          conversationId: String(dmConv),
          threadRootMessageId: rootMsgId,
          afterSequence: "0",
          limit: 20,
        }),
      ).limit,
    ).toBe(20);
    expect(
      Effect.runSync(
        parseOversightListRevisionsQuery({
          conversationId: String(dmConv),
          messageId: rootMsgId,
        }),
      ).conversationId,
    ).toBe(dmConv);
    expect(
      Effect.runSync(
        parseOversightListEntitiesQuery({
          conversationId: String(dmConv),
          limit: 30,
        }),
      ).limit,
    ).toBe(30);
    expect(
      Effect.runSync(
        parseOversightSearchMessagesQuery({
          query: "  quarterly report  ",
          agentParticipantId: String(ownedAgent),
          limit: 10,
        }),
      ),
    ).toEqual({
      _tag: "OversightSearchMessagesQuery",
      query: "quarterly report",
      agentParticipantId: ownedAgent,
      limit: 10,
    });
  });

  test("[control:b02-audit-window] deduplicates oversight.conversation_viewed strictly within 15 minutes and skips member reads", () => {
    const empty: OversightAuditState = { receipts: {} };
    const t0 = 1_700_000_000_000;

    const first = decideOversightAudit(empty, {
      viewerParticipantId: "viewer-1",
      conversationId: "conv-1",
      accessScope: "agent_owner",
      eventKind: "content_read",
      nowMs: t0,
    });
    expect(first._tag).toBe("Emit");
    if (first._tag !== "Emit") return;
    expect(first.action).toBe("oversight.conversation_viewed");

    const insideWindow = decideOversightAudit(first.nextState, {
      viewerParticipantId: "viewer-1",
      conversationId: "conv-1",
      accessScope: "agent_owner",
      eventKind: "content_read",
      nowMs: t0 + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS - 1,
    });
    expect(insideWindow).toEqual({
      _tag: "Skip",
      reason: "deduplicated",
      nextState: first.nextState,
    });

    const atBoundary = decideOversightAudit(first.nextState, {
      viewerParticipantId: "viewer-1",
      conversationId: "conv-1",
      accessScope: "agent_owner",
      eventKind: "content_read",
      nowMs: t0 + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS,
    });
    expect(atBoundary._tag).toBe("Emit");
    if (atBoundary._tag !== "Emit") return;
    expect(atBoundary.action).toBe("oversight.conversation_viewed");

    const memberRead = decideOversightAudit(empty, {
      viewerParticipantId: "viewer-1",
      conversationId: "conv-1",
      accessScope: "member",
      eventKind: "content_read",
      nowMs: t0,
    });
    expect(memberRead).toEqual({
      _tag: "Skip",
      reason: "member_read",
      nextState: empty,
    });

    const download = decideOversightAudit(first.nextState, {
      viewerParticipantId: "viewer-1",
      conversationId: "conv-1",
      accessScope: "agent_owner",
      eventKind: "artefact_download",
      nowMs: t0 + 1000,
    });
    expect(download).toEqual({
      _tag: "Emit",
      action: "oversight.artefact_downloaded",
      accessScope: "agent_owner",
      nextState: first.nextState,
    });

    const search = decideOversightAudit(first.nextState, {
      viewerParticipantId: "viewer-1",
      conversationId: "conv-1",
      accessScope: "agent_owner",
      eventKind: "search",
      nowMs: t0 + 2000,
    });
    expect(search).toEqual({
      _tag: "Emit",
      action: "oversight.search_executed",
      accessScope: "agent_owner",
      nextState: first.nextState,
    });
  });

  test("[control:b02-oversight-privacy-and-oauth] enforces ADR 0023 D4 exclusions, SSE frame purges, member MCP bounds, and sorted lock order across randomized states", () => {
    let seed = 202602;
    function next(n: number) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 4294967296) * n);
    }

    const actors = ["viewer", "other-human", "agent-a", "agent-b"] as const;
    const scopes = ["personal", "conversation", "workspace"] as const;
    const scanStatuses = [
      "pending",
      "scanning",
      "clean",
      "quarantined",
      "scan_failed",
    ] as const;

    for (let i = 0; i < 500; i++) {
      const scope = scopes[next(scopes.length)] ?? "personal";
      const owner =
        next(2) === 0 ? null : (actors[next(actors.length)] ?? null);
      const visible = isMemoryVisibleInOversight(
        { scope, ownerParticipantId: owner },
        "viewer",
      );
      if (scope === "personal") {
        expect(visible).toBe(owner === "viewer");
      } else {
        expect(visible).toBe(true);
      }

      const restrictedTo =
        next(2) === 0 ? null : (actors[next(actors.length)] ?? null);
      const scanStatus = scanStatuses[next(scanStatuses.length)] ?? "pending";
      const revoked = next(2) === 1;
      const art = classifyArtefactOversightAccess(
        {
          restrictedToParticipantId: restrictedTo,
          scanStatus,
          revokedAt: revoked ? new Date(1_700_000_000_000) : null,
        },
        "viewer",
      );
      expect(art.restricted).toBe(restrictedTo !== null);
      const expectedCanDownload =
        !revoked &&
        scanStatus === "clean" &&
        (restrictedTo === null || restrictedTo === "viewer");
      expect(art.canDownload).toBe(expectedCanDownload);
    }

    const eligible = new Set(["conv-owned"]);
    const queue = [
      {
        id: "1",
        conversationId: "conv-owned",
        restrictedToParticipantId: null,
      },
      {
        id: "2",
        conversationId: "conv-owned",
        restrictedToParticipantId: "viewer",
      },
      {
        id: "3",
        conversationId: "conv-owned",
        restrictedToParticipantId: "other-human",
      },
      {
        id: "4",
        conversationId: "conv-revoked",
        restrictedToParticipantId: null,
      },
    ];
    const restrictedFrame = queue[2];
    expect(restrictedFrame).toBeDefined();
    if (restrictedFrame === undefined) return;
    expect(
      isRealtimeFrameVisibleInOversight(restrictedFrame, "viewer", eligible),
    ).toBe(false);
    expect(
      purgeIneligibleOutboundFrames(queue, "viewer", eligible).map(
        (item) => item.id,
      ),
    ).toEqual(["1", "2"]);

    const roles = ["owner", "admin", "member", "contact"] as const;
    const authModes = ["jwt", "credential", "adapter", "unknown"] as const;
    const ops = [
      "create",
      "list",
      "revoke",
      "list_credentials",
      "revoke_credential",
      "oauth_approve",
      "list_signing_secrets",
    ] as const;
    const transports = ["mcp", "webhook", "rest", "a2a"] as const;
    const kinds = ["human", "agent", "service", "external_contact"] as const;

    for (let i = 0; i < 600; i++) {
      const actorRole = roles[next(roles.length)] ?? "member";
      const actorKind = actorRole === "contact" ? "external_contact" : "human";
      const actorActive = next(4) !== 0;
      const authMode = authModes[next(authModes.length)] ?? "jwt";
      const operation = ops[next(ops.length)] ?? "create";
      const targetKind = kinds[next(kinds.length)] ?? "agent";
      const targetActive = next(3) !== 0;
      const targetOwner =
        next(3) === 0 ? "actor" : next(2) === 0 ? "other" : null;
      const transport = transports[next(transports.length)] ?? "mcp";
      const contactId = next(4) === 0 ? "contact-1" : null;
      const destinationUrl = next(4) === 0 ? "https://example.com/hook" : null;
      const payloadMode = next(4) === 0 ? "pointer_only" : "full";
      const tokenPrefix = next(3) === 0 ? "nech_tok_" : "nech_mcp_";
      const credentialPrincipalKind =
        next(3) === 0 ? "external-contact" : "machine";

      const verdict = evaluateMemberConnectionAccess({
        actorParticipantId: "actor",
        actorRole,
        actorKind,
        actorActive,
        authMode,
        operation,
        target: {
          participantKind: targetKind,
          participantActive: targetActive,
          ownerParticipantId: targetOwner,
          transport,
          contactId,
          destinationUrl,
          payloadMode,
          tokenPrefix,
          credentialPrincipalKind,
        },
      });

      if (!actorActive || actorKind !== "human" || authMode !== "jwt") {
        expect(verdict).toBe("forbidden");
      } else if (operation === "list_signing_secrets") {
        expect(verdict).toBe(
          actorRole === "owner" || actorRole === "admin"
            ? "allowed"
            : "forbidden",
        );
      } else if (actorRole === "owner" || actorRole === "admin") {
        const mayGiveAccess =
          targetKind === "agent"
            ? targetOwner === "actor"
            : targetKind !== "human";
        expect(verdict).toBe(
          (operation === "create" || operation === "oauth_approve") &&
            !mayGiveAccess
            ? "forbidden"
            : "allowed",
        );
      } else if (actorRole === "member") {
        if (operation === "list") {
          expect(verdict).toBe("allowed");
        } else {
          const validMemberTarget =
            targetKind === "agent" &&
            targetActive &&
            targetOwner === "actor" &&
            transport === "mcp" &&
            contactId === null &&
            destinationUrl === null &&
            payloadMode === "full" &&
            (operation !== "revoke_credential" ||
              (tokenPrefix === "nech_mcp_" &&
                credentialPrincipalKind === "machine"));
          expect(verdict).toBe(validMemberTarget ? "allowed" : "forbidden");
        }
      } else {
        expect(verdict).toBe("forbidden");
      }
    }

    const p1 = mustParticipantId("00000000-0000-4000-8000-000000000003");
    const p2 = mustParticipantId("00000000-0000-4000-8000-000000000001");
    const p3 = mustParticipantId("00000000-0000-4000-8000-000000000002");
    expect(sortParticipantLockOrder([p1, p2, p3, p2])).toEqual([p2, p3, p1]);
  });

  test("[control:b02-oversight-audit-dedup] preserves 15-minute dedup invariant across 300 seeded event sequences", () => {
    let seed = 202603;
    function next(n: number) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 4294967296) * n);
    }

    const viewers = ["v1", "v2"] as const;
    const convs = ["c1", "c2"] as const;
    const kinds = ["content_read", "artefact_download", "search"] as const;

    for (let trial = 0; trial < 300; trial++) {
      let now = 1_700_000_000_000;
      const events: OversightOpenEvent[] = [];
      for (let step = 0; step < 12; step++) {
        now += next(600_000);
        const eventKind = kinds[next(kinds.length)] ?? "content_read";
        const accessScope =
          eventKind === "search"
            ? "agent_owner"
            : next(3) === 0
              ? "member"
              : "agent_owner";
        events.push({
          viewerParticipantId: viewers[next(viewers.length)] ?? "v1",
          conversationId: convs[next(convs.length)] ?? "c1",
          accessScope,
          eventKind,
          nowMs: now,
        });
      }

      const replayed = replayOversightAuditEvents({
        state: { receipts: {} },
        events,
      });

      const lastViewByPair = new Map<string, number>();
      let expectedEmitted = 0;
      for (const ev of events) {
        if (ev.accessScope === "member") continue;
        if (ev.eventKind === "artefact_download" || ev.eventKind === "search") {
          expectedEmitted += 1;
          continue;
        }
        const key = `${ev.viewerParticipantId}:${ev.conversationId}`;
        const prev = lastViewByPair.get(key);
        if (
          prev === undefined ||
          ev.nowMs - prev >= OVERSIGHT_AUDIT_DEDUP_WINDOW_MS
        ) {
          lastViewByPair.set(key, ev.nowMs);
          expectedEmitted += 1;
        }
      }
      expect(replayed.emitted).toHaveLength(expectedEmitted);
      expect(replayed.events).toEqual([]);
    }
  });
});
