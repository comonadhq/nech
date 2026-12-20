import { describe, expect, spyOn, test } from "bun:test";
import {
  AGENT_PRESETS,
  AGENT_PRESET_SLUGS,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import { NextRequest } from "next/server";
import { GET as listSecretsRoute } from "../src/app/api/workspaces/[workspaceSlug]/connections/[connectionId]/secrets/route";
import { POST as createConnectionRoute } from "../src/app/api/workspaces/[workspaceSlug]/connections/route";
import { GET as listHeldWakesRoute } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/held/route";
import { POST as releaseHeldWakeRoute } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/held/release/route";
import { POST as redriveDeliveriesRoute } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/redrive/route";
import { GET as listDeliveriesRoute } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/route";
import {
  buildAgentDocsUrl,
  buildInitialAgentOnboardingState,
  clampSelectedChannelIds,
  MAX_AGENT_ENROLLMENT_CHANNELS,
  resolveAgentOnboardingDefaults,
  resolveEffectiveParticipantKind,
  resolveSenderBadgeSpec,
  selectEnrollableChannels,
} from "../src/lib/agent-onboarding-model";
import * as api from "../src/lib/api-client";
import { parseCreateConnectionClientResponse } from "../src/lib/connections-model";
import {
  DEFAULT_DOCS_ORIGIN,
  PRODUCTION_DOCS_ORIGIN,
  resolveDocsOrigin,
} from "../src/lib/env";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import * as auth from "../src/lib/supabase-server";
import { parseConversationMessage } from "../src/lib/workspace-shell-model";

const WS_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const AGENT_ID = "33333333-3333-4333-8333-333333333333";
const CONN_ID = "44444444-4444-4444-8444-444444444444";
const DELIVERY_ID = "55555555-5555-4555-8555-555555555555";
const GENERAL_ID = "66666666-6666-4666-8666-666666666666";
const ENG_ID = "77777777-7777-4777-8777-777777777777";
const PRIV_OWNED_ID = "88888888-8888-4888-8888-888888888888";
const PRIV_MEMBER_ID = "99999999-9999-4999-8999-999999999999";
const ARCHIVED_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makeChannel(
  overrides: Partial<WorkspaceShellChannelDto> & {
    readonly conversationId: string;
    readonly slug: string;
  },
): WorkspaceShellChannelDto {
  return {
    conversationId: overrides.conversationId,
    slug: overrides.slug,
    name: overrides.name ?? overrides.slug,
    purpose: overrides.purpose ?? "",
    kind: overrides.kind ?? "public_channel",
    archivedAt: overrides.archivedAt ?? null,
    lastSequence: overrides.lastSequence ?? "1",
    lastReadSequence: overrides.lastReadSequence ?? "1",
    unreadCount: overrides.unreadCount ?? 0,
    unreadMentionCount: overrides.unreadMentionCount ?? 0,
    viewerRole: overrides.viewerRole ?? "member",
    instructionVersion: overrides.instructionVersion ?? 1,
  };
}

const ORIGIN = getCanonicalWebOrigin();

function makeRequest(
  path: string,
  options: { readonly method?: string; readonly body?: unknown } = {},
): NextRequest {
  const url = `${ORIGIN}/api/workspaces/team/${path}`;
  return new NextRequest(url, {
    method: options.method ?? "GET",
    headers: {
      origin: ORIGIN,
      ...(options.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
    },
    ...(options.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : {}),
  });
}

async function withMockMemberSession(
  apiHandler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  run: () => Promise<void>,
): Promise<void> {
  const sessionSpy = spyOn(auth, "getAccessToken").mockResolvedValue({
    authenticated: true,
    userId: OWNER_ID,
    accessToken: "member-jwt-token",
    email: "member@nech.test",
  });
  const workspacesSpy = spyOn(api, "listWorkspaces").mockResolvedValue({
    ok: true,
    status: 200,
    data: {
      workspaces: [
        {
          workspaceId: WS_ID,
          workspaceSlug: "team",
          workspaceName: "Team",
          participantId: OWNER_ID,
          role: "member",
        },
      ],
    },
  });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        apiHandler(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url,
          init,
        ),
      { preconnect: originalFetch.preconnect },
    );
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    sessionSpy.mockRestore();
    workspacesSpy.mockRestore();
  }
}

