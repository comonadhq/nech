import { ProjectAgentConnectPanel } from "../src/components/conversations/project-agent-connect-panel";
import { describe, expect, spyOn, test } from "bun:test";
import { STILL_READING } from "./still-reading";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  AGENT_HARNESS_CATALOG,
  AGENT_PRESETS,
  AGENT_PRESET_SLUGS,
  getAgentHarness,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextRequest } from "next/server";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PATCH as patchConnectionRoute } from "../src/app/api/workspaces/[workspaceSlug]/connections/[connectionId]/route";
import { GET as listSecretsRoute } from "../src/app/api/workspaces/[workspaceSlug]/connections/[connectionId]/secrets/route";
import { POST as createConnectionRoute } from "../src/app/api/workspaces/[workspaceSlug]/connections/route";
import { GET as listHeldWakesRoute } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/held/route";
import { POST as releaseHeldWakeRoute } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/held/release/route";
import { POST as redriveDeliveriesRoute } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/redrive/route";
import { GET as listDeliveriesRoute } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/route";
import { AgentSetupGuideCard } from "../src/components/connections/agent-setup-guide-card";
import { ConnectionDestinationCard } from "../src/components/connections/connection-destination-card";
import { CreateConnectionCard } from "../src/components/connections/create-connection-card";
import { ConnectionsAdminClient } from "../src/components/connections-admin-client";
import { ConversationMembersPanel } from "../src/components/conversations/conversation-members-panel";
import { MessageCard } from "../src/components/feed/message-card";
import { MessageFeed } from "../src/components/message-feed";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import { MemberConnectionsClient } from "../src/components/member-connections-client";
import { MessageComposer } from "../src/components/message-composer";
import { OAuthTargetSelector } from "../src/components/oauth/oauth-target-selector";
import { OversightMessageCard } from "../src/components/oversight/oversight-message-blocks";
import { ParticipantPane } from "../src/components/people/participant-pane";
import type { ProfileDraft } from "../src/components/people/profile-draft";
import {
  buildAgentDocsUrl,
  buildInitialAgentOnboardingState,
  clampSelectedChannelIds,
  inferOAuthProviderSlug,
  MAX_AGENT_ENROLLMENT_CHANNELS,
  resolveAgentOnboardingDefaults,
  resolveEffectiveParticipantKind,
  resolveSenderBadgeSpec,
  selectEnrollableChannels,
} from "../src/lib/agent-onboarding-model";
import * as api from "../src/lib/api-client";
import { createItemMemory } from "../src/lib/item-memory";
import { parseCreateConnectionClientResponse } from "../src/lib/connections-model";
import {
  DEFAULT_DOCS_ORIGIN,
  PRODUCTION_DOCS_ORIGIN,
  resolveDocsOrigin,
} from "../src/lib/env";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import type { RefreshConsumer } from "../src/lib/realtime-refresh";
import * as auth from "../src/lib/supabase-server";
import {
  parseConversationMessage,
  type WebConversationMessage,
  type WorkspaceShellView,
} from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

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
    groupPath: null,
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
      const harnessIconId = getAgentHarness(preset.slug)?.iconId ?? null;
      expect(resolveSenderBadgeSpec("agent", preset.slug)).toEqual({
        kind: "agent",
        label: preset.shortLabel,
        presetSlug: preset.slug,
        harnessIconId,
        senderHarness: null,
        tone: "accent",
      });
      expect(
        resolveSenderBadgeSpec("agent", `  ${preset.slug.toUpperCase()} `),
      ).toEqual({
        kind: "agent",
        label: preset.shortLabel,
        presetSlug: preset.slug,
        harnessIconId,
        senderHarness: null,
        tone: "accent",
      });
    }

    expect(resolveSenderBadgeSpec("agent", null)).toEqual({
      kind: "agent",
      label: "Agent",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone: "accent",
    });
    expect(resolveSenderBadgeSpec("agent", "unknown-vendor")).toEqual({
      kind: "agent",
      label: "Agent",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone: "accent",
    });
    expect(resolveSenderBadgeSpec("service", "custom")).toEqual({
      kind: "service",
      label: "Service",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone: "neutral",
    });
    expect(resolveSenderBadgeSpec("external_contact", null)).toEqual({
      kind: "external_contact",
      label: "Guest",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone: "warning",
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
          {
            params: Promise.resolve({ workspaceSlug: "team" }),
          },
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

  test("[control:b03-onboarding-ui-ssr] renders all 10 presets in Connections and OAuth, renders SenderBadge on agent messages only, and enforces 400-line module caps", () => {
    expect(
      inferOAuthProviderSlug(
        "Cursor",
        "cursor://anysphere.cursor-mcp/oauth/callback",
      ),
    ).toBe("cursor");
    expect(
      inferOAuthProviderSlug("Claude Code", "http://127.0.0.1:4321/cb"),
    ).toBe("claude-code");
    expect(
      inferOAuthProviderSlug("Gemini CLI", "http://localhost:8085/callback"),
    ).toBe("gemini-cli");
    expect(
      inferOAuthProviderSlug("Muse Code", "http://localhost:8085/callback"),
    ).toBe("muse-code");
    expect(
      inferOAuthProviderSlug("My Internal Tool", "https://app.test/cb"),
    ).toBe("custom");

    const channels = [
      makeChannel({
        conversationId: GENERAL_ID,
        slug: "general",
        name: "General",
      }),
      makeChannel({
        conversationId: ENG_ID,
        slug: "engineering",
        name: "Engineering",
      }),
    ];
    const sampleConnection = {
      connectionId: CONN_ID,
      workspaceId: WS_ID,
      participantId: AGENT_ID,
      participantDisplayName: "Claude Code Bot",
      participantKind: "agent" as const,
      ownerParticipantId: OWNER_ID,
      transport: "mcp" as const,
      provider: "claude-code",
      status: "active" as const,
      destinationUrl: null,
      activeInboundSecretCount: 0,
      activeOutboundSecretCount: 0,
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
      revokedAt: null,
      revokeReason: null,
    };
    const wrap = (node: React.ReactElement) =>
      renderToStaticMarkup(
        React.createElement(
          NuqsTestingAdapter,
          null,
          React.createElement(
            QueryClientProvider,
            { client: new QueryClient() },
            node,
          ),
        ),
      );

    const panelHtml = wrap(
      React.createElement(ProjectAgentConnectPanel, {
        workspaceSlug: "team",
        workspaceId: WS_ID,
        apiOrigin: "https://api.nech.ai",
        channel: makeChannel({
          slug: "release",
          conversationId: GENERAL_ID,
          instructionVersion: 7,
        }),
        participants: [],
        channels,
        members: [],
        viewerParticipantId: OWNER_ID,
        canPublish: false,
        isArchived: false,
        instructions: {
          conversationId: GENERAL_ID,
          latest: null,
          versions: [],
        },
        onPublished: async () => {},
      }),
    );
    for (const value of [
      "Channel integration builder",
      "#release",
      "Unset",
      "Claude Code preset",
      "This project",
      "Several projects",
      "Set up",
      "Upgrade existing",
      "Copy prompt",
      "Advanced",
      "Only a workspace owner or admin",
      GENERAL_ID,
      "threadRootMessageId",
    ])
      expect(panelHtml).toContain(value);
    expect(panelHtml).not.toContain("Load into channel instructions");
    expect(panelHtml).not.toContain("nech watch");
    const memberHtml = wrap(
      React.createElement(MemberConnectionsClient, {
        workspaceSlug: "team",
        viewerParticipantId: OWNER_ID,
        people: [],
        initialConnections: [sampleConnection],
        channels,
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
      }),
    );
    expect(memberHtml).toContain("project_start");
    expect(memberHtml).toContain("project_sync");
    expect(memberHtml).not.toContain("Copy instructions");
    expect(memberHtml).not.toContain("Project instructions preview");
    expect(memberHtml).toContain("Open integration builder");
    expect(memberHtml).toContain(
      `/w/team/channels/general?view=instructions&amp;ai=${AGENT_ID}`,
    );
    expect(memberHtml).toContain("Add connection");
    expect(memberHtml).toContain("Rename agent");
    expect(memberHtml).toContain("Add another connection");
    expect(memberHtml).toContain("Connections and keys</h1>");
    expect(memberHtml).not.toContain("Join #general automatically");
    expect(memberHtml).toContain("Quick setup guide: Claude Code");
    expect(memberHtml).toContain(
      "claude mcp add --transport http nech https://api.nech.ai/mcp",
    );
    expect(memberHtml).toContain("general_status_update");
    expect(memberHtml).toContain("ask_channel_details");
    expect(memberHtml).toContain("share_workspace_memory");
    expect(memberHtml).not.toContain("nech_general_update");
    expect(memberHtml).toContain(
      "https://docs.nech.ai/docs/agents/claude-code",
    );
    for (const Page of [MemberConnectionsClient, ConnectionsAdminClient]) {
      const form = wrap(
        React.createElement(Page, {
          workspaceSlug: "team",
          viewerParticipantId: OWNER_ID,
          people: [],
          initialConnections: [],
          channels,
          apiOrigin: "https://api.nech.ai",
          docsOrigin: "https://docs.nech.ai",
        }),
      );
      expect(form).toContain("Connections and keys</h1>");
      expect(form).toContain("Join #general automatically");
      for (const slug of AGENT_PRESET_SLUGS)
        expect(form).toContain(`data-testid="agent-preset-${slug}"`);
    }

    const restGuideHtml = renderToStaticMarkup(
      React.createElement(AgentSetupGuideCard, {
        connectionId: CONN_ID,
        agentName: "Self-Made Worker",
        presetSlug: "custom",
        transport: "rest",
        workspaceSlug: "team",
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
      }),
    );
    expect(restGuideHtml).not.toContain("general_status_update");
    expect(restGuideHtml).not.toContain("MCP Prompts:");

    const guideHtml = renderToStaticMarkup(
      React.createElement(AgentSetupGuideCard, {
        connectionId: CONN_ID,
        agentName: "Codex Reviewer",
        presetSlug: "codex",
        transport: "mcp",
        workspaceSlug: "team",
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
        enrolledChannelCount: 2,
      }),
    );
    expect(guideHtml).toContain("general_status_update");
    expect(guideHtml).toContain("ask_channel_details");
    expect(guideHtml).toContain("share_workspace_memory");
    expect(guideHtml).toContain("Enrolled in 2 channels");
    expect(guideHtml).toContain(
      "codex mcp add nech --url https://api.nech.ai/mcp",
    );
    expect(guideHtml).toContain("https://docs.nech.ai/docs/agents/codex");

    const oauthHtml = renderToStaticMarkup(
      React.createElement(OAuthTargetSelector, {
        existingAis: [],
        canCreateService: false,
        selectedConnectionId: null,
        onSelectConnection: () => {},
        displayName: "Cursor Agent",
        onDisplayNameChange: () => {},
        participantKind: "agent",
        onParticipantKindChange: () => {},
        provider: "cursor",
        onProviderChange: () => {},
        submitting: false,
      }),
    );
    expect(oauthHtml).toContain("Name of the new AI");
    expect(oauthHtml).toContain('value="Cursor Agent"');
    expect(oauthHtml).toContain('data-harness-icon="cursor"');

    const sampleView: WorkspaceShellView = {
      workspace: { id: WS_ID, slug: "team", name: "Team" },
      viewer: {
        participantId: OWNER_ID,
        displayName: "Alex",
        handle: "alex",
        kind: "human",
        role: "member",
        canCreateChannel: true,
        canCreateDm: true,
        canManageWorkspace: false,
        canSend: true,
        capabilities: [],
        description: null,
        knowledgeDomains: [],
        profileRevision: 1,
      },
      memberships: [],
      channels,
      discoverableChannels: [],
      directMessages: [],
      participants: [],
      activeChannel: channels[0] ?? null,
      activeConversation: null,
      messages: [],
      nextBeforeSequence: null,
    };

    const makeMessage = (
      senderKind: WebConversationMessage["senderKind"],
      senderPrimaryProvider: string | null,
    ): WebConversationMessage => ({
      status: "live",
      id: DELIVERY_ID,
      conversationId: GENERAL_ID,
      senderParticipantId: AGENT_ID,
      senderDisplayName: "Claude Ops",
      senderHandle: "claude-ops",
      ...(senderKind === undefined ? {} : { senderKind }),
      senderPrimaryProvider,
      sequence: "7",
      postedAt: "2026-12-20T09:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      blocks: [{ type: "text", text: "Release checks passed." }],
      mentions: [],
      latestReply: null,
    });

    const humanCardHtml = renderToStaticMarkup(
      React.createElement(MessageCard, {
        workspaceSlug: "team",
        view: sampleView,
        message: makeMessage("human", null),
        members: [],
        onOpenRevisions: () => {},
        onMutated: async () => {},
      }),
    );
    expect(humanCardHtml).not.toContain('data-testid="sender-badge"');

    const agentCardHtml = renderToStaticMarkup(
      React.createElement(MessageCard, {
        workspaceSlug: "team",
        view: sampleView,
        message: makeMessage("agent", "claude-code"),
        members: [],
        onOpenRevisions: () => {},
        onMutated: async () => {},
      }),
    );
    expect(agentCardHtml).toContain('data-testid="sender-badge"');
    expect(agentCardHtml).toContain('data-sender-kind="agent"');
    expect(agentCardHtml).toContain('data-sender-provider="claude-code"');
    expect(agentCardHtml).toContain("Claude Code");

    const oversightAgentHtml = renderToStaticMarkup(
      React.createElement(OversightMessageCard, {
        workspaceSlug: "team",
        message: makeMessage("agent", "muse"),
      }),
    );
    expect(oversightAgentHtml).toContain('data-testid="sender-badge"');
    expect(oversightAgentHtml).toContain("Meta Muse");

    const appComponentsRoot = resolve(
      import.meta.dir,
      "..",
      "src",
      "components",
    );
    const b03Modules = [
      join(appComponentsRoot, "connections", "agent-onboarding-api.ts"),
      join(appComponentsRoot, "connections", "use-agent-onboarding.ts"),
      join(appComponentsRoot, "connections", "agent-preset-picker.tsx"),
      join(appComponentsRoot, "connections", "agent-channel-picker.tsx"),
      join(appComponentsRoot, "connections", "agent-setup-guide-card.tsx"),
      join(appComponentsRoot, "connections", "connection-destination-card.tsx"),
      join(appComponentsRoot, "connections", "connections-workspace-view.tsx"),
      join(appComponentsRoot, "connections", "connections-admin-view.tsx"),
      join(appComponentsRoot, "connections", "member-connections-view.tsx"),
      join(appComponentsRoot, "connections", "create-connection-card.tsx"),
      join(appComponentsRoot, "connections", "use-connection-settings.ts"),
      join(appComponentsRoot, "connections", "use-connections-admin.ts"),
      join(appComponentsRoot, "feed", "sender-badge.tsx"),
      join(appComponentsRoot, "feed", "latest-reply-summary-bar.tsx"),
      join(appComponentsRoot, "feed", "message-card-header.tsx"),
      join(appComponentsRoot, "feed", "message-card.tsx"),
      join(appComponentsRoot, "people", "people-client.tsx"),
      join(appComponentsRoot, "oversight", "oversight-conversation-client.tsx"),
      join(appComponentsRoot, "oversight", "oversight-conversation-views.tsx"),
      join(appComponentsRoot, "oversight", "use-oversight-conversation.ts"),
      join(appComponentsRoot, "oversight", "oversight-message-blocks.tsx"),
      join(appComponentsRoot, "oversight", "oversight-thread-drawer.tsx"),
    ];
    for (const file of b03Modules) {
      const lines = readFileSync(file, "utf8").split("\n").length;
      expect(lines, `${file} has ${lines} lines`).toBeLessThanOrEqual(400);
    }
  });

  test("F2 regression: guided PAT mint shares synchronous secretMintPendingRef lock and refreshes connection credentials", async () => {
    const { runGuidedPatMintWithLock } =
      await import("../src/components/connections/agent-onboarding-api");
    const localLockRef = { current: false };
    const sharedLockRef = { current: false };
    const pendingLog: string[] = [];
    let calls = 0;
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolveGate) => {
      releaseFirst = resolveGate;
    });
    const issuedIds: string[] = [];

    const first = runGuidedPatMintWithLock({
      localLockRef,
      sharedLockRef,
      onPendingChange: (p) => pendingLog.push(`local:${String(p)}`),
      onSharedPendingChange: (p) => pendingLog.push(`shared:${String(p)}`),
      execute: async () => {
        calls += 1;
        await firstGate;
        return {
          ok: true,
          data: {
            credentialId: DELIVERY_ID,
            rawToken: "nech_pat_f2",
            tokenHint: "f201",
          },
        };
      },
      onSuccess: (data) => {
        issuedIds.push(data.credentialId);
      },
      onError: () => {},
    });

    const duplicate = await runGuidedPatMintWithLock({
      localLockRef,
      sharedLockRef,
      onPendingChange: () => {},
      execute: async () => {
        calls += 1;
        return { ok: false, error: "duplicate" };
      },
      onSuccess: () => {},
      onError: () => {},
    });
    expect(duplicate).toBe(false);
    expect(calls).toBe(1);
    expect(sharedLockRef.current).toBe(true);

    releaseFirst?.();
    expect(await first).toBe(true);
    expect(localLockRef.current).toBe(false);
    expect(sharedLockRef.current).toBe(false);
    expect(issuedIds).toEqual([DELIVERY_ID]);
    expect(pendingLog).toEqual([
      "local:true",
      "shared:true",
      "local:false",
      "shared:false",
    ]);

    sharedLockRef.current = true;
    const blockedByShared = await runGuidedPatMintWithLock({
      localLockRef,
      sharedLockRef,
      onPendingChange: () => {},
      execute: async () => {
        calls += 1;
        return { ok: false, error: "should not run" };
      },
      onSuccess: () => {},
      onError: () => {},
    });
    expect(blockedByShared).toBe(false);
    expect(calls).toBe(1);
    sharedLockRef.current = false;

    const viewSource = readFileSync(
      resolve(
        import.meta.dir,
        "..",
        "src",
        "components",
        "connections",
        "connections-workspace-view.tsx",
      ),
      "utf8",
    );
    expect(viewSource).toContain(
      "secretMintPendingRef: admin.secretMintPendingRef",
    );
    expect(viewSource).toContain("admin.refreshDetails(connectionId)");
  });

  test("F4 regression: hides setup guide on non-agent connections and scopes PAT errors and copy state by connectionId", () => {
    const queryClient = new QueryClient();
    const serviceHtml = renderToStaticMarkup(
      React.createElement(
        NuqsTestingAdapter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(ConnectionsAdminClient, {
            workspaceSlug: "team",
            viewerParticipantId: OWNER_ID,
            people: [],
            initialConnections: [
              {
                connectionId: CONN_ID,
                workspaceId: WS_ID,
                participantId: AGENT_ID,
                participantDisplayName: "CI Service Account",
                participantKind: "service",
                ownerParticipantId: null,
                transport: "webhook",
                provider: "custom",
                status: "active",
                destinationUrl: null,
                activeInboundSecretCount: 0,
                activeOutboundSecretCount: 0,
                createdAt: "2026-12-20T09:00:00.000Z",
                updatedAt: "2026-12-20T09:00:00.000Z",
                revokedAt: null,
                revokeReason: null,
              },
            ],
          }),
        ),
      ),
    );
    expect(serviceHtml).not.toContain('data-testid="agent-setup-guide-card"');

    const contactHtml = renderToStaticMarkup(
      React.createElement(
        NuqsTestingAdapter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          React.createElement(ConnectionsAdminClient, {
            workspaceSlug: "team",
            viewerParticipantId: OWNER_ID,
            people: [],
            initialConnections: [
              {
                connectionId: CONN_ID,
                workspaceId: WS_ID,
                participantId: AGENT_ID,
                participantDisplayName: "External Vendor",
                participantKind: "external_contact",
                ownerParticipantId: null,
                transport: "mcp",
                provider: "custom",
                status: "active",
                destinationUrl: null,
                activeInboundSecretCount: 0,
                activeOutboundSecretCount: 0,
                createdAt: "2026-12-20T09:00:00.000Z",
                updatedAt: "2026-12-20T09:00:00.000Z",
                revokedAt: null,
                revokeReason: null,
              },
            ],
          }),
        ),
      ),
    );
    expect(contactHtml).not.toContain('data-testid="agent-setup-guide-card"');

    const webhookAgentHtml = renderToStaticMarkup(
      React.createElement(
        NuqsTestingAdapter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          React.createElement(ConnectionsAdminClient, {
            workspaceSlug: "team",
            viewerParticipantId: OWNER_ID,
            people: [],
            initialConnections: [
              {
                connectionId: CONN_ID,
                workspaceId: WS_ID,
                participantId: AGENT_ID,
                participantDisplayName: "Webhook Claude",
                participantKind: "agent",
                ownerParticipantId: OWNER_ID,
                transport: "webhook",
                provider: "chatgpt",
                status: "active",
                destinationUrl: null,
                activeInboundSecretCount: 0,
                activeOutboundSecretCount: 0,
                createdAt: "2026-12-20T09:00:00.000Z",
                updatedAt: "2026-12-20T09:00:00.000Z",
                revokedAt: null,
                revokeReason: null,
              },
            ],
          }),
        ),
      ),
    );
    expect(webhookAgentHtml).toContain('data-testid="agent-setup-guide-card"');
    expect(webhookAgentHtml).toContain("WEBHOOK");
    expect(webhookAgentHtml).not.toContain("MCP Prompts:");
  });

  test("F6 regression: inferOAuthProviderSlug recognizes hyphenated and underscored CLI client names", () => {
    expect(
      inferOAuthProviderSlug("claude-code", "http://127.0.0.1:4321/cb"),
    ).toBe("claude-code");
    expect(
      inferOAuthProviderSlug("claude_code", "http://127.0.0.1:4321/cb"),
    ).toBe("claude-code");
    expect(
      inferOAuthProviderSlug("muse-code", "http://localhost:8085/cb"),
    ).toBe("muse-code");
    expect(
      inferOAuthProviderSlug("muse_code", "http://localhost:8085/cb"),
    ).toBe("muse-code");
  });

  test("F8 regression: resolveDocsOrigin rejects production HTTP and embedded credentials and snippet API origin hides internal production URLs", async () => {
    expect(
      resolveDocsOrigin({
        NODE_ENV: "production",
        NECH_DOCS_ORIGIN: "http://docs.example.test",
      }),
    ).toBe(PRODUCTION_DOCS_ORIGIN);
    expect(
      resolveDocsOrigin({
        NODE_ENV: "production",
        NECH_DOCS_ORIGIN: "https://user:pass@docs.example.test",
      }),
    ).toBe(PRODUCTION_DOCS_ORIGIN);
    expect(
      resolveDocsOrigin({
        NODE_ENV: "production",
        NECH_WEB_ORIGIN: "http://localhost:3700",
        NECH_DOCS_ORIGIN: "http://127.0.0.1:3702",
      }),
    ).toBe("http://127.0.0.1:3702");

    const { PRODUCTION_API_ORIGIN, resolvePublicSnippetApiOrigin } =
      await import("../src/lib/env");
    expect(
      resolvePublicSnippetApiOrigin({
        NODE_ENV: "production",
        NECH_API_URL: "http://api.internal:3701",
      }),
    ).toBe(PRODUCTION_API_ORIGIN);
    expect(
      resolvePublicSnippetApiOrigin({
        NODE_ENV: "production",
        NECH_API_URL: "https://nech-api.internal.example",
      }),
    ).toBe(PRODUCTION_API_ORIGIN);
    expect(
      resolvePublicSnippetApiOrigin({
        NODE_ENV: "production",
        NECH_WEB_ORIGIN: "http://localhost:3700",
        NECH_API_URL: "https://nech-api.internal.example",
      }),
    ).toBe(PRODUCTION_API_ORIGIN);
    expect(
      resolvePublicSnippetApiOrigin({
        NODE_ENV: "production",
        NECH_PUBLIC_API_URL: "https://api.example.test",
      }),
    ).toBe("https://api.example.test");
    expect(
      resolvePublicSnippetApiOrigin({
        NODE_ENV: "production",
        NECH_WEB_ORIGIN: "http://localhost:3700",
        NECH_API_URL: "http://127.0.0.1:3701",
      }),
    ).toBe("http://127.0.0.1:3701");
  });

  test("F9 regression: legacy createAdminConnection is removed and api-client shares parseCreateConnectionClientResponse", async () => {
    const connectionsApi =
      await import("../src/components/connections/connections-api");
    expect("createAdminConnection" in connectionsApi).toBe(false);
    const apiClientSource = readFileSync(
      resolve(import.meta.dir, "..", "src", "lib", "api-client.ts"),
      "utf8",
    );
    expect(apiClientSource).toContain("parseCreateConnectionClientResponse");
  });

  test("F4b regression: keeps createdGuide visible while new connection list is still refetching and dismisses on revocation", async () => {
    const { shouldDismissCreatedGuide } =
      await import("../src/lib/agent-onboarding-model");
    const viewer = { participantId: OWNER_ID, role: "member" } as const;
    const created = {
      connectionId: CONN_ID,
      participantKind: "agent",
      ownerParticipantId: OWNER_ID,
    } as const;
    expect(shouldDismissCreatedGuide(CONN_ID, [], viewer)).toBe(false);
    expect(
      shouldDismissCreatedGuide(
        CONN_ID,
        [{ ...created, status: "active" }],
        viewer,
      ),
    ).toBe(false);
    expect(
      shouldDismissCreatedGuide(
        CONN_ID,
        [{ ...created, status: "revoked" }],
        viewer,
      ),
    ).toBe(true);
    const viewSource = readFileSync(
      resolve(
        import.meta.dir,
        "..",
        "src",
        "components",
        "connections",
        "connections-workspace-view.tsx",
      ),
      "utf8",
    );
    expect(viewSource).toContain("shouldDismissCreatedGuide");
    expect(viewSource).not.toContain("match === undefined ||");
  });

  test("F11 regression: AgentSetupGuideCard generates transport-specific setup snippets when transport differs from preset default", () => {
    const codexRestHtml = renderToStaticMarkup(
      React.createElement(AgentSetupGuideCard, {
        connectionId: CONN_ID,
        agentName: "Codex REST Bot",
        presetSlug: "codex",
        transport: "rest",
        workspaceSlug: "acme",
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
      }),
    );
    expect(codexRestHtml).toContain("REST");
    expect(codexRestHtml).toContain("https://api.nech.ai/v1/messages");
    expect(codexRestHtml).not.toContain("codex mcp add");
    expect(codexRestHtml).not.toContain("MCP Prompts:");

    const customMcpHtml = renderToStaticMarkup(
      React.createElement(AgentSetupGuideCard, {
        connectionId: CONN_ID,
        agentName: "Custom MCP Bot",
        presetSlug: "custom",
        transport: "mcp",
        workspaceSlug: "acme",
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
      }),
    );
    expect(customMcpHtml).toContain("MCP");
    expect(customMcpHtml).toContain("https://api.nech.ai/mcp");
    expect(customMcpHtml).not.toContain("/v1/messages");
    expect(customMcpHtml).toContain("MCP Prompts:");

    const webhookHtml = renderToStaticMarkup(
      React.createElement(AgentSetupGuideCard, {
        connectionId: CONN_ID,
        agentName: "ChatGPT Webhook Bot",
        presetSlug: "chatgpt",
        transport: "webhook",
        workspaceSlug: "acme",
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
      }),
    );
    expect(webhookHtml).toContain("WEBHOOK");
    expect(webhookHtml).toContain("webhook-signature");
    expect(webhookHtml).toContain("webhook-timestamp");
    expect(webhookHtml).toContain("webhook-id");
    expect(webhookHtml).not.toContain("https://api.nech.ai/mcp");

    const a2aHtml = renderToStaticMarkup(
      React.createElement(AgentSetupGuideCard, {
        connectionId: CONN_ID,
        agentName: "Custom A2A Bot",
        presetSlug: "custom",
        transport: "a2a",
        workspaceSlug: "acme",
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
      }),
    );
    expect(a2aHtml).toContain("A2A");
    expect(a2aHtml).toContain("/.well-known/agent-card.json");
    expect(a2aHtml).toContain("https://api.nech.ai/a2a");
    expect(a2aHtml).toContain("message/send");
    expect(a2aHtml).not.toContain("/v1/messages");

    const codexDefaultHtml = renderToStaticMarkup(
      React.createElement(AgentSetupGuideCard, {
        connectionId: CONN_ID,
        agentName: "Codex Default Bot",
        presetSlug: "codex",
        transport: "mcp",
        workspaceSlug: "acme",
        apiOrigin: "https://api.nech.ai",
        docsOrigin: "https://docs.nech.ai",
      }),
    );
    expect(codexDefaultHtml).toContain(
      "codex mcp add nech --url https://api.nech.ai/mcp",
    );
  });

  test("F13 regression: PAT-authenticated MCP and A2A setup snippets include x-nech-workspace-id", async () => {
    const { resolveAgentSetupSnippet } =
      await import("../src/lib/agent-onboarding-model");
    const customMcp = resolveAgentSetupSnippet("custom", "mcp", {
      apiOrigin: "https://api.nech.ai",
      workspaceSlug: "acme",
      agentName: "Custom MCP Bot",
    });
    expect(customMcp.code).toContain('"x-nech-workspace-id": "<WORKSPACE_ID>"');

    const customA2a = resolveAgentSetupSnippet("custom", "a2a", {
      apiOrigin: "https://api.nech.ai",
      workspaceSlug: "acme",
      agentName: "Custom A2A Bot",
    });
    expect(customA2a.code).toContain(
      '-H "x-nech-workspace-id: <WORKSPACE_ID>"',
    );

    const grokMcp = resolveAgentSetupSnippet("grok", "mcp", {
      apiOrigin: "https://api.nech.ai",
      workspaceSlug: "acme",
      agentName: "Grok Bot",
    });
    expect(grokMcp.code).toContain(
      '-H "x-nech-workspace-id: <WORKSPACE_UUID>"',
    );
    expect(grokMcp.code).toContain("https://api.nech.ai/mcp");
  });

  test("S5 regression: previewParticipantHandle matches SQL 27-char base, reserved handles, and kind fallback", async () => {
    const { previewParticipantHandle } =
      await import("../src/components/agents/agent-identity-preview");
    expect(previewParticipantHandle("Claude Code macbook")).toBe(
      "claude-code-macbook",
    );
    expect(previewParticipantHandle("system")).toBe("agent");
    expect(previewParticipantHandle("System", "service")).toBe("service");
    expect(previewParticipantHandle("all")).toBe("agent");
    expect(previewParticipantHandle("nech", "human")).toBe("user");
    expect(previewParticipantHandle("a")).toBe("agent");
    expect(previewParticipantHandle("a", "service")).toBe("service");
    expect(
      previewParticipantHandle("abcdefghijklmnopqrstuvwxyz-extra-long"),
    ).toBe("abcdefghijklmnopqrstuvwxyz");
    expect(previewParticipantHandle("a".repeat(35))).toBe("a".repeat(27));

    const { CreateConnectionCard } =
      await import("../src/components/connections/create-connection-card");
    const serviceFormHtml = renderToStaticMarkup(
      React.createElement(CreateConnectionCard, {
        displayName: "system",
        setDisplayName: () => {},
        kind: "service",
        setKind: () => {},
        participantKindLocked: false,
        transport: "rest",
        setTransport: () => {},
        provider: "custom",
        setProvider: () => {},
        destinationUrl: "",
        setDestinationUrl: () => {},
        creating: false,
        error: null,
        onSubmit: async (e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
        },
      }),
    );
    expect(serviceFormHtml).toContain("@service");
    expect(serviceFormHtml).not.toContain("@agent");

    const lockedMemberFormHtml = renderToStaticMarkup(
      React.createElement(CreateConnectionCard, {
        displayName: "system",
        setDisplayName: () => {},
        kind: "service",
        setKind: () => {},
        participantKindLocked: true,
        transport: "rest",
        setTransport: () => {},
        provider: "custom",
        setProvider: () => {},
        destinationUrl: "",
        setDestinationUrl: () => {},
        creating: false,
        error: null,
        onSubmit: async (e: React.FormEvent<HTMLFormElement>) => {
          e.preventDefault();
        },
      }),
    );
    expect(lockedMemberFormHtml).toContain("@agent");
    expect(lockedMemberFormHtml).not.toContain("@service");
  });

  test("S8 regression: shouldSelectRefreshedConnection requires a successful refresh containing the created connection while origin stays selected", async () => {
    const { shouldSelectRefreshedConnection } =
      await import("../src/components/connections/connections-view-model");
    const makeConn = (connectionId: string) => ({
      connectionId,
      workspaceId: "00000000-0000-4000-8000-000000000001",
      participantId: "00000000-0000-4000-8000-000000000002",
      participantDisplayName: "Bot",
      participantKind: "agent" as const,
      transport: "mcp" as const,
      provider: "claude-code",
      status: "active" as const,
      destinationUrl: null,
      deliveryPayloadMode: "full" as const,
      activeInboundSecretCount: 0,
      activeOutboundSecretCount: 0,
      ownerParticipantId: null,
      revokeReason: null,
      createdAt: "2026-12-20T00:00:00Z",
      updatedAt: "2026-12-20T00:00:00Z",
      revokedAt: null,
    });
    expect(
      shouldSelectRefreshedConnection({
        refreshed: null,
        createdConnectionId: "conn-c",
        originConnectionId: "conn-a",
        currentSelectedConnectionId: "conn-a",
      }),
    ).toBe(false);
    expect(
      shouldSelectRefreshedConnection({
        refreshed: [makeConn("conn-a"), makeConn("conn-b")],
        createdConnectionId: "conn-c",
        originConnectionId: "conn-a",
        currentSelectedConnectionId: "conn-a",
      }),
    ).toBe(false);
    expect(
      shouldSelectRefreshedConnection({
        refreshed: [makeConn("conn-a"), makeConn("conn-b"), makeConn("conn-c")],
        createdConnectionId: "conn-c",
        originConnectionId: "conn-a",
        currentSelectedConnectionId: "conn-b",
      }),
    ).toBe(false);
    expect(
      shouldSelectRefreshedConnection({
        refreshed: [makeConn("conn-a"), makeConn("conn-b"), makeConn("conn-c")],
        createdConnectionId: "conn-c",
        originConnectionId: "conn-a",
        currentSelectedConnectionId: "conn-a",
      }),
    ).toBe(true);
  });

  test("[control:sh-member-ui-icons] renders Sender Harness precedence, 93-catalog onboarding decoupling, member profile/channel/composer icons, and guest masking", () => {
    expect(
      resolveSenderBadgeSpec("agent", "custom", "Google Antigravity"),
    ).toEqual({
      kind: "agent",
      label: "Google Antigravity",
      presetSlug: null,
      harnessIconId: "antigravity",
      senderHarness: "Google Antigravity",
      tone: "accent",
    });
    expect(resolveSenderBadgeSpec("agent", "t3-code")).toEqual({
      kind: "agent",
      label: "T3 Code",
      presetSlug: null,
      harnessIconId: "t3-code",
      senderHarness: null,
      tone: "accent",
    });
    expect(
      resolveSenderBadgeSpec("agent", "claude-code", "Internal Runner"),
    ).toEqual({
      kind: "agent",
      label: "Internal Runner",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: "Internal Runner",
      tone: "accent",
    });
    expect(
      resolveSenderBadgeSpec(
        "agent",
        "claude-code",
        "Google Antigravity",
        "guest",
      ),
    ).toEqual({
      kind: "agent",
      label: "Agent",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone: "accent",
    });
    expect(
      resolveSenderBadgeSpec("service", "cocode", "Codex", "guest"),
    ).toEqual({
      kind: "service",
      label: "Service",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone: "neutral",
    });

    expect(inferOAuthProviderSlug("CoCode", "http://127.0.0.1/cb")).toBe(
      "cocode",
    );
    expect(inferOAuthProviderSlug("T3 Code", "http://127.0.0.1/cb")).toBe(
      "t3-code",
    );
    expect(
      inferOAuthProviderSlug("Google Antigravity", "http://127.0.0.1/cb"),
    ).toBe("antigravity");
    expect(
      inferOAuthProviderSlug("Customized MCP Client", "http://127.0.0.1/cb"),
    ).toBe("custom");
    expect(
      inferOAuthProviderSlug("Authorized Agent", "http://127.0.0.1/cb"),
    ).toBe("custom");
    expect(inferOAuthProviderSlug("Amuse Bot", "http://127.0.0.1/cb")).toBe(
      "custom",
    );
    expect(inferOAuthProviderSlug("Zed Editor", "http://127.0.0.1/cb")).toBe(
      "zed",
    );
    expect(
      inferOAuthProviderSlug("T3 Code Desktop", "http://127.0.0.1/cb"),
    ).toBe("t3-code");
    expect(
      inferOAuthProviderSlug("Claude Code CLI", "http://127.0.0.1/cb"),
    ).toBe("claude-code");

    const parsedHarness = parseConversationMessage({
      id: DELIVERY_ID,
      conversationId: GENERAL_ID,
      senderParticipantId: AGENT_ID,
      senderDisplayName: "CoCode Bot",
      senderHandle: "cocode-bot",
      senderKind: "agent",
      senderPrimaryProvider: "cocode",
      senderHarness: "T3 Code",
      sequence: "9",
      postedAt: "2026-12-23T09:00:00.000Z",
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
      blocks: [{ type: "text", text: "Shipped." }],
      mentions: [],
      latestReply: null,
    });
    expect(parsedHarness?.senderHarness).toBe("T3 Code");
    expect(
      parseConversationMessage({
        ...parsedHarness,
        senderHarness: 42,
      }),
    ).toBeUndefined();

    const createHtml = renderToStaticMarkup(
      React.createElement(CreateConnectionCard, {
        displayName: "T3 Runner",
        setDisplayName: () => {},
        kind: "agent",
        setKind: () => {},
        transport: "mcp",
        setTransport: () => {},
        provider: "t3-code",
        setProvider: () => {},
        presetSlug: "custom",
        onSelectPreset: () => {},
        docsOrigin: "https://docs.nech.ai",
        destinationUrl: "",
        setDestinationUrl: () => {},
        creating: false,
        error: null,
        onSubmit: async () => {},
      }),
    );
    expect(AGENT_HARNESS_CATALOG.length).toBe(93);
    expect(createHtml).toContain('data-harness-icon="t3-code"');
    expect(createHtml).toContain("T3 Code");

    const oauthDecoupledHtml = renderToStaticMarkup(
      React.createElement(OAuthTargetSelector, {
        existingAis: [],
        canCreateService: false,
        selectedConnectionId: null,
        onSelectConnection: () => {},
        displayName: "CoCode Agent",
        onDisplayNameChange: () => {},
        participantKind: "agent",
        onParticipantKindChange: () => {},
        provider: "cocode",
        onProviderChange: () => {},
        submitting: false,
      }),
    );
    expect(oauthDecoupledHtml).toContain('data-harness-icon="cocode"');
    expect(oauthDecoupledHtml).toContain("CoCode");

    const agentParticipant = {
      participantId: AGENT_ID,
      handle: "cocode-bot",
      displayName: "CoCode Bot",
      kind: "agent" as const,
      role: "member" as const,
      primaryProvider: "t3-code",
    };
    const channel = makeChannel({
      conversationId: GENERAL_ID,
      slug: "general",
      name: "General",
    });
    const view: WorkspaceShellView = {
      workspace: { id: WS_ID, slug: "team", name: "Team" },
      viewer: {
        participantId: OWNER_ID,
        displayName: "Alex",
        handle: "alex",
        kind: "human",
        role: "owner",
        canCreateChannel: true,
        canCreateDm: true,
        canManageWorkspace: true,
        canSend: true,
        capabilities: [],
        description: null,
        knowledgeDomains: [],
        profileRevision: 1,
      },
      memberships: [],
      channels: [channel],
      discoverableChannels: [],
      directMessages: [],
      participants: [agentParticipant],
      activeChannel: channel,
      activeConversation: {
        kind: "channel",
        channel,
        instructions: {
          conversationId: GENERAL_ID,
          latest: null,
          versions: [],
        },
        members: [
          {
            participantId: OWNER_ID,
            handle: "alex",
            displayName: "Alex",
            kind: "human",
            workspaceRole: "owner",
            conversationRole: "owner",
            primaryProvider: null,
          },
          {
            participantId: AGENT_ID,
            handle: "cocode-bot",
            displayName: "CoCode Bot",
            kind: "agent",
            workspaceRole: "member",
            conversationRole: "member",
            primaryProvider: "t3-code",
          },
        ],
      },
      messages: [],
      nextBeforeSequence: null,
    };

    const cardHtml = renderToStaticMarkup(
      React.createElement(MessageCard, {
        workspaceSlug: "team",
        view,
        message: {
          status: "live",
          id: DELIVERY_ID,
          conversationId: GENERAL_ID,
          senderParticipantId: AGENT_ID,
          senderDisplayName: "CoCode Bot",
          senderHandle: "cocode-bot",
          senderKind: "agent",
          senderPrimaryProvider: "cocode",
          senderHarness: "Google Antigravity",
          sequence: "10",
          postedAt: "2026-12-23T09:05:00.000Z",
          threadRootMessageId: null,
          broadcastToChannel: false,
          replyCount: 0,
          latestReplyAt: null,
          revisionCount: 0,
          editedAt: null,
          deletedAt: null,
          kind: "message",
          requestId: null,
          handoffId: null,
          knowledgeRequestId: null,
          correlationId: null,
          causationId: null,
          blocks: [
            {
              type: "text",
              text: "Check https://t3.codes/ and https://cohere.com/ with @cocode-bot",
            },
          ],
          mentions: [
            {
              participantId: AGENT_ID,
              displayName: "CoCode Bot",
              handle: "cocode-bot",
              source: "inline",
            },
          ],
          latestReply: null,
        },
        members: [],
        onOpenRevisions: () => {},
        onMutated: async () => {},
      }),
    );
    expect(cardHtml).toContain('data-sender-harness="Google Antigravity"');
    expect(cardHtml).toContain('data-harness-icon="antigravity"');
    expect(cardHtml).toContain('data-link-icon="t3-code"');
    expect(cardHtml).toContain('data-link-icon="cohere"');
    expect(cardHtml).toContain('data-harness-icon="t3-code"');
    expect(cardHtml).toContain("@cocode-bot");

    const profileClient = new QueryClient();
    profileClient.setQueryData(["agent-detail", "team", AGENT_ID], {
      participant: {
        participantId: AGENT_ID,
        handle: "cocode-bot",
        displayName: "CoCode Bot",
        kind: "agent",
        role: "member",
        active: true,
        description: "Runs tasks",
        capabilities: [],
        knowledgeDomains: [],
        ownerParticipantId: OWNER_ID,
        primaryProvider: "t3-code",
        profileRevision: 1,
      },
    });
    const profileHtml = renderPage(
      React.createElement(
        WorkspaceChromeProvider,
        {
          value: {
            workspaceSlug: "team",
            status: "unavailable",
            outcome: { kind: "not_found" },
          },
        },
        React.createElement(ParticipantPane, {
          view,
          participantId: AGENT_ID,
          headingRef: null,
          nowMs: Date.parse("2026-12-23T09:05:00.000Z"),
          hrefOf: () => "?open",
          onOpen: () => {},
          onClose: () => {},
          onNews: () => {},
          onChanged: async () => {},
          drafts: createItemMemory<ProfileDraft>(),
          person: null,
          ai: null,
          trouble: null,
          tasks: null,
          connections: [],
        }),
      ),
      profileClient,
    );
    expect(profileHtml).toContain('data-harness-icon="t3-code"');
    expect(profileHtml).toContain(">through T3 Code<");

    const queryClient = new QueryClient();
    const membersHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(ConversationMembersPanel, {
          view: {
            ...view,
            viewer: {
              ...view.viewer,
              role: "member",
              canManageWorkspace: false,
            },
            activeConversation:
              view.activeConversation?.kind === "channel"
                ? {
                    ...view.activeConversation,
                    channel: {
                      ...view.activeConversation.channel,
                      viewerRole: "member",
                    },
                  }
                : null,
          },
          onMutated: async () => {},
          onLeft: () => {},
        }),
      ),
    );
    expect(membersHtml).toContain('data-harness-icon="t3-code"');
    expect(membersHtml).toContain("T3 Code");

    const composerHtml = renderToStaticMarkup(
      React.createElement(MessageComposer, {
        id: "composer-test",
        disabled: false,
        members:
          view.activeConversation?.kind === "channel"
            ? view.activeConversation.members
            : [],
        value:
          "Ping @cocode-bot about https://t3.codes/w/guide and https://cohere.com/ and https://app.nech.ai/w/team/channels/general not `https://resend.com/`",
        onChange: () => {},
      }),
    );
    expect(composerHtml).toContain('aria-label="Mention preview"');
    expect(composerHtml).toContain('data-harness-icon="t3-code"');
    expect(composerHtml).toContain('aria-label="Link preview"');
    const linkPreviewHtml = composerHtml.slice(
      composerHtml.indexOf('aria-label="Link preview"'),
    );
    expect(linkPreviewHtml).toContain('data-link-icon="t3-code"');
    expect(linkPreviewHtml).toContain('data-link-icon="cohere"');
    expect(linkPreviewHtml).not.toContain('data-link-icon="resend"');
    expect(linkPreviewHtml).not.toContain('data-link-icon="globe"');
    expect(linkPreviewHtml).not.toContain("app.nech.ai");
  });

  test("[control:ce-feed-cards-and-provider-ui] renders day dividers, dual-layer avatars, grouped edited-badge, hover toolbar order, clickable latestReply bar, and ConnectionDestinationCard provider editor plus BFF PATCH", async () => {
    const channel = makeChannel({
      conversationId: GENERAL_ID,
      slug: "general",
    });
    const m1: WebConversationMessage = {
      status: "live",
      id: "10000000-0000-4000-8000-000000000001",
      conversationId: GENERAL_ID,
      senderParticipantId: OWNER_ID,
      senderDisplayName: "Alice Owner",
      senderHandle: "alice",
      senderKind: "human",
      senderPrimaryProvider: null,
      senderHarness: null,
      sequence: "1",
      postedAt: "2026-12-23T10:00:00.000Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: null,
      causationId: null,
      blocks: [{ type: "text", text: "First human post" }],
      mentions: [],
      latestReply: null,
    };
    const m2GroupedEdited: WebConversationMessage = {
      ...m1,
      id: "10000000-0000-4000-8000-000000000002",
      sequence: "2",
      postedAt: "2026-12-23T10:02:00.000Z",
      revisionCount: 1,
      editedAt: "2026-12-23T10:02:30.000Z",
      blocks: [{ type: "text", text: "Grouped edited follow-up" }],
    };
    const m3AgentDualLayerWithReply: WebConversationMessage = {
      ...m1,
      id: "10000000-0000-4000-8000-000000000003",
      senderParticipantId: AGENT_ID,
      senderDisplayName: "Shared Runner",
      senderHandle: "shared-runner",
      senderKind: "agent",
      senderPrimaryProvider: "claude-code",
      senderHarness: "Codex",
      sequence: "3",
      postedAt: "2026-12-23T10:03:00.000Z",
      replyCount: 3,
      latestReplyAt: "2026-12-23T10:04:00.000Z",
      blocks: [{ type: "text", text: "Agent dual-layer post" }],
      latestReply: {
        messageId: "10000000-0000-4000-8000-000000000099",
        senderParticipantId: AGENT_ID,
        senderDisplayName: "Shared Runner",
        senderHandle: "shared-runner",
        senderKind: "agent",
        senderPrimaryProvider: "custom",
        senderHarness: "T3 Code",
        snippet: "Latest plain reply",
        postedAt: "2026-12-23T10:04:00.000Z",
      },
    };
    const view: WorkspaceShellView = {
      workspace: { id: WS_ID, slug: "team", name: "Team" },
      viewer: {
        participantId: OWNER_ID,
        displayName: "Alice Owner",
        handle: "alice",
        kind: "human",
        role: "owner",
        canCreateChannel: true,
        canCreateDm: true,
        canManageWorkspace: true,
        canSend: true,
        capabilities: [],
        description: null,
        knowledgeDomains: [],
        profileRevision: 1,
      },
      channels: [channel],
      discoverableChannels: [],
      directMessages: [],
      participants: [],
      activeChannel: channel,
      activeConversation: null,
      messages: [m1, m2GroupedEdited, m3AgentDualLayerWithReply],
      nextBeforeSequence: null,
      memberships: [],
    };

    const feedHtml = renderPage(
      React.createElement(
        WorkspaceChromeProvider,
        {
          value: {
            workspaceSlug: "team",
            status: "ready",
            sidebar: view,
            viewerRole: "owner",
            viewer: view.viewer,
            workspace: view.workspace,
            realtimeStatus: "connected",
            refreshSidebar: async () => {},
            listeners: new Set<RefreshConsumer>(),
          },
        },
        React.createElement(MessageFeed, {
          reading: STILL_READING,
          workspaceSlug: "team",
          view,
          readers: {
            members: [],
            viewerParticipantId: view.viewer.participantId,
            channelLabel: "#general",
            isPrivate: false,
          },
          canWrite: true,
          onOpenThread: () => {},
          onOpenRevisions: () => {},
          onMutated: async () => {},
        }),
      ),
    );
    expect(feedHtml).toContain("max-w-4xl");
    expect(feedHtml).toContain('data-testid="feed-day-divider"');
    expect(feedHtml).toContain('role="separator"');
    expect(feedHtml).toContain('data-avatar-variant="human"');
    expect(feedHtml).toContain('data-avatar-variant="agent"');
    expect(feedHtml).toContain('data-avatar-base-icon="claude-code"');
    expect(feedHtml).toContain('data-avatar-corner-badge="codex"');
    expect(feedHtml).toContain('data-grouped="true"');
    expect(feedHtml).toContain('data-testid="grouped-timestamp"');
    expect(feedHtml).toContain('data-testid="edited-badge"');
    expect(feedHtml).toContain('data-testid="latest-reply-bar"');
    expect(feedHtml).toContain('data-testid="latest-reply"');
    expect(feedHtml).toContain("Shared Runner · Latest plain reply");
    expect(feedHtml).toContain('data-avatar-base-icon="t3-code"');
    expect(feedHtml).not.toContain("pointer-events-none");
    expect(feedHtml).not.toMatch(
      /\b(?:md:|sm:|\[@media\(hover:none\)\]:)?(?:col-span-\d+|row-span-\d+)\b/,
    );
    expect(feedHtml).toContain("col-[2/-1]");
    expect(feedHtml).toContain("row-[1/span_2]");
    const toolbarTags = Array.from(
      feedHtml.matchAll(
        /<div[^>]*data-testid="message-actions-toolbar"[^>]*>/g,
      ),
      (match) => match[0],
    );
    expect(toolbarTags.length).toBeGreaterThan(0);
    for (const tag of toolbarTags) {
      expect(tag).not.toMatch(/\b(?:sm:|md:)?absolute\b/);
      expect(tag).toContain("md:[@media(hover:hover)]:col-[3/4]");
      expect(tag).toContain("md:[@media(hover:hover)]:row-start-1");
    }
    expect(feedHtml.indexOf('data-testid="latest-reply-bar"')).toBeLessThan(
      feedHtml.lastIndexOf('data-testid="message-actions-toolbar"'),
    );

    const editableCardHtml = renderPage(
      React.createElement(ConnectionDestinationCard, {
        canGiveAccess: true,
        connection: {
          connectionId: CONN_ID,
          workspaceId: WS_ID,
          participantId: AGENT_ID,
          participantDisplayName: "CoCode Bot",
          participantKind: "agent",
          ownerParticipantId: OWNER_ID,
          transport: "mcp",
          provider: "custom",
          status: "active",
          destinationUrl: null,
          activeInboundSecretCount: 0,
          activeOutboundSecretCount: 0,
          createdAt: "2026-12-23T09:00:00.000Z",
          updatedAt: "2026-12-23T09:00:00.000Z",
          revokedAt: null,
          revokeReason: null,
        },
        editDestinationUrl: "",
        setEditDestinationUrl: () => {},
        updatingDestination: false,
        destinationError: null,
        onUpdateDestination: async () => {},
        editProvider: "cocode",
        setEditProvider: () => {},
        updatingProvider: false,
        providerError: null,
        onUpdateProvider: async () => {},
        onOpenRevoke: () => {},
      }),
    );
    expect(editableCardHtml).toContain('data-testid="edit-provider-select"');
    expect(editableCardHtml).toContain('data-testid="save-provider-button"');
    expect(editableCardHtml).toContain('data-color-mode="brand"');
    expect(editableCardHtml).not.toContain(
      'data-testid="provider-inbound-lock-note"',
    );

    const lockedCardHtml = renderPage(
      React.createElement(ConnectionDestinationCard, {
        canGiveAccess: true,
        connection: {
          connectionId: CONN_ID,
          workspaceId: WS_ID,
          participantId: AGENT_ID,
          participantDisplayName: "ChatGPT Webhook",
          participantKind: "agent",
          ownerParticipantId: OWNER_ID,
          transport: "webhook",
          provider: "chatgpt",
          status: "active",
          destinationUrl: "https://hooks.example.com/gpt",
          activeInboundSecretCount: 1,
          activeOutboundSecretCount: 0,
          createdAt: "2026-12-23T09:00:00.000Z",
          updatedAt: "2026-12-23T09:00:00.000Z",
          revokedAt: null,
          revokeReason: null,
        },
        editDestinationUrl: "https://hooks.example.com/gpt",
        setEditDestinationUrl: () => {},
        updatingDestination: false,
        destinationError: null,
        onUpdateDestination: async () => {},
        editProvider: "chatgpt",
        setEditProvider: () => {},
        updatingProvider: false,
        providerError: null,
        onUpdateProvider: async () => {},
        onOpenRevoke: () => {},
      }),
    );
    expect(lockedCardHtml).toContain(
      'data-testid="provider-inbound-lock-note"',
    );

    const forwardedBodies: unknown[] = [];
    await withMockMemberSession(
      async (url, init) => {
        if (url.endsWith("/v1/connections") && init?.method === "PATCH") {
          const parsedBody: unknown =
            typeof init.body === "string" ? JSON.parse(init.body) : null;
          forwardedBodies.push(parsedBody);
          return Response.json(
            {
              connectionId: CONN_ID,
              destinationUrl: null,
              provider: "cocode",
              updatedAt: "2026-12-23T10:15:00.000Z",
            },
            { status: 200 },
          );
        }
        return Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
      },
      async () => {
        const origin = getCanonicalWebOrigin();
        const okReq = new NextRequest(
          `${origin}/api/workspaces/team/connections/${CONN_ID}`,
          {
            method: "PATCH",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify({ provider: "  cocode  " }),
          },
        );
        const okRes = await patchConnectionRoute(okReq, {
          params: Promise.resolve({
            workspaceSlug: "team",
            connectionId: CONN_ID,
          }),
        });
        expect(okRes.status).toBe(200);
        expect(forwardedBodies).toEqual([
          { connectionId: CONN_ID, provider: "cocode" },
        ]);
        expect(await okRes.json()).toEqual({
          connectionId: CONN_ID,
          destinationUrl: null,
          provider: "cocode",
          updatedAt: "2026-12-23T10:15:00.000Z",
        });

        const blankReq = new NextRequest(
          `${origin}/api/workspaces/team/connections/${CONN_ID}`,
          {
            method: "PATCH",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify({ provider: "   " }),
          },
        );
        const blankRes = await patchConnectionRoute(blankReq, {
          params: Promise.resolve({
            workspaceSlug: "team",
            connectionId: CONN_ID,
          }),
        });
        expect(blankRes.status).toBe(400);

        const emptyReq = new NextRequest(
          `${origin}/api/workspaces/team/connections/${CONN_ID}`,
          {
            method: "PATCH",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify({}),
          },
        );
        const emptyRes = await patchConnectionRoute(emptyReq, {
          params: Promise.resolve({
            workspaceSlug: "team",
            connectionId: CONN_ID,
          }),
        });
        expect(emptyRes.status).toBe(400);
        expect(await emptyRes.json()).toEqual({
          error: {
            code: "INVALID_INPUT",
            message:
              "provide a destinationUrl, deliveryPayloadMode, or provider",
          },
        });
      },
    );
  });

  test("refreshes created AgentSetupGuideCard provider and presetSlug from live connection after provider edit", async () => {
    const { resolveCreatedGuideDisplay } =
      await import("../src/lib/agent-onboarding-model");
    const createdGuide = {
      connectionId: CONN_ID,
      participantDisplayName: "Bob Editable Bot",
      presetSlug: "custom" as const,
      provider: "custom",
    };
    expect(
      resolveCreatedGuideDisplay(createdGuide, [
        {
          connectionId: CONN_ID,
          participantDisplayName: "Bob Editable Bot",
          provider: "claude-code",
        },
      ]),
    ).toEqual({
      agentName: "Bob Editable Bot",
      provider: "claude-code",
      presetSlug: "claude-code",
    });
    expect(
      resolveCreatedGuideDisplay(createdGuide, [
        {
          connectionId: CONN_ID,
          participantDisplayName: "Bob Editable Bot",
          provider: "cocode",
        },
      ]),
    ).toEqual({
      agentName: "Bob Editable Bot",
      provider: "cocode",
      presetSlug: "custom",
    });
    const viewSource = readFileSync(
      resolve(
        import.meta.dir,
        "..",
        "src",
        "components",
        "connections",
        "connections-workspace-view.tsx",
      ),
      "utf8",
    );
    expect(viewSource).toContain("resolveCreatedGuideDisplay");
  });
});