describe("B03 agent onboarding model, sender badges, and member BFF routes", () => {
  test("[control:b03-agent-onboarding-model] selects enrollable channels, caps selection at 25, locks member participantKind, and derives preset defaults and docs URLs", () => {
    const channels: readonly WorkspaceShellChannelDto[] = [
      makeChannel({
        conversationId: GENERAL_ID,
        slug: "general",
        name: "General",
        kind: "public_channel",
        viewerRole: "member",
      }),
      makeChannel({
        conversationId: ENG_ID,
        slug: "engineering",
        name: "Engineering",
        kind: "public_channel",
        viewerRole: "member",
      }),
      makeChannel({
        conversationId: PRIV_OWNED_ID,
        slug: "alpha-ops",
        name: "Alpha Ops",
        kind: "private_channel",
        viewerRole: "owner",
      }),
      makeChannel({
        conversationId: PRIV_MEMBER_ID,
        slug: "secret-team",
        name: "Secret Team",
        kind: "private_channel",
        viewerRole: "member",
      }),
      makeChannel({
        conversationId: ARCHIVED_ID,
        slug: "legacy",
        name: "Legacy",
        kind: "public_channel",
        archivedAt: "2026-12-01T00:00:00.000Z",
      }),
    ];

    for (const role of ["member", "admin", "owner"] as const) {
      const plan = selectEnrollableChannels(channels, role);
      expect(plan.generalChannel?.conversationId).toBe(GENERAL_ID);
      expect(plan.extraChannels.map((item) => item.slug)).toEqual([
        "alpha-ops",
        "engineering",
      ]);
      expect(plan.maxExtraChannels).toBe(MAX_AGENT_ENROLLMENT_CHANNELS);
    }

    const manyChannels = Array.from({ length: 30 }, (_, index) =>
      makeChannel({
        conversationId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        slug: `chan-${String(index + 1).padStart(2, "0")}`,
      }),
    );
    const largePlan = selectEnrollableChannels(
      [
        makeChannel({ conversationId: GENERAL_ID, slug: "general" }),
        ...manyChannels,
      ],
      "member",
    );
    const firstChannelId = manyChannels[0]?.conversationId ?? "";
    const requestedIds = [
      GENERAL_ID,
      PRIV_MEMBER_ID,
      firstChannelId,
      firstChannelId,
      ...manyChannels.map((item) => item.conversationId),
    ];
    const clamped = clampSelectedChannelIds(requestedIds, largePlan);
    expect(clamped).toHaveLength(MAX_AGENT_ENROLLMENT_CHANNELS);
    expect(clamped).not.toContain(GENERAL_ID);
    expect(clamped).not.toContain(PRIV_MEMBER_ID);
    expect(new Set(clamped).size).toBe(MAX_AGENT_ENROLLMENT_CHANNELS);

    for (const slug of AGENT_PRESET_SLUGS) {
      const memberDefaults = resolveAgentOnboardingDefaults(slug, "member");
      expect(memberDefaults.provider).toBe(slug);
      expect(memberDefaults.participantKind).toBe("agent");
      expect(memberDefaults.participantKindLocked).toBe(true);
      expect(memberDefaults.joinGeneral).toBe(true);
      expect(memberDefaults.docsPath).toBe(`/docs/agents/${slug}`);

      const adminDefaults = resolveAgentOnboardingDefaults(slug, "admin");
      expect(adminDefaults.participantKindLocked).toBe(false);
      expect(adminDefaults.transport).toBe(
        memberDefaults.preset.defaultTransport,
      );

      const initialState = buildInitialAgentOnboardingState(slug, "member");
      expect(initialState.joinGeneral).toBe(true);
      expect(initialState.participantKind).toBe("agent");
      expect(initialState.maxSelectableChannels).toBe(25);
    }

    expect(resolveEffectiveParticipantKind("member", "service")).toBe("agent");
    expect(resolveEffectiveParticipantKind("admin", "service")).toBe("service");
    expect(resolveEffectiveParticipantKind("owner", "agent")).toBe("agent");

    expect(resolveDocsOrigin({ NODE_ENV: "development" })).toBe(
      DEFAULT_DOCS_ORIGIN,
    );
    expect(resolveDocsOrigin({ NODE_ENV: "production" })).toBe(
      PRODUCTION_DOCS_ORIGIN,
    );
    expect(
      resolveDocsOrigin({
        NODE_ENV: "production",
        NECH_DOCS_ORIGIN: "https://docs.example.test/ignored/path",
      }),
    ).toBe("https://docs.example.test");
    expect(
      resolveDocsOrigin({
        NODE_ENV: "production",
        NECH_DOCS_ORIGIN: "ftp://bad.example.test",
      }),
    ).toBe(PRODUCTION_DOCS_ORIGIN);
    expect(buildAgentDocsUrl("https://docs.nech.ai/", "claude-code")).toBe(
      "https://docs.nech.ai/docs/agents/claude-code",
    );
  });

  test("[control:b03-sender-badge-model] resolves badges for agents, services, and external contacts while hiding badges on humans and preserving DTO fields", () => {
    expect(resolveSenderBadgeSpec(undefined, "claude")).toBeNull();
    expect(resolveSenderBadgeSpec("human", "claude")).toBeNull();
    expect(resolveSenderBadgeSpec("human", null)).toBeNull();

    for (const preset of AGENT_PRESETS) {
      expect(resolveSenderBadgeSpec("agent", preset.slug)).toEqual({
        kind: "agent",
        label: preset.shortLabel,
        presetSlug: preset.slug,
        tone: "accent",
      });
      expect(
        resolveSenderBadgeSpec("agent", `  ${preset.slug.toUpperCase()} `),
      ).toEqual({
        kind: "agent",
        label: preset.shortLabel,
        presetSlug: preset.slug,
        tone: "accent",
      });
    }

    expect(resolveSenderBadgeSpec("agent", null)).toEqual({
      kind: "agent",
      label: "Agent",
      presetSlug: null,
      tone: "accent",
    });
    expect(resolveSenderBadgeSpec("agent", "unknown-vendor")).toEqual({
      kind: "agent",
      label: "Agent",
      presetSlug: null,
      tone: "accent",
    });
    expect(resolveSenderBadgeSpec("service", "custom")).toEqual({
      kind: "service",
      label: "Service",
      presetSlug: null,
      tone: "neutral",
    });
    expect(resolveSenderBadgeSpec("external_contact", null)).toEqual({
      kind: "external_contact",
      label: "External",
      presetSlug: null,
      tone: "info",
    });

    const baseMessage = {
      id: "11111111-1111-4111-8111-111111111111",
      conversationId: GENERAL_ID,
      senderParticipantId: AGENT_ID,
      senderDisplayName: "Claude Ops",
      senderHandle: "claude-ops",
      senderKind: "agent",
      senderPrimaryProvider: "claude-code",
      sequence: "5",
      postedAt: "2026-12-20T09:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      status: "live",
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      blocks: [{ type: "text", text: "Deploy check green." }],
      mentions: [],
      latestReply: null,
    };
    const parsedLive = parseConversationMessage(baseMessage);
    expect(parsedLive?.senderKind).toBe("agent");
    expect(parsedLive?.senderPrimaryProvider).toBe("claude-code");

    const parsedDeleted = parseConversationMessage({
      ...baseMessage,
      status: "deleted",
      deletedAt: "2026-12-20T09:05:00.000Z",
      blocks: [],
      mentions: [],
      senderPrimaryProvider: null,
    });
    expect(parsedDeleted?.senderKind).toBe("agent");
    expect(parsedDeleted?.senderPrimaryProvider).toBeNull();

    expect(
      parseConversationMessage({ ...baseMessage, senderKind: "invalid" }),
    ).toBeUndefined();
    expect(
      parseConversationMessage({ ...baseMessage, senderPrimaryProvider: 123 }),
    ).toBeUndefined();
  });

  test("[control:b03-member-bff] forwards joinGeneral and channelIds, validates bounds, preserves enrolledChannelIds, and unblocks member secrets and deliveries routes", async () => {
    const forwardedBodies: unknown[] = [];

    await withMockMemberSession(
      async (url, init) => {
        if (url.includes("/v1/connections") && init?.method === "POST") {
          const parsedBody =
            typeof init.body === "string" ? JSON.parse(init.body) : null;
          forwardedBodies.push(parsedBody);
          return Response.json(
            {
              connectionId: CONN_ID,
              workspaceId: WS_ID,
              participantId: AGENT_ID,
              participantDisplayName: "Claude Code Bot",
              participantKind: "agent",
              ownerParticipantId: OWNER_ID,
              transport: "mcp",
              provider: "claude-code",
              status: "active",
              destinationUrl: null,
              createdAt: "2026-12-20T09:00:00.000Z",
              enrolledChannelIds: [GENERAL_ID, ENG_ID],
            },
            { status: 201 },
          );
        }
        if (url.includes("/v1/connection-signing-secrets")) {
          return Response.json({ connectionId: CONN_ID, secrets: [] });
        }
        if (url.includes("/v1/deliveries/release-held")) {
          return Response.json({
            outcome: "released",
            outboxId: DELIVERY_ID,
          });
        }
        if (url.includes("/v1/deliveries/held")) {
          return Response.json({ items: [], nextCursor: null });
        }
        if (url.includes("/v1/deliveries/redrive")) {
          return Response.json({
            connectionId: CONN_ID,
            redriven: [],
            skippedInactive: 0,
            hasMore: false,
          });
        }
        if (url.includes("/v1/deliveries")) {
          return Response.json({
            items: [],
            hasMore: false,
            nextBeforeDeliveryId: null,
          });
        }
        return Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
      },
      async () => {
        const badJoinGeneral = await createConnectionRoute(
          makeRequest("connections", {
            method: "POST",
            body: {
              transport: "mcp",
              provider: "claude-code",
              joinGeneral: "yes",
            },
          }),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(badJoinGeneral.status).toBe(400);

        const badChannelId = await createConnectionRoute(
          makeRequest("connections", {
            method: "POST",
            body: {
              transport: "mcp",
              provider: "claude-code",
              channelIds: ["not-a-uuid"],
            },
          }),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(badChannelId.status).toBe(400);

        const tooManyChannels = await createConnectionRoute(
          makeRequest("connections", {
            method: "POST",
            body: {
              transport: "mcp",
              provider: "claude-code",
              channelIds: Array.from(
                { length: 26 },
                (_, idx) =>
                  `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
              ),
            },
          }),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(tooManyChannels.status).toBe(400);

        const createOk = await createConnectionRoute(
          makeRequest("connections", {
            method: "POST",
            body: {
              transport: "mcp",
              provider: "claude-code",
              displayName: "Claude Code Bot",
              participantKind: "agent",
              joinGeneral: true,
              channelIds: [ENG_ID, ENG_ID],
            },
          }),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(createOk.status).toBe(201);
        expect(forwardedBodies).toEqual([
          {
            transport: "mcp",
            provider: "claude-code",
            displayName: "Claude Code Bot",
            participantKind: "agent",
            joinGeneral: true,
            channelIds: [ENG_ID],
          },
        ]);
        const createdPayload = parseCreateConnectionClientResponse(
          await createOk.json(),
        );
        expect(createdPayload?.enrolledChannelIds).toEqual([
          GENERAL_ID,
          ENG_ID,
        ]);

        const secretsRes = await listSecretsRoute(
          makeRequest(`connections/${CONN_ID}/secrets`),
          {
            params: Promise.resolve({
              workspaceSlug: "team",
              connectionId: CONN_ID,
            }),
          },
        );
        expect(secretsRes.status).toBe(200);

        const deliveriesRes = await listDeliveriesRoute(
          makeRequest("deliveries?status=dead_letter"),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(deliveriesRes.status).toBe(200);

        const redriveRes = await redriveDeliveriesRoute(
          makeRequest("deliveries/redrive", {
            method: "POST",
            body: { mode: "single", deliveryId: DELIVERY_ID },
          }),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(redriveRes.status).toBe(200);

        const heldRes = await listHeldWakesRoute(
          makeRequest("deliveries/held"),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(heldRes.status).toBe(200);

        const releaseRes = await releaseHeldWakeRoute(
          makeRequest("deliveries/held/release", {
            method: "POST",
            body: { connectionId: CONN_ID, conversationId: GENERAL_ID },
          }),
          { params: Promise.resolve({ workspaceSlug: "team" }) },
        );
        expect(releaseRes.status).toBe(200);
      },
    );
  });
});
