import { describe, expect, spyOn, test } from "bun:test";
import { STILL_READING } from "./still-reading";
import { ChatMemoryProvider } from "../src/components/chat-memory-provider";
import {
  createDecisionStore,
  DecisionStoresProvider,
} from "../src/components/home/decision-store";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  AI_SETUP_FAILURES,
  type ClientApproval,
  type ConnectionSummaryDto,
  type CredentialSummaryDto,
  type GetApprovalResponseDto,
  type GetKnowledgeRequestResponseDto,
  type GetMemoryResponseDto,
  type GetRequestStatusResponseDto,
  type ListContactsResponseDto,
  type MemoryWriteResponseDto,
  type WaitingItemDto,
  type OpenWorkItemResponseDto,
} from "@nech/contracts";
import type {
  GetBillingResponseDto,
  GetRetentionResponseDto,
  ListBillingPlansResponseDto,
  ListWorkspaceExportsResponseDto,
} from "@nech/contracts/schemas";
import { toast } from "@nech/ui";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActivityClient } from "../src/components/activity-client";
import { AdaptersClient } from "../src/components/adapters-client";
import { AdapterCredentialDialog } from "../src/components/adapters/adapter-credential-dialog";
import { ApprovalCard, ApprovalContent } from "../src/components/approval-card";
import {
  resolveSafeRedirectAndIdempotency,
  resolveWorkspaceAttemptKey,
  slugifyWorkspaceName,
} from "../src/components/auth/auth-view-model";
import { BillingClient } from "../src/components/billing-client";
import {
  billingStatusText,
  formatQuotaAmount,
  formatQuotaLabel,
} from "../src/components/billing/billing-api";
import { ChannelAuditPanel } from "../src/components/channel-audit-panel";
import { ConnectRedeemClient } from "../src/components/connect-redeem-client";
import { ConnectionsAdminClient } from "../src/components/connections-admin-client";
import {
  canRotateCredential,
  credentialStatusLabel,
  evaluateSecretMintLock,
  isAdminConnectionsTab,
  memberCredentialStatus,
} from "../src/components/connections/connections-view-model";
import type { FormSendResult } from "../src/lib/form-send";
import { useGuestSession } from "../src/components/guest/use-guest-session";
import {
  GUEST_CONTACT_HEADER,
  GUEST_EXPIRES_AT_HEADER,
} from "../src/lib/guest-session-model";
import { useConnectionsAdmin } from "../src/components/connections/use-connections-admin";
import { useDeliveriesAdmin } from "../src/components/connections/use-deliveries-admin";
import { CreateWorkspaceForm } from "../src/components/create-workspace-form";
import {
  GovernanceClient,
  GovernancePage,
} from "../src/components/governance-client";
import {
  evaluateGovernanceEditGuard,
  isGovernanceScope,
} from "../src/components/governance/governance-view-model";
import { HomeRows } from "../src/components/home/home-rows";
import { findLeftText } from "../src/components/home/left-text";
import { listTextsToLose } from "../src/components/home/texts-to-lose";
import { WaitingDetail } from "../src/components/home/waiting-detail";
import { KnowledgeDetailCard } from "../src/components/knowledge/knowledge-detail-card";
import {
  KnowledgeAnswerForm,
  type KnowledgeDraft,
} from "../src/components/knowledge/knowledge-answer-form";
import { HeldWakesPanel } from "../src/components/held-wakes-panel";
import { InviteAcceptView } from "../src/components/invite-accept-view";
import { LoginForm } from "../src/components/login-form";
import { MemberConnectionsClient } from "../src/components/member-connections-client";
import { OAuthConsentClient } from "../src/components/oauth-consent-client";
import {
  buildOAuthDecisionPayload,
  resolveInitialOAuthSelectedScopes,
} from "../src/components/oauth/oauth-consent-types";
import { OnboardingView } from "../src/components/onboarding-view";
import { WorkspaceInvitesDialog } from "../src/components/dialogs/workspace-invites-dialog";
import { MemoryEditor } from "../src/components/memory/memory-editor";
import { createAppQueryClient } from "../src/components/providers";
import { GuestPane } from "../src/components/people/guest-pane";
import { useGuests } from "../src/components/people/use-guests";
import { ThreadDrawer } from "../src/components/thread-drawer";
import {
  ConfirmAction,
  WorkspaceChromeProvider,
  type WorkspaceChromeValue,
} from "../src/components/workspace-chrome";
import { useApprovals } from "../src/components/work/use-approvals";
import { WorkspaceShellClient } from "../src/components/workspace-shell-client";
import { validateOAuthAuthorize } from "../src/lib/api-client";
import {
  createDecisionDraft,
  type DecisionDraft,
} from "../src/lib/approvals-model";
import { NOTHING_SHOWN, READY_AFTER_MS } from "../src/lib/decision-guard";
import type { NotDecided } from "../src/lib/decision-news";
import { groupGuests } from "../src/lib/guest-rows";
import { createItemMemory } from "../src/lib/item-memory";
import type { ConnectPageManifest } from "../src/lib/contacts-model";
import { layoutHome } from "../src/lib/home-layout";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";

const TEST_ROUTER: AppRouterInstance = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};

const APP_COMPONENTS_ROOT = resolve(import.meta.dir, "..", "src", "components");

const ACTIVITY_RETENTION: GetRetentionResponseDto = {
  revokedBlobRetentionDays: 30,
  deletedMessageRetentionDays: 30,
  auditRetentionDays: 90,
  aiUsageRetentionDays: 30,
  deletionScheduledAt: null,
  deletionDueAt: null,
  viewerIsOwner: true,
  plan: "beta",
  bounds: {
    revokedBlobRetentionDays: [7, 90],
    deletedMessageRetentionDays: [7, 90],
    auditRetentionDays: [30, 365],
    aiUsageRetentionDays: [7, 90],
  },
};

function renderWithProviders(
  node: React.ReactElement,
  options?: {
    readonly queryClient?: QueryClient;
    readonly searchParams?: string;
    readonly chrome?: WorkspaceChromeValue;
  },
): string {
  const client = options?.queryClient ?? new QueryClient();
  const wrapped =
    options?.chrome !== undefined
      ? React.createElement(
          WorkspaceChromeProvider,
          { value: options.chrome },
          node,
        )
      : node;
  const queryTree = React.createElement(
    QueryClientProvider,
    { client },
    React.createElement(
      ChatMemoryProvider,
      null,
      React.createElement(DecisionStoresProvider, null, wrapped),
    ),
  );
  const nuqsProps =
    options?.searchParams !== undefined
      ? { searchParams: options.searchParams, children: queryTree }
      : { children: queryTree };
  return renderToStaticMarkup(
    React.createElement(
      AppRouterContext.Provider,
      { value: TEST_ROUTER },
      React.createElement(NuqsTestingAdapter, nuqsProps),
    ),
  );
}

const WS_ID = "11111111-1111-4111-8111-111111111111";
const CONN_ID = "22222222-2222-4222-8222-222222222222";
const PART_ID = "33333333-3333-4333-8333-333333333333";
const CONV_ID = "44444444-4444-4444-8444-444444444444";
const CHAT_SCOPE = {
  workspaceId: WS_ID,
  workspaceSlug: "team",
  participantId: PART_ID,
  conversationId: CONV_ID,
  label: "#general",
  href: "/w/team/channels/general",
};

const SAMPLE_CONN: ConnectionSummaryDto = {
  connectionId: CONN_ID,
  workspaceId: WS_ID,
  participantId: PART_ID,
  participantDisplayName: "Admin Webhook Bot",
  participantKind: "agent",
  ownerParticipantId: PART_ID,
  transport: "webhook",
  provider: "custom",
  status: "active",
  destinationUrl: "https://hooks.example.com/nech",
  activeInboundSecretCount: 1,
  activeOutboundSecretCount: 1,
  createdAt: "2026-12-19T00:00:00.000Z",
  updatedAt: "2026-12-19T00:00:00.000Z",
  revokedAt: null,
  revokeReason: null,
};

const SAMPLE_CRED: CredentialSummaryDto = {
  credentialId: "55555555-5555-4555-8555-555555555555",
  connectionId: CONN_ID,
  workspaceId: WS_ID,
  participantId: PART_ID,
  rotatedFromCredentialId: null,
  tokenPrefix: "nech_pat_",
  tokenHint: "abcd",
  scopes: ["messages:read", "messages:send"],
  createdAt: "2026-12-19T00:00:00.000Z",
  expiresAt: null,
  rotatedAt: null,
  revokedAt: null,
  revokeReason: null,
};

const SAMPLE_SHELL_VIEW: WorkspaceShellView = {
  workspace: { id: WS_ID, slug: "team", name: "Team" },
  viewer: {
    participantId: PART_ID,
    kind: "human",
    role: "admin",
    displayName: "Alice",
    handle: "alice",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 1,
    canSend: true,
    canCreateChannel: true,
    canCreateDm: true,
    canManageWorkspace: true,
  },
  channels: [
    {
      conversationId: CONV_ID,
      slug: "general",
      name: "general",
      kind: "public_channel",
      purpose: "General discussion",
      instructionVersion: 1,
      archivedAt: null,
      viewerRole: "owner",
      unreadCount: 0,
      unreadMentionCount: 0,
      lastReadSequence: "0",
      lastSequence: "0",
    },
  ],
  discoverableChannels: [],
  directMessages: [],
  participants: [
    {
      participantId: PART_ID,
      handle: "alice",
      displayName: "Alice",
      kind: "human",
      role: "admin",
    },
  ],
  activeChannel: null,
  activeConversation: null,
  memberships: [],
  messages: [],
  nextBeforeSequence: null,
};

const SAMPLE_CHROME: WorkspaceChromeValue = {
  status: "ready",
  workspaceSlug: "team",
  viewer: SAMPLE_SHELL_VIEW.viewer,
  workspace: SAMPLE_SHELL_VIEW.workspace,
  sidebar: SAMPLE_SHELL_VIEW,
  viewerRole: "admin",
  realtimeStatus: "connected",
  refreshSidebar: async () => {},
  listeners: new Set(),
};

function makeWaitingRequest(requestId: string): {
  readonly request: GetRequestStatusResponseDto["request"];
  readonly item: WaitingItemDto;
} {
  const request: GetRequestStatusResponseDto["request"] = {
    id: requestId,
    claimable: false,
    requiredCapabilities: [],
    conversationId: CONV_ID,
    requesterParticipantId: PART_ID,
    assigneeParticipantId: CONN_ID,
    title: "Check the release",
    status: "submitted",
    requiresReview: true,
    overdue: false,
    lease: { token: 7, expiresAt: "2099-12-30T00:00:00.000Z" },
    awaiting: null,
    correlationId: CONN_ID,
    transitionCount: 2,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    expiresAt: "2099-12-30T00:00:00.000Z",
    terminalAt: null,
    body: "Look at the build",
    input: { commit: "3298afd0" },
  };
  const item: WaitingItemDto = {
    itemId: requestId,
    kind: "request",
    status: "submitted",
    side: "asker",
    title: request.title,
    about: null,
    from: {
      participantId: CONN_ID,
      displayName: "Codex",
      kind: "agent",
      primaryProvider: null,
      ownerParticipantId: null,
      ownerDisplayName: null,
    },
    conversation: {
      conversationId: CONV_ID,
      kind: "public_channel",
      channelSlug: "general",
      channelName: "General",
      archived: false,
    },
    originMessageId: null,
    newestAt: request.updatedAt,
    closesAt: null,
    isPeerGone: false,
    question: null,
    answer: null,
    isAnswerCut: false,
  };
  return { request, item };
}

function answerTask(
  { request, item }: ReturnType<typeof makeWaitingRequest>,
  input: unknown,
  {
    responses = [],
    isWritable = true,
  }: {
    readonly responses?: GetRequestStatusResponseDto["responses"];
    readonly isWritable?: boolean;
  } = {},
): Response {
  if (!String(input).includes("/work/request/"))
    return Response.json({
      request,
      transitions: [],
      responses,
      historyTruncated: false,
    });
  const isOver = request.status === "expired";
  const refusal = isOver ? "closed" : isWritable ? null : "read_only";
  const { conversation, from, itemId, title } = item;
  const opened: OpenWorkItemResponseDto = {
    observedAt: request.updatedAt,
    item: {
      itemId,
      kind: "request",
      title,
      status: request.status,
      group: isOver ? "closed" : "needs_you",
      conversation,
      starter: { ...from, participantId: PART_ID, displayName: "Alex" },
      holder: from,
      waitsForParticipantId: isOver ? null : PART_ID,
      goneSide: null,
      changedAt: request.updatedAt,
      request: {
        awaiting: request.awaiting,
        isClaimable: false,
        requiredCapabilities: [],
        expiresAt: request.expiresAt,
        leaseExpiresAt: null,
      },
    },
    requiresReview: true,
    origin: null,
    isWorkspaceWritable: isWritable,
    actions: [
      { action: "complete", refusal },
      { action: "return", refusal },
    ],
    missingCapabilities: [],
  };
  return Response.json(opened);
}

function renderTask(
  item: WaitingItemDto,
  store: ReturnType<typeof createDecisionStore>,
  over: Partial<React.ComponentProps<typeof WaitingDetail>> = {},
): React.ReactElement {
  return React.createElement(WaitingDetail, {
    item,
    isGone: false,
    isReadOnly: false,
    mayUseKeys: () => false,
    view: SAMPLE_SHELL_VIEW,
    nowMs: Date.now(),
    store,
    headingRef: null,
    onShowNext: null,
    onClose: () => {},
    onDecided: () => {},
    onNotDecided: () => {},
    onChanged: () => {},
    ...over,
  });
}

function makeQuestion(
  id: string,
  status: GetKnowledgeRequestResponseDto["request"]["status"],
): GetKnowledgeRequestResponseDto {
  const at = "2026-12-20T00:00:00.000Z";
  return {
    request: {
      id,
      conversationId: CONV_ID,
      correlationId: CONN_ID,
      createdAt: at,
      domains: [],
      expiresAt: "2099-12-30T00:00:00.000Z",
      expiryTrigger: null,
      followUpAllowed: false,
      originMessageId: null,
      overdue: false,
      persistencePreference: "none",
      purpose: "Pay the supplier",
      question: "Which bank do we use?",
      recipientParticipantId: PART_ID,
      requesterParticipantId: CONN_ID,
      responseOutcome: null,
      sourcesRequested: false,
      status,
      terminalAt: null,
      updatedAt: at,
    },
    response: null,
  };
}

const makeResponse = (
  answer: string,
): NonNullable<GetKnowledgeRequestResponseDto["response"]> => ({
  id: CONN_ID,
  messageId: CONN_ID,
  responderParticipantId: PART_ID,
  outcome: "answered",
  answer,
  note: null,
  sources: [],
  uncertainties: [],
  asOfAt: null,
  createdAt: "2026-12-20T00:00:00.000Z",
});

describe("B06 Admin, Governance, Compliance, Billing, and Auth refactor", () => {
  test("[control:b06-connections-model] enforces secret mint lock, copy-once hygiene, credential rotation bounds, and error hiding in SSR", () => {
    expect(
      evaluateSecretMintLock({
        secretMintPending: true,
        issuingConnectionId: null,
        busyCredentialId: null,
        submittingSecretAction: null,
        outboundMode: "generate",
        returnedSecret: "whsec_generated_123",
      }),
    ).toEqual({ blocked: true, shouldEnqueueCopyOnce: true });

    expect(
      evaluateSecretMintLock({
        secretMintPending: false,
        issuingConnectionId: null,
        busyCredentialId: null,
        submittingSecretAction: null,
        outboundMode: "import",
        returnedSecret: "whsec_imported_123",
      }),
    ).toEqual({ blocked: false, shouldEnqueueCopyOnce: false });

    expect(
      evaluateSecretMintLock({
        secretMintPending: false,
        issuingConnectionId: CONN_ID,
        busyCredentialId: null,
        submittingSecretAction: null,
        outboundMode: "generate",
        returnedSecret: undefined,
      }),
    ).toEqual({ blocked: true, shouldEnqueueCopyOnce: false });

    const nowMs = Date.parse("2026-12-19T12:00:00.000Z");
    expect(canRotateCredential(SAMPLE_CONN, SAMPLE_CRED, nowMs)).toBe(true);
    expect(
      canRotateCredential(
        SAMPLE_CONN,
        {
          ...SAMPLE_CRED,
          tokenPrefix: "nech_mcp_",
        },
        nowMs,
      ),
    ).toBe(false);
    expect(
      canRotateCredential(
        { ...SAMPLE_CONN, status: "revoked" },
        SAMPLE_CRED,
        nowMs,
      ),
    ).toBe(false);
    expect(credentialStatusLabel(SAMPLE_CRED, nowMs).label).toBe("Active");
    expect(
      memberCredentialStatus(
        {
          ...SAMPLE_CRED,
          revokedAt: "2026-12-19T01:00:00Z",
        },
        nowMs,
      ).label,
    ).toBe("Revoked");
    expect(isAdminConnectionsTab("held")).toBe(true);
    expect(isAdminConnectionsTab("unknown")).toBe(false);

    const erroredClient = new QueryClient();
    erroredClient.setQueryData(
      ["admin-connection-credentials", "team", CONN_ID],
      [SAMPLE_CRED],
    );
    const credQuery = erroredClient
      .getQueryCache()
      .find({ queryKey: ["admin-connection-credentials", "team", CONN_ID] });
    credQuery?.setState({
      status: "error",
      error: new Error("Credentials failed"),
    });

    const adminHtml = renderWithProviders(
      React.createElement(ConnectionsAdminClient, {
        workspaceSlug: "team",
        viewerParticipantId: PART_ID,
        people: [],
        initialConnections: [SAMPLE_CONN],
      }),
      { queryClient: erroredClient },
    );
    expect(adminHtml).toContain("Connections and keys</h1>");
    expect(adminHtml).toContain("Admin Webhook Bot");
    expect(adminHtml).toContain("Credentials failed");
    expect(adminHtml).not.toContain("nech_pat_...abcd");

    const memberHtml = renderWithProviders(
      React.createElement(MemberConnectionsClient, {
        workspaceSlug: "team",
        viewerParticipantId: PART_ID,
        people: [],
        initialConnections: [
          { ...SAMPLE_CONN, transport: "mcp", participantDisplayName: "Scout" },
        ],
      }),
    );
    expect(memberHtml).toContain("Connections and keys</h1>");
    expect(memberHtml).toContain("Scout");
    expect(memberHtml).toContain("Issue PAT credential");
    expect(memberHtml).toContain("Wake-ups that failed");
    expect(memberHtml).toContain("Wake-ups that wait");

    const heldHtml = renderWithProviders(
      React.createElement(HeldWakesPanel, { workspaceSlug: "team" }),
      { chrome: SAMPLE_CHROME },
    );
    expect(heldHtml).toContain("Wake-ups that wait");
    expect(heldHtml).toContain("Load again");
  });

  test("[control:b06-oauth-model] locks member OAuth kind to agent, blocks zero-workspace approval, and renders standalone SSR without QueryClientProvider", () => {
    const memberCreate = buildOAuthDecisionPayload({
      decision: "approve",
      source: "cookie",
      requestFingerprint: "fp-1",
      workspaceCount: 1,
      selectedWorkspaceId: WS_ID,
      activeRole: "member",
      selectedScopes: ["messages:read"],
      targetMode: "create",
      selectedConnectionId: "",
      displayName: "Member Bot",
      participantKind: "service",
      provider: "chatgpt",
    });
    expect(memberCreate.ok).toBe(true);
    if (memberCreate.ok && memberCreate.payload.decision === "approve") {
      expect(memberCreate.payload.target).toEqual({
        mode: "create",
        displayName: "Member Bot",
        participantKind: "agent",
        provider: "chatgpt",
      });
    }

    const adminCreate = buildOAuthDecisionPayload({
      decision: "approve",
      source: "cookie",
      requestFingerprint: "fp-2",
      workspaceCount: 1,
      selectedWorkspaceId: WS_ID,
      activeRole: "admin",
      selectedScopes: ["messages:read"],
      targetMode: "create",
      selectedConnectionId: "",
      displayName: "Service Bot",
      participantKind: "service",
      provider: "custom",
    });
    expect(adminCreate.ok).toBe(true);
    if (adminCreate.ok && adminCreate.payload.decision === "approve") {
      expect(adminCreate.payload.target).toEqual({
        mode: "create",
        displayName: "Service Bot",
        participantKind: "service",
        provider: "custom",
      });
    }

    const zeroWsApprove = buildOAuthDecisionPayload({
      decision: "approve",
      source: "cookie",
      requestFingerprint: "fp-3",
      workspaceCount: 0,
      selectedWorkspaceId: "",
      activeRole: null,
      selectedScopes: ["messages:read"],
      targetMode: "create",
      selectedConnectionId: "",
      displayName: "Bot",
      participantKind: "agent",
      provider: "chatgpt",
    });
    expect(zeroWsApprove).toEqual({
      ok: false,
      error: "Select a Workspace.",
    });

    const emptyScopes = buildOAuthDecisionPayload({
      decision: "approve",
      source: "cookie",
      requestFingerprint: "fp-4",
      workspaceCount: 1,
      selectedWorkspaceId: WS_ID,
      activeRole: "member",
      selectedScopes: [],
      targetMode: "create",
      selectedConnectionId: "",
      displayName: "Bot",
      participantKind: "agent",
      provider: "chatgpt",
    });
    expect(emptyScopes).toEqual({
      ok: false,
      error: "Select at least one right.",
    });

    const denyPayload = buildOAuthDecisionPayload({
      decision: "deny",
      source: "cookie",
      requestFingerprint: "fp-5",
    });
    expect(denyPayload).toEqual({
      ok: true,
      payload: {
        decision: "deny",
        source: "cookie",
        requestFingerprint: "fp-5",
      },
    });

    const invalidHtml = renderToStaticMarkup(
      React.createElement(OAuthConsentClient, {
        state: {
          kind: "invalid",
          nextStep: "sign_in_again",
          title: "Invalid authorization request",
          message: "Malformed PKCE parameter.",
        },
      }),
    );
    expect(invalidHtml).toContain("Authorization blocked");
  });

  test("[control:b06-governance-approvals-model] enforces governance edit and conflict locks and renders Governance with the limits for guests, Approvals, Adapters, and Activity", () => {
    expect(
      evaluateGovernanceEditGuard({
        state: { kind: "viewing", saved: { version: 1, rules: {} } },
        busy: false,
        canEdit: true,
      }),
    ).toEqual({
      navigationDisabled: false,
      fieldsetDisabled: false,
      canSave: false,
      canReload: false,
      canDiscard: false,
    });

    expect(
      evaluateGovernanceEditGuard({
        state: {
          kind: "editing",
          base: { version: 1, rules: {} },
          rules: {},
          quiet: { kind: "none" },
        },
        busy: false,
        canEdit: true,
      }),
    ).toEqual({
      navigationDisabled: true,
      fieldsetDisabled: false,
      canSave: true,
      canReload: false,
      canDiscard: true,
    });

    expect(
      evaluateGovernanceEditGuard({
        state: {
          kind: "conflict",
          base: { version: 1, rules: {} },
          newest: { version: 2, rules: {} },
          choices: {},
          rules: {},
          quiet: { kind: "none" },
        },
        busy: false,
        canEdit: true,
      }),
    ).toEqual({
      navigationDisabled: true,
      fieldsetDisabled: true,
      canSave: false,
      canReload: true,
      canDiscard: true,
    });
    expect(isGovernanceScope("channel")).toBe(true);
    expect(isGovernanceScope("invalid")).toBe(false);

    const govHtml = renderWithProviders(
      React.createElement(GovernanceClient, {
        workspaceSlug: "team",
        query: "scope=workspace",
        role: "admin",
        channels: SAMPLE_SHELL_VIEW.channels,
        direct: [],
        participants: SAMPLE_SHELL_VIEW.participants,
        policies: [],
        conversationId: CONV_ID,
        effective: null,
        effectiveProblem: null,
        gone: null,
        problem: null,
      }),
      { chrome: SAMPLE_CHROME, searchParams: "?scope=request" },
    );
    expect(govHtml).toContain("Governance");
    expect(govHtml).toContain("Edit policy");
    expect(govHtml).not.toContain("Load request");

    const memberChrome: WorkspaceChromeValue = {
      ...SAMPLE_CHROME,
      viewer: { ...SAMPLE_CHROME.viewer, canManageWorkspace: false },
    };
    const [adminLimits, memberLimits] = [SAMPLE_CHROME, memberChrome].map(
      (chrome) =>
        renderWithProviders(
          React.createElement(GovernancePage, {
            workspaceSlug: "team",
            initialGuestLimits: null,
            children: "the rules",
          }),
          { chrome },
        ),
    );
    expect(adminLimits).toContain("Guests and invite links");
    expect(memberLimits).toContain("the rules");
    expect(memberLimits).not.toContain("Guests and invite links");

    const standaloneCardHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceChromeProvider,
        { value: SAMPLE_CHROME },
        React.createElement(ApprovalCard, {
          approvalId: CONN_ID,
          workspaceSlug: "team",
          viewer: PART_ID,
        }),
      ),
    );
    expect(standaloneCardHtml).toContain("Loading approval");

    const unavailableHtml = renderToStaticMarkup(
      React.createElement(ApprovalContent, {
        view: { kind: "unavailable", loadedSeq: 2, reason: "unavailable" },
        text: undefined,
        viewer: PART_ID,
        nameOf: (id) => id,
        nowMs: 0,
        workspaceSlug: "team",
        place: "chat",
        talk: null,
        threadHref: null,
        guard: NOTHING_SHOWN,
        draft: createDecisionDraft(PART_ID),
        hasReadFailed: false,
        isClosed: false,
        isReadOnly: false,
        requesterPlace: "here",
        canAsk: true,
        onOpenText: () => {},
        onMoveText: () => {},
        setNote: () => {},
        decide: () => {},
        sendAgain: () => {},
        cancel: () => {},
        load: () => {},
      }),
    );
    expect(unavailableHtml).toBe(
      "<p>This Approval is no longer available.</p>",
    );

    const adaptersHtml = renderWithProviders(
      React.createElement(AdaptersClient, {
        workspaceSlug: "team",
        available: [],
        mine: [],
        adapters: [],
        bindings: [],
      }),
    );
    expect(adaptersHtml).toContain("Workspace adapters");

    const retention: GetRetentionResponseDto = {
      plan: "beta",
      viewerIsOwner: true,
      deletionScheduledAt: null,
      deletionDueAt: null,
      revokedBlobRetentionDays: 30,
      deletedMessageRetentionDays: 30,
      aiUsageRetentionDays: 90,
      auditRetentionDays: 365,
      bounds: {
        revokedBlobRetentionDays: { min: 1, max: 365 },
        deletedMessageRetentionDays: { min: 1, max: 365 },
        aiUsageRetentionDays: { min: 1, max: 365 },
        auditRetentionDays: { min: 30, max: 730 },
      },
    };
    const initialExports: ListWorkspaceExportsResponseDto = { exports: [] };
    const activityHtml = renderWithProviders(
      React.createElement(ActivityClient, {
        workspaceSlug: "team",
        workspaceName: "Acme",
        viewerParticipantId: PART_ID,
        retention,
        initialExports,
        initialTab: "audit",
        auditQuery: "",
      }),
    );
    expect(activityHtml).toContain("Activity");
    expect(activityHtml).toContain("Audit");

    const auditHtml = renderWithProviders(
      React.createElement(ChannelAuditPanel, {
        workspaceSlug: "team",
        conversationId: CONV_ID,
      }),
    );
    expect(auditHtml).toContain("Audit events");
  });

  test("[control:b06-billing-auth-model] enforces billing redirect allowlist, idempotency retention, and token-free return URLs", () => {
    const allowedStripe = resolveSafeRedirectAndIdempotency({
      billingUrl: "https://checkout.stripe.com/c/pay/cs_test_123",
      origin: "https://app.nech.dev",
      rawReturnUrl: "/invite/raw-secret-token-123",
      previousFingerprint: "acme|Acme|",
      previousKey: "key-1",
      nextFingerprint: "acme|Acme|",
      freshKey: "key-2",
      succeeded: false,
    });
    expect(allowedStripe).toEqual({
      billingRedirectAllowed: true,
      safeReturnPath: "/",
      activeKey: "key-1",
      retainedKeyAfterOutcome: "key-1",
    });

    const blockedExternal = resolveSafeRedirectAndIdempotency({
      billingUrl: "https://evil.example/phish",
      origin: "https://app.nech.dev",
      rawReturnUrl: "/oauth/authorize?client_id=c&code_challenge=x",
      previousFingerprint: "acme|Acme|",
      previousKey: "key-1",
      nextFingerprint: "beta|Beta|",
      freshKey: "key-2",
      succeeded: true,
    });
    expect(blockedExternal).toEqual({
      billingRedirectAllowed: false,
      safeReturnPath: "/",
      activeKey: "key-2",
      retainedKeyAfterOutcome: null,
    });

    const strippedConnect = resolveSafeRedirectAndIdempotency({
      billingUrl: "https://app.nech.dev/w/team/billing?portal=offline",
      origin: "https://app.nech.dev",
      rawReturnUrl: "/connect/raw-connect-token",
      previousFingerprint: null,
      previousKey: null,
      nextFingerprint: "team|Team|",
      freshKey: "key-3",
      succeeded: false,
    });
    expect(strippedConnect.billingRedirectAllowed).toBe(true);
    expect(strippedConnect.safeReturnPath).toBe("/");
    expect(strippedConnect.retainedKeyAfterOutcome).toBe("key-3");

    expect(slugifyWorkspaceName("  Acme Robotics! ")).toBe("acme-robotics");
    expect(formatQuotaAmount("storage", 1073741824)).toBe("1 GB");
    expect(formatQuotaLabel("ai_tokens")).toBe("monthly AI tokens");

    const billingView: GetBillingResponseDto = {
      mode: "beta",
      plan: "beta",
      status: "beta_active",
      writable: true,
      hasPaymentAccount: false,
      hasLiveSubscription: false,
      interval: null,
      periodStart: "2026-12-01T00:00:00.000Z",
      currentPeriodEnd: null,
      trialEndsAt: null,
      graceEndsAt: null,
      quotas: [
        { dimension: "contacts", used: 1, limit: 25 },
        { dimension: "storage", used: 0, limit: 1073741824 },
      ],
    };
    const billingPlans: ListBillingPlansResponseDto = {
      mode: "beta",
      plans: [
        {
          id: "beta",
          name: "Beta",
          monthlyLabel: "Free",
          annualLabel: "Free",
          extraSeatMonthlyLabel: null,
          includedSeats: null,
          limits: {
            contacts: 25,
            live_invitations: 50,
            storage: 1073741824,
            monthly_messages: 10000,
            active_agents: 10,
            ai_tokens: 250000,
          },
        },
      ],
    };
    expect(billingStatusText(billingView)).toBe("Free during beta");

    const billingHtml = renderWithProviders(
      React.createElement(BillingClient, {
        workspaceSlug: "team",
        view: billingView,
        plans: billingPlans,
        canManage: true,
        checkoutResult: "success",
      }),
    );
    expect(billingHtml).toContain("Free during beta");
    expect(billingHtml).toContain("Checkout finished.");
  });

  test("[control:b06-auth-connect-ui] renders Login, Onboarding, CreateWorkspaceForm, InviteAcceptView, and ConnectRedeemClient cleanly", () => {
    const loginHtml = renderWithProviders(
      React.createElement(LoginForm, {
        nextPath: "/onboarding",
        initialNotice: null,
      }),
    );
    expect(loginHtml).toContain("Sign in to Nech");
    expect(loginHtml).toContain("Continue with Google");

    const onboardingHtml = renderWithProviders(
      React.createElement(OnboardingView, {
        email: "alice@acme.test",
        workspaces: [],
        discoveryError: null,
      }),
    );
    expect(onboardingHtml).toContain("Your Workspaces");
    expect(onboardingHtml).toContain("No active workspaces yet");

    const createWsHtml = renderWithProviders(
      React.createElement(CreateWorkspaceForm, { idPrefix: "test-ws" }),
    );
    expect(createWsHtml).toContain("Workspace URL slug");

    const inviteHtml = renderWithProviders(
      React.createElement(InviteAcceptView, {
        state: { kind: "signed_out", rawToken: "secret-invite-token" },
      }),
    );
    expect(inviteHtml).toContain("Sign in to review your invite");
    expect(inviteHtml).not.toContain("secret-invite-token");

    const manifest: ConnectPageManifest = {
      webOrigin: "https://app.nech.dev",
      redeem: "https://app.nech.dev/api/connect/{token}/redeem",
      workspace: { name: "Acme" },
      conversation: {
        name: "general",
        kind: "public_channel",
      },
      inviter: { displayName: "Alice Owner", handle: "alice" },
      grant: { scopes: ["messages:read"], historyMode: "none" },
      requiresApproval: true,
      expiresAt: "2026-12-25T00:00:00.000Z",
    };
    const connectHtml = renderWithProviders(
      React.createElement(ConnectRedeemClient, { chatHere: null, manifest }),
    );
    expect(connectHtml).toContain(
      "Alice Owner wants to talk with you and your AI",
    );
  });

  test("[control:b06-module-size] every refactored B06 top-level and domain module stays at or below 400 lines", () => {
    const topLevelFiles = [
      "connections-admin-client.tsx",
      "member-connections-client.tsx",
      "held-wakes-panel.tsx",
      "oauth-consent-client.tsx",
      "governance-client.tsx",
      "adapters-client.tsx",
      "activity-client.tsx",
      "channel-audit-panel.tsx",
      "approval-card.tsx",
      "billing-client.tsx",
      "login-form.tsx",
      "onboarding-view.tsx",
      "create-workspace-form.tsx",
      "invite-accept-view.tsx",
      "connect-redeem-client.tsx",
    ];
    const domainDirs = [
      "connections",
      "oauth",
      "contacts",
      "governance",
      "adapters",
      "activity",
      "approvals",
      "billing",
      "auth",
      "connect",
    ];

    const filesToCheck: string[] = topLevelFiles.map((file) =>
      join(APP_COMPONENTS_ROOT, file),
    );
    for (const dir of domainDirs) {
      const absDir = join(APP_COMPONENTS_ROOT, dir);
      for (const entry of readdirSync(absDir)) {
        if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
          filesToCheck.push(join(absDir, entry));
        }
      }
    }

    expect(filesToCheck.length).toBeGreaterThanOrEqual(50);
    for (const filePath of filesToCheck) {
      const lineCount = readFileSync(filePath, "utf8").split("\n").length;
      expect(lineCount).toBeLessThanOrEqual(400);
    }
  });

  test("[control:b05-press-is-guarded] a press in the guard time sends nothing, a double press sends one decision, and only a confirmed answer reports a decision", async () => {
    await withMountedDom(async (dom) => {
      const approvalId = "00000000-0000-4000-8000-0000000000ab";
      const longText = "x".repeat(700);
      const sent: string[] = [];
      const reported: string[] = [];
      let answer: () => Promise<Response> = async () => {
        throw new Error("no network");
      };
      const respond = (status: number, body: unknown) => async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      const approval: GetApprovalResponseDto = {
        approvalId,
        conversationId: CONV_ID,
        requesterParticipantId: CONN_ID,
        requiredApproverParticipantId: PART_ID,
        status: "pending",
        action: "deploy.prod",
        parameters: { script: longText },
        parametersSha256: "a".repeat(64),
        reason: "Deploy release",
        consequences: "Deploys new build",
        expiresAt: "2099-12-30T00:00:00.000Z",
        artefactVersionId: null,
        artefactSha256: null,
        requestId: null,
        handoffId: null,
        decidedAt: null,
        consumedAt: null,
        createdAt: "2026-12-20T00:00:00.000Z",
        terminalAt: null,
      };
      dom.setFetch(async (input, init) => {
        if (!String(input).endsWith("/decide")) return respond(200, approval)();
        sent.push(String(init?.body));
        return answer();
      });
      const { container, unmount } = await dom.mount(
        wrapProviders(
          React.createElement(ApprovalCard, {
            workspaceSlug: "team",
            approvalId,
            viewer: PART_ID,
            onDecided: (text) => reported.push(text),
          }),
          { chrome: SAMPLE_CHROME },
        ),
      );
      const button = (text: string) => findButtonByText(container, text);
      const isOff = (text: string) => button(text)?.hasAttribute("disabled");
      for (
        let turn = 0;
        turn < 40 && button("Approve") === undefined;
        turn += 1
      )
        await flushDom();
      expect(isOff("Approve")).toBe(true);
      expect(isOff("Decline")).toBe(true);
      expect(container.textContent).toContain(
        "Show all of the text before you approve.",
      );
      await clickNode(button("Decline"));
      await clickNode(button("Approve"));
      expect(sent).toEqual([]);

      const waitUntilReady = () =>
        React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
      await waitUntilReady();
      expect(isOff("Decline")).toBe(false);
      await clickNode(button("Approve"));
      expect(sent).toEqual([]);
      expect(container.textContent).not.toContain(longText);
      await clickNode(button("Show all of the text"));
      expect(container.textContent).toContain(longText);
      await clickNode(button("Approve"));
      expect(sent).toEqual([]);

      const press = async (text: string) => {
        await waitUntilReady();
        const target = button(text);
        await clickNode(target);
        await clickNode(target);
        await flushDom();
      };
      await press("Approve");
      expect(sent).toHaveLength(1);
      expect(container.textContent).toContain("The result is unknown.");
      expect(reported).toEqual([]);

      answer = respond(402, {
        error: { code: "QUOTA_EXCEEDED", message: "read only" },
      });
      await press("Send again");
      expect(sent).toHaveLength(2);
      expect(sent[1]).toBe(sent[0]);
      expect(container.textContent).toContain("read-only now");
      expect(reported).toEqual([]);

      answer = respond(409, {
        error: { code: "INVALID_TRANSITION", message: "approved" },
      });
      await press("Approve");
      expect(sent).toHaveLength(3);
      expect(container.textContent).toContain("This Approval changed.");
      expect(reported).toEqual([]);

      answer = respond(200, {
        approvalId,
        messageId: CONN_ID,
        status: "approved",
        replayed: false,
      });
      await press("Approve");
      expect(sent).toHaveLength(4);
      expect(reported).toEqual([
        "Approved deploy.prod. The requester left and cannot use it.",
      ]);
      await unmount();
    });
  }, 20_000);

  test("[control:b05-send-again-folded] after a lost answer, a long Approval that opens again says to show all of its text before it goes again", async () => {
    await withMountedDom(async (dom) => {
      const approvalId = "00000000-0000-4000-8000-0000000000b1";
      const longText = "x".repeat(700);
      const sent: string[] = [];
      const memory = createItemMemory<DecisionDraft>();
      const approval: GetApprovalResponseDto = {
        approvalId,
        conversationId: CONV_ID,
        requesterParticipantId: CONN_ID,
        requiredApproverParticipantId: PART_ID,
        status: "pending",
        action: "deploy.prod",
        parameters: { script: longText },
        parametersSha256: "a".repeat(64),
        reason: "Deploy release",
        consequences: "Deploys new build",
        expiresAt: "2099-12-30T00:00:00.000Z",
        artefactVersionId: null,
        artefactSha256: null,
        requestId: null,
        handoffId: null,
        decidedAt: null,
        consumedAt: null,
        createdAt: "2026-12-20T00:00:00.000Z",
        terminalAt: null,
      };
      dom.setFetch(async (input, init) => {
        if (!String(input).endsWith("/decide")) return Response.json(approval);
        sent.push(String(init?.body));
        throw new Error("no network");
      });
      const open = async () => {
        const page = await dom.mount(
          wrapProviders(
            React.createElement(ApprovalCard, {
              workspaceSlug: "team",
              approvalId,
              viewer: PART_ID,
              memory,
            }),
            { chrome: SAMPLE_CHROME },
          ),
        );
        const button = (text: string) => findButtonByText(page.container, text);
        const wait = () =>
          React.act(
            () =>
              new Promise<void>((done) =>
                setTimeout(done, READY_AFTER_MS + 50),
              ),
          );
        for (
          let turn = 0;
          turn < 40 && button("Show all of the text") === undefined;
          turn += 1
        )
          await flushDom();
        return { page, button, wait };
      };
      const first = await open();
      await clickNode(first.button("Show all of the text"));
      await first.wait();
      await clickNode(first.button("Approve"));
      await flushDom();
      expect(sent).toHaveLength(1);
      await first.page.unmount();

      const second = await open();
      await second.wait();
      expect(second.page.container.textContent).toContain(
        "Show all of the text first. Then send again.",
      );
      expect(second.button("Send again")?.hasAttribute("disabled")).toBe(true);
      await clickNode(second.button("Show all of the text"));
      await second.wait();
      await clickNode(second.button("Send again"));
      await flushDom();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toBe(sent[0]);
      await second.page.unmount();
    });
  }, 20_000);

  test("[control:b05-note-limit] a note over the limit stays whole, and the page says the limit before the send", async () => {
    await withMountedDom(async (dom) => {
      const approvalId = "00000000-0000-4000-8000-0000000000b2";
      const longText = "short";
      const sent: string[] = [];
      const approval: GetApprovalResponseDto = {
        approvalId,
        conversationId: CONV_ID,
        requesterParticipantId: CONN_ID,
        requiredApproverParticipantId: PART_ID,
        status: "pending",
        action: "deploy.prod",
        parameters: { script: longText },
        parametersSha256: "a".repeat(64),
        reason: "Deploy release",
        consequences: "Deploys new build",
        expiresAt: "2099-12-30T00:00:00.000Z",
        artefactVersionId: null,
        artefactSha256: null,
        requestId: null,
        handoffId: null,
        decidedAt: null,
        consumedAt: null,
        createdAt: "2026-12-20T00:00:00.000Z",
        terminalAt: null,
      };
      dom.setFetch(async (input, init) => {
        if (!String(input).endsWith("/decide")) return Response.json(approval);
        sent.push(String(init?.body));
        throw new Error("no network");
      });
      const page = await dom.mount(
        wrapProviders(
          React.createElement(ApprovalCard, {
            workspaceSlug: "team",
            approvalId,
            viewer: PART_ID,
          }),
          { chrome: SAMPLE_CHROME },
        ),
      );
      const field = () =>
        walkNodes(page.container).find((node) => node.tagName === "TEXTAREA");
      for (let turn = 0; turn < 40 && field() === undefined; turn += 1)
        await flushDom();
      expect(field()?.hasAttribute("maxLength")).toBe(false);
      const wait = () =>
        React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
      const decline = async (note: string) => {
        await setInputValue(field(), note);
        await wait();
        await clickNode(findButtonByText(page.container, "Decline"));
        await flushDom();
      };
      await decline(`${"👍".repeat(2_000)}!`);
      expect(sent).toEqual([]);
      expect(page.container.textContent).toContain(
        "Your text has 2,001 characters. The limit is 2,000.",
      );
      await decline("👍".repeat(2_000));
      expect(sent).toHaveLength(1);
      await page.unmount();
    });
  }, 20_000);

  test("[control:b05-row-after-confirmation] a Request keeps its row, its text and its key until the server confirms the decision", async () => {
    await withMountedDom(async (dom) => {
      const requestId = "00000000-0000-4000-8000-0000000000ac";
      const bodies: string[] = [];
      const reported: string[] = [];
      const notDecided: NotDecided[] = [];
      const store = createDecisionStore();
      const waiting = makeWaitingRequest(requestId);
      const { item } = waiting;
      let answer: () => Promise<Response> = async () => {
        throw new Error("no network");
      };
      dom.setFetch(async (input, init) => {
        if (init?.method !== "POST") return answerTask(waiting, input);
        bodies.push(String(init.body));
        return answer();
      });
      const refuse = (status: number) => async () =>
        Response.json(
          { error: { code: "X", message: "raw text" } },
          { status },
        );
      const mount = () =>
        dom.mount(
          wrapProviders(
            renderTask(item, store, {
              onDecided: (text) => reported.push(text),
              onNotDecided: (news) => notDecided.push(news),
            }),
            { chrome: SAMPLE_CHROME },
          ),
        );
      let page = await mount();
      const button = (text: string) => findButtonByText(page.container, text);
      const field = () =>
        walkNodes(page.container).find((node) => node.tagName === "TEXTAREA");
      const waitUntilReady = async () => {
        for (
          let turn = 0;
          turn < 40 && button("Accept result") === undefined;
          turn += 1
        )
          await flushDom();
        await React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
      };
      const press = async (text: string) => {
        await waitUntilReady();
        const target = button(text);
        await clickNode(target);
        await clickNode(target);
        await flushDom();
      };

      for (
        let turn = 0;
        turn < 40 && button("Send back") === undefined;
        turn += 1
      )
        await flushDom();
      expect(page.container.textContent).toContain("3298afd0");
      await clickNode(button("Send back"));
      expect(bodies).toEqual([]);
      expect(field()).toBeUndefined();
      await press("Send back");
      expect(bodies).toEqual([]);
      expect(field()).toBeDefined();
      await press("Send back");
      expect(bodies).toEqual([]);
      expect(page.container.textContent).toContain("Write your text first");

      await setInputValue(field(), "Add a test");
      await press("Send back");
      expect(bodies).toHaveLength(1);
      expect(JSON.parse(bodies[0] ?? "")).toEqual({
        action: "return",
        idempotencyKey: expect.any(String),
        feedback: "Add a test",
      });
      expect(page.container.textContent).toContain("The result is unknown.");

      await page.unmount();
      page = await mount();
      await waitUntilReady();
      expect(button("Accept result")).toBeUndefined();
      expect(field()?.value).toBe("Add a test");
      expect(page.container.textContent).toContain(
        'First send "Send back" again.',
      );
      answer = refuse(402);
      await press("Send again");
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toBe(bodies[0]);
      expect(page.container.textContent).toContain("read-only now");
      expect(page.container.textContent).not.toContain("raw text");

      answer = refuse(409);
      await page.unmount();
      page = await mount();
      await waitUntilReady();
      expect(field()?.value).toBe("Add a test");
      await press("Send back");
      expect(bodies).toHaveLength(3);
      expect(bodies[2]).not.toBe(bodies[0]);
      expect(page.container.textContent).toContain(
        "because the item changed or somebody left",
      );
      expect(reported).toEqual([]);
      expect(notDecided).toEqual([
        { itemName: item.title, refusal: null },
        {
          itemName: item.title,
          refusal: expect.stringContaining("read-only now"),
        },
        {
          itemName: item.title,
          refusal: expect.stringContaining("the item changed"),
        },
      ]);

      answer = async () => Response.json({ request: waiting.request });
      await press("Send back");
      expect(bodies).toHaveLength(4);
      expect(reported).toEqual(["Sent back. Check the release"]);
      expect(store.replies.entries()).toEqual([]);
      await page.unmount();
    });
  }, 20_000);

  test("[control:b05-pane-keeps-text] a failed refresh keeps the text and the field, a new state waits again, and a lost access removes the content", async () => {
    await withMountedDom(async (dom) => {
      const waiting = makeWaitingRequest(
        "00000000-0000-4000-8000-0000000000ad",
      );
      const client = createAppQueryClient();
      const store = createDecisionStore();
      const refuse = (status: number) => () =>
        Response.json({ error: { code: "X" } }, { status });
      const show =
        (transitionCount: number, isWritable = true) =>
        (input: unknown) =>
          answerTask(
            { ...waiting, request: { ...waiting.request, transitionCount } },
            input,
            { isWritable },
          );
      let read: (input: unknown) => Response = show(2);
      dom.setFetch(async (input) => read(input));
      const decision = (isGone: boolean) =>
        wrapProviders(renderTask(waiting.item, store, { isGone }), {
          chrome: SAMPLE_CHROME,
          queryClient: client,
        });
      const page = await dom.mount(decision(false));
      const button = (text: string) => findButtonByText(page.container, text);
      const field = () =>
        walkNodes(page.container).find((node) => node.tagName === "TEXTAREA");
      const isOff = () => button("Send back")?.hasAttribute("disabled");
      const wait = (ms: number) =>
        React.act(() => new Promise<void>((done) => setTimeout(done, ms)));
      const readAgain = async () => {
        await React.act(() =>
          client.invalidateQueries({ queryKey: ["work-item"] }),
        );
        await flushDom();
      };
      for (
        let turn = 0;
        turn < 40 && button("Send back") === undefined;
        turn += 1
      )
        await flushDom();
      await wait(READY_AFTER_MS + 50);
      expect(isOff()).toBe(false);
      await clickNode(button("Send back"));
      await setInputValue(field(), "Do not start");
      const sameField = field();

      read = refuse(503);
      await readAgain();
      expect(field()).toBe(sameField);
      expect(field()?.value).toBe("Do not start");
      expect(page.container.textContent).toContain("Unable to refresh.");
      expect(page.container.textContent).toContain("Look at the build");
      expect(isOff()).toBe(true);

      read = show(4);
      await readAgain();
      expect(isOff()).toBe(true);
      expect(page.container.textContent).toContain(
        "This changed after you opened it. Read it again.",
      );
      expect(field()).toBe(sameField);
      await wait(READY_AFTER_MS + 50);
      expect(isOff()).toBe(false);
      expect(field()?.value).toBe("Do not start");

      read = show(4, false);
      await readAgain();
      expect(button("Accept result")).toBeUndefined();
      expect(page.container.textContent).toContain("read-only now");
      expect(field()).toBe(sameField);
      expect(field()?.value).toBe("Do not start");
      expect(field()?.hasAttribute("readOnly")).toBe(true);

      await page.rerender(decision(true));
      expect(page.container.textContent).toContain(
        "This no longer waits for you.",
      );

      read = refuse(404);
      await readAgain();
      expect(page.container.textContent).not.toContain("Look at the build");
      expect(field()).toBeUndefined();
      await page.unmount();
    });
  }, 20_000);

  test("[control:b05-newest-result] a pane that opens again shows no old result, and its buttons wait for the newest one", async () => {
    await withMountedDom(async (dom) => {
      const waiting = makeWaitingRequest(
        "00000000-0000-4000-8000-0000000000ae",
      );
      const client = createAppQueryClient();
      const answerWith = (text: string) => (input: unknown) =>
        answerTask(waiting, input, {
          responses: [
            {
              id: CONN_ID,
              attempt: 1,
              responderParticipantId: CONN_ID,
              text,
              data: {},
              createdAt: "2026-12-20T00:00:00.000Z",
            },
          ],
        });
      let read: (input: unknown) => Promise<Response> = async (input) =>
        answerWith("First result")(input);
      dom.setFetch(async (input) => read(input));
      const open = () =>
        dom.mount(
          wrapProviders(renderTask(waiting.item, createDecisionStore()), {
            chrome: SAMPLE_CHROME,
            queryClient: client,
          }),
        );
      const first = await open();
      for (
        let turn = 0;
        turn < 40 && !first.container.textContent.includes("First result");
        turn += 1
      )
        await flushDom();
      expect(first.container.textContent).toContain("First result");
      await first.unmount();
      await flushDom();

      let arrive = () => {};
      const hasArrived = new Promise<void>((done) => {
        arrive = done;
      });
      read = async (input) => {
        await hasArrived;
        return answerWith("The second result")(input);
      };
      const second = await open();
      await flushDom();
      expect(second.container.textContent).not.toContain("First result");
      expect(
        findButtonByText(second.container, "Accept result"),
      ).toBeUndefined();
      arrive();
      for (
        let turn = 0;
        turn < 40 && !second.container.textContent.includes("second result");
        turn += 1
      )
        await flushDom();
      expect(second.container.textContent).toContain("The second result");
      await second.unmount();
    });
  }, 20_000);

  test("[control:b05-text-after-change] when the other side ends an item after a lost answer, the text of the person stays", async () => {
    await withMountedDom(async (dom) => {
      const waiting = makeWaitingRequest(
        "00000000-0000-4000-8000-0000000000af",
      );
      const client = createAppQueryClient();
      let request = waiting.request;
      dom.setFetch(async (input, init) => {
        if (init?.method === "POST") throw new Error("no network");
        return answerTask({ ...waiting, request }, input);
      });
      const page = await dom.mount(
        wrapProviders(renderTask(waiting.item, createDecisionStore()), {
          chrome: SAMPLE_CHROME,
          queryClient: client,
        }),
      );
      const button = () => findButtonByText(page.container, "Send back");
      const field = () =>
        walkNodes(page.container).find((node) => node.tagName === "TEXTAREA");
      const wait = () =>
        React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
      for (let turn = 0; turn < 40 && button() === undefined; turn += 1)
        await flushDom();
      await wait();
      await clickNode(button());
      await setInputValue(field(), "A test is missing");
      await wait();
      await clickNode(button());
      await flushDom();
      expect(page.container.textContent).toContain("The result is unknown.");

      request = { ...request, status: "expired", transitionCount: 3 };
      await React.act(() =>
        client.invalidateQueries({ queryKey: ["work-item"] }),
      );
      await flushDom();
      expect(page.container.textContent).not.toContain(
        "The result is unknown.",
      );
      expect(field()?.value).toBe("A test is missing");
      expect(field()?.hasAttribute("readOnly")).toBe(true);
      await page.unmount();
    });
  }, 20_000);

  test("[control:b06-own-change] after an own action the task does not say that it changed, and after a change of the other side it does", async () => {
    await withMountedDom(async (dom) => {
      const waiting = makeWaitingRequest(
        "00000000-0000-4000-8000-0000000000b7",
      );
      const client = createAppQueryClient();
      let { request } = waiting;
      const change = () => {
        request = { ...request, transitionCount: request.transitionCount + 1 };
      };
      dom.setFetch(async (input, init) => {
        if (init?.method !== "POST")
          return answerTask({ ...waiting, request }, input);
        change();
        return Response.json({ request });
      });
      const page = await dom.mount(
        wrapProviders(renderTask(waiting.item, createDecisionStore()), {
          chrome: SAMPLE_CHROME,
          queryClient: client,
        }),
      );
      const button = () => findButtonByText(page.container, "Accept result");
      const wait = () =>
        React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
      const readAgain = async () => {
        await wait();
        await React.act(() =>
          client.invalidateQueries({ queryKey: ["work-item"] }),
        );
        await wait();
      };
      for (let turn = 0; turn < 40 && button() === undefined; turn += 1)
        await flushDom();
      await wait();
      await clickNode(button());
      await flushDom();
      expect(request.transitionCount).toBe(waiting.request.transitionCount + 1);
      await readAgain();
      expect(button()).toBeDefined();
      expect(page.container.textContent).not.toContain(
        "This changed after you opened it.",
      );
      change();
      await readAgain();
      expect(page.container.textContent).toContain(
        "This changed after you opened it.",
      );
      await page.unmount();
    });
  }, 20_000);

  test("[control:b06-item-reads] an open task reads again at its end with the clock of the server, and an event never stops a read", async () => {
    await withMountedDom(async (dom) => {
      const CLOCK_IS_AHEAD_MS = 240_000;
      const serverNowMs = () => Date.now() - CLOCK_IS_AHEAD_MS;
      const endMs = serverNowMs() + 4_000;
      const waiting = makeWaitingRequest(
        "00000000-0000-4000-8000-0000000000b8",
      );
      const { request } = waiting;
      const expiresAt = new Date(endMs).toISOString();
      const readsAtMs: number[] = [];
      let aborted = 0;
      let readMs = 0;
      dom.setFetch(async (input, init) => {
        if (!String(input).includes("/work/request/"))
          return answerTask(waiting, input);
        readsAtMs.push(serverNowMs());
        const answer: unknown = await answerTask(
          { ...waiting, request: { ...request, expiresAt } },
          input,
        ).json();
        await new Promise<void>((done) => setTimeout(done, readMs));
        if (init?.signal?.aborted === true) aborted += 1;
        return Response.json({
          ...(answer instanceof Object ? answer : {}),
          observedAt: new Date(serverNowMs()).toISOString(),
        });
      });
      const listeners: (typeof SAMPLE_CHROME & {
        status: "ready";
      })["listeners"] = new Set();
      const page = await dom.mount(
        wrapProviders(renderTask(waiting.item, createDecisionStore()), {
          chrome: { ...SAMPLE_CHROME, listeners },
        }),
      );
      const wait = (ms: number) =>
        React.act(() => new Promise<void>((done) => setTimeout(done, ms)));
      await wait(3_400);
      expect(readsAtMs).toHaveLength(1);
      await wait(1_000);
      expect(readsAtMs).toHaveLength(2);
      expect(readsAtMs[1]).toBeGreaterThanOrEqual(endMs);

      readMs = 300;
      await wait(3_000);
      for (let turn = 0; turn < 8; turn += 1) {
        for (const consumer of listeners) {
          consumer.onEvent({
            type: "request.updated",
            workspaceId: CONV_ID,
            conversationId: CONV_ID,
            requestId: request.id,
          });
          consumer.flush();
        }
        await wait(100);
      }
      expect(aborted).toBe(0);
      expect(readsAtMs).toHaveLength(3);
      await page.unmount();
    });
  }, 20_000);

  test("[control:b06-item-names] the history names the person of each AI, also of an AI that is in no row", async () => {
    await withMountedDom(async (dom) => {
      const claude = "00000000-0000-4000-8000-0000000000c1";
      const waiting = makeWaitingRequest(
        "00000000-0000-4000-8000-0000000000b9",
      );
      const from = {
        ...waiting.item.from,
        ownerParticipantId: claude,
        ownerDisplayName: "Maya Ortiz",
      };
      const participants = [
        ...SAMPLE_SHELL_VIEW.participants,
        {
          participantId: claude,
          handle: "claude",
          displayName: "Claude",
          kind: "agent" as const,
          role: "member" as const,
        },
      ];
      const directory = {
        capabilities: [],
        description: null,
        guest: null,
        lastMessageAt: null,
        openRequestCount: null,
        ownerDisplayName: "Ben Hall",
        ownerParticipantId: CONV_ID,
        providers: [],
      };
      const step = (seq: number, actorParticipantId: string) => ({
        id: `00000000-0000-4000-8000-0000000000d${seq}`,
        seq,
        action: "ask_input",
        actorKind: "participant",
        actorParticipantId,
        awaitingAfter: null,
        expiryTrigger: null,
        fromStatus: null,
        toStatus: "needs_input",
        leaseToken: null,
        messageId: null,
        note: null,
        occurredAt: waiting.request.createdAt,
        responseId: null,
        viaAdmin: false,
      });
      let hasDirectory = false;
      dom.setFetch(async (input) => {
        if (String(input).includes("directory=1"))
          return hasDirectory
            ? Response.json({
                ...SAMPLE_SHELL_VIEW,
                participants: participants.map((one) => ({
                  ...one,
                  directory,
                })),
              })
            : Response.json({ error: { code: "X" } }, { status: 503 });
        if (String(input).includes("/work/request/"))
          return answerTask(
            { ...waiting, item: { ...waiting.item, from } },
            input,
          );
        return Response.json({
          request: waiting.request,
          transitions: [step(1, from.participantId), step(2, claude)],
          responses: [],
          historyTruncated: false,
        });
      });
      const view = { ...SAMPLE_SHELL_VIEW, participants };
      const readHistory = async () => {
        const page = await dom.mount(
          wrapProviders(
            renderTask(waiting.item, createDecisionStore(), { view }),
            { chrome: SAMPLE_CHROME },
          ),
        );
        for (let turn = 0; turn < 40; turn += 1) await flushDom();
        const text = page.container.textContent;
        await page.unmount();
        return text;
      };
      const unread = await readHistory();
      expect(unread).toContain("Codex, Maya Ortiz asked a question");
      expect(unread).toContain("Claude asked a question");
      hasDirectory = true;
      const read = await readHistory();
      expect(read).toContain("Codex, Maya Ortiz asked a question");
      expect(read).toContain("Claude, Ben Hall asked a question");
    });
  }, 20_000);

  test("[control:b06-keep-it] one more hour keeps the result that the person writes, also after a refusal, and a later change by others still shows", async () => {
    await withMountedDom(async (dom) => {
      const waiting = makeWaitingRequest(
        "00000000-0000-4000-8000-0000000000ba",
      );
      const client = createAppQueryClient();
      let request: typeof waiting.request = {
        ...waiting.request,
        claimable: true,
        status: "accepted",
      };
      let answer = () => new Response("{}", { status: 402 });
      const sent: unknown[] = [];
      dom.setFetch(async (input, init) => {
        if (init?.method === "POST") {
          sent.push(JSON.parse(String(init.body)).action);
          return answer();
        }
        const read = answerTask({ ...waiting, request }, input);
        if (!String(input).includes("/work/request/")) return read;
        const opened: OpenWorkItemResponseDto = await read.json();
        const actions = ["respond", "ask_input", "renew_lease"] as const;
        return Response.json({
          ...opened,
          actions: actions.map((action) => ({ action, refusal: null })),
        });
      });
      const page = await dom.mount(
        wrapProviders(renderTask(waiting.item, createDecisionStore()), {
          chrome: SAMPLE_CHROME,
          queryClient: client,
        }),
      );
      const button = (text: string) => findButtonByText(page.container, text);
      const field = () =>
        walkNodes(page.container).find((node) => node.tagName === "TEXTAREA");
      const wait = () =>
        React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
      const press = async (text: string) => {
        await wait();
        await clickNode(button(text));
        await wait();
      };
      for (let turn = 0; turn < 40 && field() === undefined; turn += 1)
        await flushDom();
      await setInputValue(field(), "Half of my result");
      await press("Keep it");
      expect(page.container.textContent).toContain("read-only now");
      expect(field()?.value).toBe("Half of my result");
      answer = () => Response.json({ request });
      await press("Keep it");
      expect(sent).toEqual(["renew_lease", "renew_lease"]);
      expect(field()?.value).toBe("Half of my result");
      request = { ...request, transitionCount: request.transitionCount + 1 };
      await React.act(() =>
        client.invalidateQueries({ queryKey: ["work-item"] }),
      );
      await wait();
      expect(page.container.textContent).toContain(
        "This changed after you opened it.",
      );
      await page.unmount();
    });
  }, 20_000);

  test("[control:b06-go-back] a question with an unknown result stays in view until the person sent it again", async () => {
    await withMountedDom(async (dom) => {
      const waiting = makeWaitingRequest(
        "00000000-0000-4000-8000-0000000000bb",
      );
      dom.setFetch(async (input, init) => {
        if (init?.method === "POST") throw new Error("no network");
        return answerTask(waiting, input);
      });
      const page = await dom.mount(
        wrapProviders(renderTask(waiting.item, createDecisionStore()), {
          chrome: SAMPLE_CHROME,
        }),
      );
      const button = (text: string) => findButtonByText(page.container, text);
      const field = () =>
        walkNodes(page.container).find((node) => node.tagName === "TEXTAREA");
      const press = async (text: string) => {
        await React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
        await clickNode(button(text));
        await flushDom();
      };
      for (
        let turn = 0;
        turn < 40 && button("Send back") === undefined;
        turn += 1
      )
        await flushDom();
      await press("Send back");
      expect(button("Go back")?.hasAttribute("disabled")).toBe(false);
      await setInputValue(field(), "Add a test");
      await press("Send back");
      expect(page.container.textContent).toContain("The result is unknown.");
      expect(button("Go back")?.hasAttribute("disabled")).toBe(true);
      expect(field()?.value).toBe("Add a test");
      await page.unmount();
    });
  }, 20_000);

  test("[control:b06-approval-reads] at the end of an Approval the list reads one time, and the row is decided", async () => {
    await withMountedDom(async (dom) => {
      const approval: GetApprovalResponseDto = {
        approvalId: "00000000-0000-4000-8000-0000000000bc",
        conversationId: CONV_ID,
        requesterParticipantId: CONN_ID,
        requiredApproverParticipantId: PART_ID,
        status: "pending",
        action: "deploy.prod",
        parameters: {},
        parametersSha256: "a".repeat(64),
        reason: "Deploy release",
        consequences: "Deploys new build",
        expiresAt: new Date(Date.now() + 3_500).toISOString(),
        artefactVersionId: null,
        artefactSha256: null,
        requestId: null,
        handoffId: null,
        decidedAt: null,
        consumedAt: null,
        createdAt: "2026-12-20T00:00:00.000Z",
        terminalAt: null,
      };
      let reads = 0;
      dom.setFetch(async () => {
        reads += 1;
        return Response.json({ items: [approval], nextCursor: null });
      });
      const filters = {
        chat: null,
        holder: null,
        starter: null,
        answer: null,
        waitsFor: null,
      };
      function Groups(): React.ReactNode {
        const { groups = [] } = useApprovals("team", PART_ID, filters);
        return groups.map(({ group, rows }) => `${group} ${rows.length} `);
      }
      const page = await dom.mount(
        wrapProviders(React.createElement(Groups), { chrome: SAMPLE_CHROME }),
      );
      const wait = (ms: number) =>
        React.act(() => new Promise<void>((done) => setTimeout(done, ms)));
      await wait(500);
      expect(page.container.textContent).toContain("needs_you 1");
      await wait(3_300);
      expect(page.container.textContent).toContain("decided 1");
      await wait(3_500);
      expect(reads).toBe(2);
      await page.unmount();
    });
  }, 20_000);

  test("[control:b05-answered-task] a task that no longer needs the person says so while its row stays in Needs you", () => {
    const { item } = makeWaitingRequest(CONV_ID);
    const { conversation, from } = item;
    const show = (group: "needs_you" | "in_progress") =>
      renderWithProviders(
        React.createElement(HomeRows, {
          listRef: React.createRef<HTMLDivElement>(),
          ticks: [],
          isAllAi: false,
          layout: layoutHome(1200, false),
          hrefOf: ({ id }) => `?report=${id}`,
          sections: [
            {
              group: "needs_you",
              rows: [
                {
                  kind: "task",
                  id: CONV_ID,
                  group,
                  newestAt: item.newestAt,
                  report: {
                    rootMessageId: CONV_ID,
                    ai: { ...from, kind: "agent" },
                    conversation,
                    title: "Refunds",
                    pullRequest: null,
                    stage: "QUESTION",
                    group,
                    need: group === "needs_you" ? "question" : null,
                    nextAction: "Which rule?",
                    nextActionIsLabelled: true,
                    startedAt: item.newestAt,
                    newestAt: item.newestAt,
                  },
                },
              ],
            },
          ],
          counts: { needs_you: 0, in_progress: 1, quiet: 0, finished: 0 },
          hasFilter: false,
          view: SAMPLE_SHELL_VIEW,
          nowMs: Date.now(),
          unknownResults: new Set<string>(),
          mayUseKeys: () => false,
          activeId: null,
          onOpen: () => {},
        }),
      );
    expect(show("needs_you")).not.toContain("No longer needs you");
    expect(show("in_progress")).toContain("No longer needs you");
  });

  test("[control:b05-answer-after-end] when a question ends while the person writes, each text of the answer stays to copy", async () => {
    await withMountedDom(async (dom) => {
      const questionId = "00000000-0000-4000-8000-0000000000b0";
      const { item: waiting } = makeWaitingRequest(questionId);
      const item: WaitingItemDto = {
        ...waiting,
        kind: "knowledge_request",
        status: "open",
        side: "asked",
        title: "Which bank do we use?",
      };
      const client = createAppQueryClient();
      const store = createDecisionStore();
      let status: "open" | "cancelled" | "responded" = "open";
      dom.setFetch(async () => Response.json(makeQuestion(questionId, status)));
      const page = await dom.mount(
        wrapProviders(
          React.createElement(WaitingDetail, {
            item,
            isGone: false,
            isReadOnly: false,
            mayUseKeys: () => false,
            view: SAMPLE_SHELL_VIEW,
            nowMs: Date.now(),
            store,
            headingRef: null,
            onShowNext: null,
            onClose: () => {},
            onDecided: () => {},
            onNotDecided: () => {},
            onChanged: () => {},
          }),
          { chrome: SAMPLE_CHROME, queryClient: client },
        ),
      );
      const field = () =>
        walkNodes(page.container).find(
          (node) => node.attrs.get("data-slot") === "textarea",
        );
      for (let turn = 0; turn < 40 && field() === undefined; turn += 1)
        await flushDom();
      await setInputValue(field(), "The blue one");
      const typed = field();
      const readAgain = async (next: typeof status) => {
        status = next;
        await React.act(() =>
          client.invalidateQueries({ queryKey: ["waiting-question"] }),
        );
        await flushDom();
      };
      for (const ended of ["cancelled", "responded"] as const) {
        await readAgain(ended);
        expect(page.container.textContent).toContain(
          "This no longer waits for you.",
        );
        expect(field()).toBe(typed);
        expect(field()?.value).toBe("The blue one");
        expect(field()?.hasAttribute("readOnly")).toBe(true);
        expect(findButtonByText(page.container, "Send answer")).toBeUndefined();
      }
      await page.unmount();
    });
  }, 20_000);

  test("[control:unsent-answer-stays] when a reply in the thread answers a question while the person writes, the Knowledge page keeps the text and says that it did not go out", async () => {
    await withMountedDom(async (dom) => {
      const open = makeQuestion(PART_ID, "open");
      const replied: GetKnowledgeRequestResponseDto = {
        ...makeQuestion(PART_ID, "responded"),
        response: makeResponse("I look into it."),
      };
      const answers = createItemMemory<KnowledgeDraft>();
      let show: (detail: GetKnowledgeRequestResponseDto) => void = () => {};
      function Page() {
        const [detail, setDetail] = React.useState(open);
        show = setDetail;
        return React.createElement(KnowledgeDetailCard, {
          answers,
          workspaceSlug: "team",
          chats: { channels: [] },
          viewerParticipantId: PART_ID,
          detail,
          detailError: "",
          cancelBusy: false,
          cancelError: "",
          onSaved: () => {},
          onCancel: async () => {},
        });
      }
      const page = await dom.mount(
        wrapProviders(React.createElement(Page), { chrome: SAMPLE_CHROME }),
      );
      await flushDom();
      const field = () =>
        walkNodes(page.container).find(
          (node) => node.attrs.get("data-slot") === "textarea",
        );
      const typed = field();
      await setInputValue(typed, "The blue one, because it is in London.");
      await React.act(() => show(replied));
      await flushDom();
      expect(field()).toBe(typed);
      expect(field()?.value).toBe("The blue one, because it is in London.");
      expect(field()?.hasAttribute("readOnly")).toBe(true);
      expect(page.container.textContent).toContain("This text did not go out.");
      await page.unmount();

      const store = { ...createDecisionStore(), questions: answers };
      expect(findLeftText(store, PART_ID)).toEqual({
        words:
          "This text did not go out. You can copy it, or write it in the thread.",
        text: "The blue one, because it is in London.",
      });
      expect(findLeftText(store, CONN_ID)).toBeNull();

      const later = await dom.mount(
        wrapProviders(
          React.createElement(KnowledgeDetailCard, {
            answers,
            workspaceSlug: "team",
            chats: { channels: [] },
            viewerParticipantId: PART_ID,
            detail: replied,
            detailError: "",
            cancelBusy: false,
            cancelError: "",
            onSaved: () => {},
            onCancel: async () => {},
          }),
          { chrome: SAMPLE_CHROME },
        ),
      );
      await flushDom();
      expect(later.container.textContent).toContain("did not go out");
      await React.act(() => answers.forget(PART_ID));
      expect(later.container.textContent).not.toContain("did not go out");
      await later.unmount();
    });
  }, 20_000);

  test.each([
    { reply: "The blue one", lost: [] },
    { reply: "I send it soon.", lost: ["an answer"] },
  ])(
    '[control:unsent-answer-arrived] when the reply in the thread is "$reply", a sign-out asks about $lost',
    async ({ reply, lost }) => {
      await withMountedDom(async (dom) => {
        const answers = createItemMemory<KnowledgeDraft>();
        let show: (detail: GetKnowledgeRequestResponseDto) => void = () => {};
        function Page() {
          const [detail, setDetail] = React.useState(
            makeQuestion(PART_ID, "open"),
          );
          show = setDetail;
          return React.createElement(KnowledgeDetailCard, {
            answers,
            workspaceSlug: "team",
            chats: { channels: [] },
            viewerParticipantId: PART_ID,
            detail,
            detailError: "",
            cancelBusy: false,
            cancelError: "",
            onSaved: () => {},
            onCancel: async () => {},
          });
        }
        const page = await dom.mount(
          wrapProviders(React.createElement(Page), { chrome: SAMPLE_CHROME }),
        );
        await flushDom();
        await setInputValue(
          walkNodes(page.container).find(
            (node) => node.attrs.get("data-slot") === "textarea",
          ),
          "The blue one",
        );
        const store = { ...createDecisionStore(), questions: answers };
        expect(listTextsToLose(store)).toEqual(["an answer"]);
        await React.act(() =>
          show({
            ...makeQuestion(PART_ID, "responded"),
            response: makeResponse(reply),
          }),
        );
        await flushDom();
        expect(listTextsToLose(store)).toEqual(lost);
        await page.unmount();
      });
    },
    20_000,
  );

  const FILE_ID = "ab000000-0000-4000-8000-0000000000cd";
  const typedAnswer = (typed: Partial<KnowledgeDraft>): KnowledgeDraft => ({
    outcome: "answered",
    answer: "The blue one",
    note: "",
    asOfDate: "",
    sources: [],
    uncertaintiesText: "",
    pending: null,
    isSending: false,
    isUnknown: false,
    refusal: null,
    ...typed,
  });
  const openAnswered = async (
    dom: Parameters<Parameters<typeof withMountedDom>[0]>[0],
    draft: KnowledgeDraft,
    response: Partial<ReturnType<typeof makeResponse>>,
  ) => {
    const answers = createItemMemory<KnowledgeDraft>();
    answers.write(PART_ID, draft);
    const page = await dom.mount(
      wrapProviders(
        React.createElement(KnowledgeDetailCard, {
          answers,
          workspaceSlug: "team",
          chats: { channels: [] },
          viewerParticipantId: PART_ID,
          detail: {
            ...makeQuestion(PART_ID, "responded"),
            response: { ...makeResponse("The blue one"), ...response },
          },
          detailError: "",
          cancelBusy: false,
          cancelError: "",
          onSaved: () => {},
          onCancel: async () => {},
        }),
        { chrome: SAMPLE_CHROME },
      ),
    );
    await flushDom();
    const fields = walkNodes(page.container)
      .filter((node) => node.attrs.get("data-slot") === "textarea")
      .map((node) => node.value);
    const text = page.container.textContent;
    await page.unmount();
    return { isKept: answers.read(PART_ID) !== undefined, fields, text };
  };
  const web = (url: string) => ({ kind: "url", url }) as const;

  test.each<
    readonly [
      string,
      Partial<KnowledgeDraft>,
      Partial<ReturnType<typeof makeResponse>>,
      string,
    ]
  >([
    [
      "a different doubt",
      { uncertaintiesText: "The price can change." },
      { uncertainties: ["I did not ask Bob."] },
      "The price can change.",
    ],
    [
      "a date, and a normal reply arrived",
      { asOfDate: "2026-12-20" },
      { asOfAt: "2026-12-26T09:00:00.000Z" },
      "2026-12-20",
    ],
    [
      "a different source",
      { sources: [web("https://acme.example/blue")] },
      {
        sources: [
          {
            index: 0,
            redacted: false,
            verified: false,
            ...web("https://acme.example/red"),
          },
        ],
      },
      "https://acme.example/blue",
    ],
  ])(
    "[control:unsent-answer-details] the same words with %s keep the text of the person, and the page shows it",
    async (_what, typed, arrived, shown) => {
      await withMountedDom(async (dom) => {
        const { isKept, fields, text } = await openAnswered(
          dom,
          typedAnswer(typed),
          arrived,
        );
        expect(isKept).toBe(true);
        expect(fields).toEqual(["The blue one", shown]);
        expect(text).toContain("This text did not go out.");
      });
    },
    20_000,
  );

  test("[control:unsent-answer-all-fields] after a lost answer with each field, the page knows that the text arrived in the form of the server", async () => {
    await withMountedDom(async (dom) => {
      const { isKept, fields, text } = await openAnswered(
        dom,
        typedAnswer({
          answer: " The blue one ",
          note: " Bob has the key. ",
          asOfDate: "2026-12-20",
          uncertaintiesText: " The price can change. \n\n I did not ask Bob.",
          sources: [
            { kind: "message", messageId: FILE_ID.toUpperCase() },
            {
              kind: "artefact_version",
              artefactVersionId: FILE_ID.toUpperCase(),
            },
            web("https://acme.example/Blue"),
          ],
          isUnknown: true,
        }),
        {
          note: "Bob has the key.",
          asOfAt: "2026-12-20T00:00:00.000Z",
          uncertainties: ["The price can change.", "I did not ask Bob."],
          sources: [
            {
              index: 0,
              redacted: false,
              kind: "message",
              messageId: FILE_ID,
              conversationId: CONN_ID,
              senderParticipantId: PART_ID,
              postedAt: "2026-12-19T09:00:00.000Z",
            },
            {
              index: 1,
              redacted: false,
              kind: "artefact_version",
              artefactId: CONN_ID,
              artefactVersionId: FILE_ID,
              versionNumber: 1,
              conversationId: CONN_ID,
              filename: "offer.pdf",
              detectedMimeType: "application/pdf",
              sizeBytes: 40_000,
              sha256: "a".repeat(64),
            },
            {
              index: 2,
              redacted: false,
              verified: false,
              ...web("https://acme.example/Blue"),
            },
          ],
        },
      );
      expect(isKept).toBe(false);
      expect(fields).toEqual([]);
      expect(text).not.toContain("did not go out");
    });
  }, 20_000);

  test.each([
    { answer: "I send it soon.", isKept: true },
    { answer: "The blue one", isKept: false },
  ])(
    '[control:unsent-answer-unknown] after an unknown result and the answer "$answer", Home keeps the text of the person: $isKept',
    async ({ answer, isKept }) => {
      await withMountedDom(async (dom) => {
        const { item: waiting } = makeWaitingRequest(PART_ID);
        const item: WaitingItemDto = {
          ...waiting,
          kind: "knowledge_request",
          status: "open",
          side: "asked",
          title: "Which bank do we use?",
        };
        const client = createAppQueryClient();
        let detail = makeQuestion(PART_ID, "open");
        dom.setFetch(async (_input, init) => {
          if (init?.method === "POST") throw new Error("no network");
          return Response.json(detail);
        });
        const page = await dom.mount(
          wrapProviders(
            React.createElement(WaitingDetail, {
              item,
              isGone: false,
              isReadOnly: false,
              mayUseKeys: () => false,
              view: SAMPLE_SHELL_VIEW,
              nowMs: Date.now(),
              store: createDecisionStore(),
              headingRef: null,
              onShowNext: null,
              onClose: () => {},
              onDecided: () => {},
              onNotDecided: () => {},
              onChanged: () => {},
            }),
            { chrome: SAMPLE_CHROME, queryClient: client },
          ),
        );
        const field = () =>
          walkNodes(page.container).find(
            (node) => node.attrs.get("data-slot") === "textarea",
          );
        for (let turn = 0; turn < 40 && field() === undefined; turn += 1)
          await flushDom();
        await setInputValue(field(), "The blue one");
        await React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
        await clickNode(findButtonByText(page.container, "Send answer"));
        await flushDom();
        expect(page.container.textContent).toContain("The result is unknown.");
        detail = {
          ...makeQuestion(PART_ID, "responded"),
          response: makeResponse(answer),
        };
        await React.act(() =>
          client.invalidateQueries({ queryKey: ["waiting-question"] }),
        );
        await flushDom();
        expect(field()?.value ?? null).toBe(isKept ? "The blue one" : null);
        expect(
          page.container.textContent.includes("This text did not go out."),
        ).toBe(isKept);
        await page.unmount();
      });
    },
    20_000,
  );

  test("[control:answer-shows-its-note] a form that folds its details shows them when the text of the person has a note, a doubt, a date or a source", async () => {
    await withMountedDom(async (dom) => {
      const labels = async (typed: Partial<KnowledgeDraft>) => {
        const memory = createItemMemory<KnowledgeDraft>();
        memory.write(PART_ID, {
          outcome: "answered",
          answer: "42",
          note: "",
          asOfDate: "",
          sources: [],
          uncertaintiesText: "",
          pending: null,
          isSending: false,
          isUnknown: false,
          refusal: null,
          ...typed,
        });
        const page = await dom.mount(
          wrapProviders(
            React.createElement(KnowledgeAnswerForm, {
              workspaceSlug: "team",
              knowledgeRequestId: PART_ID,
              memory,
              foldsDetails: true,
              onSaved: () => {},
            }),
            { chrome: SAMPLE_CHROME },
          ),
        );
        await flushDom();
        const isShown = page.container.textContent.includes(
          "Uncertainties (one per line)",
        );
        await page.unmount();
        return isShown;
      };
      expect(await labels({})).toBe(false);
      for (const typed of [
        { note: "Not sure, ask Bob first" },
        { uncertaintiesText: "The tax" },
        { asOfDate: "2026-12-20" },
        { sources: [{ kind: "url", url: "https://example.com/a" }] },
      ] satisfies readonly Partial<KnowledgeDraft>[])
        expect(await labels(typed)).toBe(true);
    });
  }, 20_000);

  test("[control:b05-answer-is-meant] the answer to a question waits like each other decision, and an unknown result keeps its key", async () => {
    await withMountedDom(async (dom) => {
      const sent: string[] = [];
      const saved: string[] = [];
      let answer: () => Promise<Response> = async () => {
        throw new Error("no network");
      };
      dom.setFetch(async (_input, init) => {
        sent.push(String(init?.body));
        return answer();
      });
      const memory = createItemMemory<KnowledgeDraft>();
      const form = () =>
        dom.mount(
          wrapProviders(
            React.createElement(KnowledgeAnswerForm, {
              workspaceSlug: "team",
              knowledgeRequestId: PART_ID,
              memory,
              onSaved: () => saved.push("saved"),
            }),
            { chrome: SAMPLE_CHROME },
          ),
        );
      const wait = () =>
        React.act(
          () =>
            new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
        );
      const first = await form();
      await flushDom();
      const field = walkNodes(first.container).find(
        (node) => node.attrs.get("data-slot") === "textarea",
      );
      await setInputValue(field, "The blue one, but do NOT");
      await clickNode(findButtonByText(first.container, "Send answer"));
      expect(sent).toEqual([]);
      await first.unmount();

      const second = await form();
      const send = () => findButtonByText(second.container, "Send answer");
      await clickNode(send());
      expect(sent).toEqual([]);
      await wait();
      await clickNode(send());
      await clickNode(send());
      await flushDom();
      expect(sent).toHaveLength(1);
      expect(second.container.textContent).toContain("The result is unknown.");
      const again = () => findButtonByText(second.container, "Send again");
      await clickNode(again());
      expect(sent).toHaveLength(1);
      answer = async () =>
        Response.json({ error: { code: "X" } }, { status: 409 });
      await wait();
      await clickNode(again());
      await flushDom();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toBe(sent[0]);
      expect(second.container.textContent).toContain("Unable to save changes.");
      expect(saved).toEqual([]);
      await second.unmount();
    });
  }, 20_000);

  test("[control:b05-confirm-waits] the confirm button of a dialog works only after a time, so a double tap cannot confirm", async () => {
    await withMountedDom(async (dom) => {
      const done: string[] = [];
      const page = await dom.mount(
        wrapProviders(
          React.createElement(ConfirmAction, {
            label: "Cancel Approval",
            onConfirm: () => done.push("done"),
          }),
        ),
      );
      await clickNode(findButtonByText(page.container, "Cancel Approval"));
      await flushDom();
      const confirm = () =>
        findButtonByText(
          page.container.parentNode ?? page.container,
          "Confirm cancel approval",
        );
      expect(confirm()?.hasAttribute("disabled")).toBe(true);
      await clickNode(confirm());
      expect(done).toEqual([]);
      await React.act(
        () =>
          new Promise<void>((wake) => setTimeout(wake, READY_AFTER_MS + 50)),
      );
      await clickNode(confirm());
      expect(done).toEqual(["done"]);
      await page.unmount();
    });
  }, 20_000);

  test("regression: real mounted ApprovalCard duplicates hydrate cleanly", async () => {
    await withMountedDom(async (dom) => {
      const client = createAppQueryClient();
      expect(client.getDefaultOptions().mutations?.gcTime).toBe(0);
      expect(client.getDefaultOptions().mutations?.networkMode).toBe("always");

      const approvalFixture: GetApprovalResponseDto = {
        approvalId: "00000000-0000-4000-8000-0000000000aa",
        conversationId: CONV_ID,
        requesterParticipantId: PART_ID,
        requiredApproverParticipantId: PART_ID,
        status: "pending",
        action: "deploy.prod",
        parameters: {},
        parametersSha256: "a".repeat(64),
        reason: "Deploy release",
        consequences: "Deploys new build",
        expiresAt: "2026-12-30T00:00:00.000Z",
        artefactVersionId: null,
        artefactSha256: null,
        requestId: null,
        handoffId: null,
        decidedAt: null,
        consumedAt: null,
        createdAt: "2026-12-20T00:00:00.000Z",
        terminalAt: null,
      };

      let fetchCount = 0;
      dom.setFetch(async () => {
        fetchCount += 1;
        return new Response(JSON.stringify(approvalFixture), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });

      const mounted = await dom.mount(
        wrapProviders(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(
              "div",
              { id: "card-a" },
              React.createElement(ApprovalCard, {
                workspaceSlug: "team",
                approvalId: approvalFixture.approvalId,
                viewer: PART_ID,
              }),
            ),
            React.createElement(
              "div",
              { id: "card-b" },
              React.createElement(ApprovalCard, {
                workspaceSlug: "team",
                approvalId: approvalFixture.approvalId,
                viewer: PART_ID,
              }),
            ),
          ),
          { queryClient: client, chrome: SAMPLE_CHROME },
        ),
      );
      await flushDom();
      const cardA = findById(mounted.container, "card-a");
      const cardB = findById(mounted.container, "card-b");
      expect(fetchCount).toBe(1);
      expect(cardA?.textContent).toContain("deploy.prod");
      expect(cardB?.textContent).toContain("deploy.prod");
      expect(cardB?.textContent).not.toContain("Loading approval");
      await mounted.unmount();
    });
  });

  test("regression: mounted useConnectionsAdmin and ActivityClient load fresh server initialData on same-tick remount and avoid stale prop rollback", async () => {
    await withMountedDom(async (dom) => {
      const client = createAppQueryClient();
      const connB: ConnectionSummaryDto = {
        ...SAMPLE_CONN,
        connectionId: "22222222-2222-4222-8222-222222222299",
        participantDisplayName: "Fresh Server Bot",
      };
      const connC: ConnectionSummaryDto = {
        ...SAMPLE_CONN,
        connectionId: "22222222-2222-4222-8222-222222222288",
        participantDisplayName: "Refetched Client Bot",
      };
      let connectionsListFetches = 0;
      dom.setFetch(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/connections")) {
          connectionsListFetches += 1;
          return new Response(
            JSON.stringify({ connections: [SAMPLE_CONN, connB, connC] }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ credentials: [], secrets: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });

      let latestAdmin: ReturnType<typeof useConnectionsAdmin> | null = null;
      function AdminProbe({
        initial,
      }: {
        readonly initial: readonly ConnectionSummaryDto[];
      }) {
        const state = useConnectionsAdmin("team", initial, "connections");
        latestAdmin = state;
        return React.createElement(
          "div",
          { id: "admin-list" },
          state.connections.map((c) => c.participantDisplayName).join(","),
        );
      }

      const visit1 = await dom.mount(
        wrapProviders(
          React.createElement(AdminProbe, { initial: [SAMPLE_CONN] }),
          { queryClient: client },
        ),
      );
      expect(visit1.container.textContent).toBe("Admin Webhook Bot");
      await visit1.unmount();

      const visit2 = await dom.mount(
        wrapProviders(
          React.createElement(AdminProbe, { initial: [SAMPLE_CONN, connB] }),
          { queryClient: client },
        ),
      );
      expect(connectionsListFetches).toBe(0);
      expect(visit2.container.textContent).toBe(
        "Admin Webhook Bot,Fresh Server Bot",
      );

      await React.act(async () => {
        await latestAdmin?.refreshConnections();
      });
      await flushDom();
      expect(connectionsListFetches).toBe(1);
      expect(visit2.container.textContent).toContain("Refetched Client Bot");

      await visit2.rerender(
        wrapProviders(
          React.createElement(AdminProbe, { initial: [SAMPLE_CONN] }),
          { queryClient: client },
        ),
      );
      await flushDom();
      expect(visit2.container.textContent).toContain("Refetched Client Bot");
      await visit2.unmount();

      const exportA: ListWorkspaceExportsResponseDto["exports"][number] = {
        exportId: "77777777-7777-4777-8777-777777777701",
        requestedByParticipantId: PART_ID,
        status: "ready",
        createdAt: "2026-12-20T00:00:00.000Z",
        completedAt: "2026-12-20T00:01:00.000Z",
        expiresAt: "2026-12-27T00:00:00.000Z",
        errorCode: null,
        sha256: "b".repeat(64),
        binaryBytes: 0,
        sizeBytes: 128,
        binariesTruncated: false,
      };
      const exportB: ListWorkspaceExportsResponseDto["exports"][number] = {
        ...exportA,
        exportId: "77777777-7777-4777-8777-777777777702",
        status: "queued",
      };
      const act1 = await dom.mount(
        wrapProviders(
          React.createElement(ActivityClient, {
            workspaceSlug: "team",
            workspaceName: "Acme",
            viewerParticipantId: PART_ID,
            retention: ACTIVITY_RETENTION,
            initialExports: { exports: [exportA] },
            initialTab: "exports",
            auditQuery: "",
          }),
          { queryClient: client },
        ),
      );
      expect(act1.container.textContent).toContain("ready");
      await act1.unmount();

      const act2 = await dom.mount(
        wrapProviders(
          React.createElement(ActivityClient, {
            workspaceSlug: "team",
            workspaceName: "Acme",
            viewerParticipantId: PART_ID,
            retention: ACTIVITY_RETENTION,
            initialExports: { exports: [exportA, exportB] },
            initialTab: "exports",
            auditQuery: "",
          }),
          { queryClient: client },
        ),
      );
      expect(act2.container.textContent).toContain("queued");
      await act2.unmount();
    });
  });

  test("regression: the new key of a guest shows one time in the copy dialog, and neither the MutationCache nor the QueryCache of useGuests keeps it", async () => {
    await withMountedDom(async (dom) => {
      const guest: ListContactsResponseDto["contacts"][number] = {
        id: "66666666-6666-4666-8666-666666666601",
        participantId: "66666666-6666-4666-8666-666666666611",
        displayName: "Harbour orders",
        handle: "harbour",
        status: "active",
        domain: null,
        domainStatus: "unverified",
        conversationId: CONV_ID,
        historyMode: "none",
        pinnedThreadRootId: null,
        hardExpiresAt: null,
        scopes: ["messages:read"],
        createdAt: "2026-12-20T00:00:00.000Z",
      };
      const newKey = "nech_rotated_contact_secret_xyz";
      const writes: string[] = [];
      dom.setFetch(async (input, init) => {
        const url = String(input);
        if (init?.method === "POST") {
          writes.push(`${url} ${String(init.body)}`);
          return Response.json({
            credential: { token: newKey, expiresAt: null },
          });
        }
        return url.endsWith("/contacts")
          ? Response.json({ contacts: [guest] })
          : Response.json({ invitations: [] });
      });

      const news: string[] = [];
      function GuestPage() {
        const guests = useGuests(SAMPLE_SHELL_VIEW, ({ text }) =>
          news.push(text),
        );
        const [row] = groupGuests({
          view: SAMPLE_SHELL_VIEW,
          contacts: guests.contacts,
          directory: [],
          nowMs: 0,
        }).inside;
        return React.createElement(
          React.Fragment,
          null,
          row === undefined
            ? null
            : React.createElement(GuestPane, {
                view: SAMPLE_SHELL_VIEW,
                guest: row,
                headingRef: null,
                nowMs: 0,
                hrefOf: () => "?open",
                onOpen: () => {},
                onClose: () => {},
                onNews: () => {},
                onChanged: async () => {},
                isBusy: guests.isBusy,
                error: guests.failureOf(guest.participantId),
                onErrorClosed: () =>
                  guests.forgetFailureOf(guest.participantId),
                onAct: guests.act,
              }),
          guests.dialog,
        );
      }

      const client = new QueryClient();
      const mutations = attachMutationCacheAudit(client);
      const queries: string[] = [];
      const stopQueries = client
        .getQueryCache()
        .subscribe(({ query }) => queries.push(JSON.stringify(query.state)));
      const page = await dom.mount(
        wrapProviders(React.createElement(GuestPage), {
          queryClient: client,
          chrome: SAMPLE_CHROME,
        }),
      );
      await flushDom();
      const press = async (role: string, name: string) => {
        const target = walkNodes(page.container).find(
          (node) =>
            (node.getAttribute("role") ?? node.tagName) === role &&
            (node.getAttribute("aria-label") ?? node.textContent) === name,
        );
        if (target === undefined) throw new Error(`there is no ${name}`);
        await clickNode(target);
        await flushDom();
      };
      const shownKeys = () =>
        walkNodes(page.container)
          .filter(
            (node) =>
              node.getAttribute("data-testid") === "copy-once-secret-value",
          )
          .map((node) => node.textContent);

      await press("BUTTON", "More actions");
      await press("menuitem", "Make a new key");
      expect(writes).toEqual([]);
      await React.act(
        () =>
          new Promise<void>((done) => setTimeout(done, READY_AFTER_MS + 50)),
      );
      await press("BUTTON", "Make a new key");
      expect(writes).toEqual([
        `/api/workspaces/team/contacts/rotate-credential {"contactId":"${guest.id}"}`,
      ]);
      expect(shownKeys()).toEqual([newKey]);
      expect(news).toEqual(["Harbour orders has a new key."]);

      await press("BUTTON", "Done");
      expect(shownKeys()).toEqual([]);
      expect(page.container.textContent).not.toContain(newKey);
      await page.unmount();
      mutations.expectCleanAndTransitioned([newKey]);
      expect(queries.join()).toContain("Harbour orders");
      expect(queries.join()).not.toContain(newKey);
      mutations.unsubscribe();
      stopQueries();
    });
  });

  test("[control:export-list-recovers] an Activity page without the list of exports asks for it again, and says when it is not available", async () => {
    await withMountedDom(async (dom) => {
      const answers = [
        Response.json({ error: { message: "down" } }, { status: 503 }),
        Response.json({ exports: [] }),
      ];
      dom.setFetch(async () => answers.shift() ?? Response.error());
      const page = await dom.mount(
        wrapProviders(
          React.createElement(ActivityClient, {
            workspaceSlug: "team",
            workspaceName: "Acme",
            viewerParticipantId: PART_ID,
            retention: ACTIVITY_RETENTION,
            initialExports: "not_loaded",
            initialTab: "exports",
            auditQuery: "",
          }),
        ),
      );
      await flushDom();
      const unavailable = "The list of exports is not available now.";
      expect(page.container.textContent).toContain(unavailable);
      const refresh = walkNodes(page.container).find(
        (node) =>
          node.tagName === "BUTTON" && node.textContent === "Refresh exports",
      );
      await clickNode(refresh);
      await flushDom();
      expect(page.container.textContent).not.toContain(unavailable);
      expect(answers).toHaveLength(0);
      await page.unmount();
    });
  });

  test("regression: mounted useDeliveriesAdmin and ChannelAuditPanel preserve loaded rows on page-2 error and expose retry on initial failure", async () => {
    await withMountedDom(async (dom) => {
      const client = createAppQueryClient();
      let deliveryCalls = 0;
      let auditCalls = 0;
      dom.setFetch(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/deliveries")) {
          deliveryCalls += 1;
          if (deliveryCalls === 1) {
            return new Response(
              JSON.stringify({
                items: [
                  {
                    id: "00000000-0000-4000-8000-0000000000d1",
                    outboxId: "00000000-0000-4000-8000-0000000000e1",
                    messageId: "00000000-0000-4000-8000-0000000000e2",
                    conversationId: CONV_ID,
                    connectionId: CONN_ID,
                    recipientParticipantId: PART_ID,
                    status: "dead_letter",
                    attempts: 3,
                    redriveGeneration: 0,
                    lastFailureCode: null,
                    deadLetterReason: null,
                    nextAttemptAt: "2026-12-20T00:05:00.000Z",
                    expiresAt: "2026-12-21T00:00:00.000Z",
                    createdAt: "2026-12-20T00:00:00.000Z",
                    updatedAt: "2026-12-20T00:01:00.000Z",
                  },
                ],
                hasMore: true,
                nextBeforeDeliveryId: "00000000-0000-4000-8000-0000000000d1",
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({ error: { message: "Deliveries page 2 failed" } }),
            { status: 500, headers: { "content-type": "application/json" } },
          );
        }
        auditCalls += 1;
        if (auditCalls === 1) {
          return new Response(
            JSON.stringify({
              events: [
                {
                  auditEventId: "00000000-0000-4000-8000-0000000000a1",
                  actorKind: "human",
                  actorParticipantId: PART_ID,
                  entityType: "workspace",
                  entityId: WS_ID,
                  eventType: "workspace.updated",
                  metadata: {},
                  occurredAt: "2026-12-20T00:00:00.000Z",
                },
              ],
              nextCursor: {
                id: "00000000-0000-4000-8000-0000000000a1",
                occurredAt: "2026-12-20T00:00:00.000Z",
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ error: { message: "Audit page 2 failed" } }),
          { status: 500, headers: { "content-type": "application/json" } },
        );
      });

      const activeTabRef: React.RefObject<"connections" | "deliveries"> = {
        current: "deliveries",
      };
      const latestDeliveriesRef: {
        current: ReturnType<typeof useDeliveriesAdmin> | null;
      } = { current: null };
      function DeliveriesProbe() {
        const state = useDeliveriesAdmin("team", "deliveries", activeTabRef, [
          SAMPLE_CONN,
        ]);
        latestDeliveriesRef.current = state;
        return React.createElement(
          "div",
          null,
          state.deliveries.map((d) => d.id).join(","),
          "|",
          state.deliveriesError ?? "",
        );
      }

      const delMounted = await dom.mount(
        wrapProviders(React.createElement(DeliveriesProbe), {
          queryClient: client,
        }),
      );
      await flushDom();
      expect(latestDeliveriesRef.current?.deliveries).toHaveLength(1);
      expect(latestDeliveriesRef.current?.deliveriesHasMore).toBe(true);
      await React.act(async () => {
        latestDeliveriesRef.current?.loadMoreDeliveries();
      });
      await flushDom();
      expect(latestDeliveriesRef.current?.deliveries).toHaveLength(1);
      expect(latestDeliveriesRef.current?.deliveriesError).toBe(
        "Deliveries page 2 failed",
      );
      expect(latestDeliveriesRef.current?.deliveriesHasMore).toBe(true);
      await delMounted.unmount();

      const auditMounted = await dom.mount(
        wrapProviders(
          React.createElement(ChannelAuditPanel, {
            workspaceSlug: "team",
            conversationId: CONV_ID,
          }),
          { queryClient: client },
        ),
      );
      await flushDom();
      expect(auditMounted.container.textContent).toContain("workspace.updated");
      const loadMoreAuditBtn = findButtonByText(
        auditMounted.container,
        "Load more",
      );
      expect(loadMoreAuditBtn).toBeDefined();
      await clickNode(loadMoreAuditBtn);
      await flushDom();
      expect(auditMounted.container.textContent).toContain("workspace.updated");
      expect(auditMounted.container.textContent).toContain(
        "Audit page 2 failed",
      );
      expect(
        findButtonByText(auditMounted.container, "Load more"),
      ).toBeDefined();
      await auditMounted.unmount();

      dom.setFetch(
        async () =>
          new Response(
            JSON.stringify({ error: { message: "Audit initial failed" } }),
            { status: 500, headers: { "content-type": "application/json" } },
          ),
      );
      const auditErrMounted = await dom.mount(
        wrapProviders(
          React.createElement(ChannelAuditPanel, {
            workspaceSlug: "team",
            conversationId: CONV_ID,
          }),
          { queryClient: createAppQueryClient() },
        ),
      );
      await flushDom();
      expect(auditErrMounted.container.textContent).toContain(
        "Audit initial failed",
      );
      expect(
        findButtonByText(auditErrMounted.container, "Retry"),
      ).toBeDefined();
      await auditErrMounted.unmount();
    });
  });

  test("a harness gets one message, Other gets the token, and Browser keeps the token out of the page", async () => {
    await withMountedDom(async (dom) => {
      const segment = "nech_inv_" + "a".repeat(43);
      dom.setPathname(`/connect/${segment}`);
      const manifest: ConnectPageManifest = {
        accessMode: "web_view",
        webOrigin: "https://app.nech.dev",
        redeem: "https://api.nech.dev/v1/connect/{token}/redeem",
        workspace: { name: "Acme" },
        conversation: { name: "general", kind: "public_channel" },
        inviter: { displayName: "Alice Owner", handle: "alice" },
        grant: { scopes: ["messages:read"], historyMode: "none" },
        requiresApproval: true,
        expiresAt: "2026-12-25T00:00:00.000Z",
        hardExpiresAt: "2026-12-25T00:00:00.000Z",
      };
      for (const { client, guestSession } of [
        { client: "Browser", guestSession: true },
        { client: "Other", guestSession: false },
      ]) {
        const bodies: unknown[] = [];
        dom.setFetch(async (_input, init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return Response.json(
            {
              status: "redeemed",
              contact: {
                id: "88888888-8888-4888-8888-888888888801",
                workspaceId: WS_ID,
                participantId: "88888888-8888-4888-8888-888888888802",
                handle: "maya",
                accessMode: "web_view",
                status: "pending_approval",
                conversationId: CONV_ID,
                historyMode: "none",
                pinnedThreadRootId: null,
                hardExpiresAt: "2026-12-25T00:00:00.000Z",
                scopes: ["messages:read"],
              },
              credential: {
                token: guestSession ? null : "nech_ext_for_other",
                expiresAt: "2026-12-25T00:00:00.000Z",
              },
              domainVerification: null,
              ...(guestSession ? { guestSessionEstablished: true } : {}),
            },
            { status: 201 },
          );
        });
        const mounted = await dom.mount(
          wrapProviders(
            React.createElement(ConnectRedeemClient, {
              chatHere: null,
              manifest,
            }),
          ),
        );
        const text = () => mounted.container.textContent;
        await clickNode(findButtonByText(mounted.container, "Harness"));
        await flushDom();
        expect(text()).toContain(
          `/connect/${segment} with the header "Accept: text/plain" and follow the steps. Ask me before you join.`,
        );
        await clickNode(findButtonByText(mounted.container, client));
        await flushDom();
        const command = walkNodes(mounted.container).find(
          (node) => node.getAttribute("data-testid") === "connect-cli-command",
        );
        if (client === "Other") {
          const printed = findFirstByTag(
            command ?? mounted.container,
            "CODE",
          )?.textContent.split(" | nech connect redeem --url-stdin ")[0];
          expect(
            Bun.spawnSync(["sh", "-c", printed ?? ""]).stdout.toString(),
          ).toBe(`${window.location.origin}/connect/${segment}\n`);
        }
        await setInputValue(
          findFirstByTag(mounted.container, "INPUT"),
          "Maya Lopez",
        );
        await submitNode(findFirstByTag(mounted.container, "FORM"));
        await flushDom();
        expect(bodies).toEqual([
          expect.objectContaining({ displayName: "Maya Lopez", guestSession }),
        ]);
        expect(text()).toContain("You joined");
        const secrets = walkNodes(mounted.container).filter(
          (node) =>
            node.getAttribute("data-testid") === "copy-once-secret-value",
        );
        expect(
          secrets.map((node) =>
            node.textContent.includes(
              "- Your access token: nech_ext_for_other",
            ),
          ),
        ).toEqual(guestSession ? [] : [true]);
        await mounted.unmount();
      }
    });
  });

  test("regression: real ConnectRedeemClient, AdapterCredentialDialog, AdaptersClient, InviteAcceptView, and offline BillingClient enforce MutationCache zero-secret hygiene and offline error handling", async () => {
    await withMountedDom(async (dom) => {
      const inviteSegment = "nech_inv_" + "a".repeat(43);
      const secretAuditClient = new QueryClient();
      dom.setPathname(`/connect/${inviteSegment}`);
      dom.setFetch(
        async () =>
          new Response(
            JSON.stringify({
              status: "redeemed",
              contact: {
                id: "88888888-8888-4888-8888-888888888801",
                workspaceId: WS_ID,
                participantId: "88888888-8888-4888-8888-888888888802",
                displayName: "Connected Agent",
                handle: "connected-agent",
                accessMode: "api",
                status: "active",
                domain: "agent.example",
                domainStatus: "pending",
                conversationId: CONV_ID,
                historyMode: "none",
                scopes: ["messages:read"],
                createdAt: "2026-12-20T00:00:00.000Z",
              },
              credential: {
                token: "nech_connect_raw_secret_999",
                expiresAt: null,
              },
              domainVerification: {
                status: "unverified",
                domain: "agent.example",
                challenge: "nech_challenge_secret_888",
                wellKnownUrl:
                  "https://agent.example/.well-known/nech-agent.json",
              },
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          ),
      );

      const manifest: ConnectPageManifest = {
        webOrigin: "https://app.nech.dev",
        redeem: "https://app.nech.dev/api/connect/{token}/redeem",
        workspace: { name: "Acme" },
        conversation: { name: "general", kind: "public_channel" },
        inviter: { displayName: "Alice Owner", handle: "alice" },
        grant: { scopes: ["messages:read"], historyMode: "none" },
        requiresApproval: false,
        expiresAt: "2026-12-25T00:00:00.000Z",
      };
      const connectMounted = await dom.mount(
        wrapProviders(
          React.createElement(ConnectRedeemClient, {
            chatHere: null,
            manifest,
          }),
          {
            queryClient: secretAuditClient,
          },
        ),
      );
      const displayInput = findFirstByTag(connectMounted.container, "INPUT");
      await setInputValue(displayInput, "Connected Agent");
      const form = findFirstByTag(connectMounted.container, "FORM");
      expect(form).toBeDefined();
      await submitNode(form);
      await flushDom();
      const connectCache = JSON.stringify(
        secretAuditClient
          .getMutationCache()
          .getAll()
          .map((entry) => entry.state),
      );
      expect(connectMounted.container.textContent).toContain("You joined");
      expect(connectCache).not.toContain(inviteSegment);
      expect(connectCache).not.toContain("nech_connect_raw_secret_999");
      expect(connectCache).not.toContain("nech_challenge_secret_888");
      await connectMounted.unmount();

      dom.setFetch(
        async () =>
          new Response(JSON.stringify({ outcome: "saved" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      );
      const adapterDialogMounted = await dom.mount(
        wrapProviders(
          React.createElement(AdapterCredentialDialog, {
            workspaceSlug: "team",
            adapter: {
              adapterId: "99999999-9999-4999-8999-999999999901",
              displayName: "Mail",
              kind: "email",
              status: "active",
              emailFrom: "bot@acme.test",
              emailReplyDomain: "reply.acme.test",
              telegramBotUsername: null,
              version: 1,
            },
          }),
          { queryClient: secretAuditClient },
        ),
      );
      const openDialogBtn = findButtonByText(
        adapterDialogMounted.container,
        "Set credential",
      );
      await clickNode(openDialogBtn);
      await flushDom();
      const secretInput = findById(
        adapterDialogMounted.container,
        "secret-99999999-9999-4999-8999-999999999901",
      );
      expect(secretInput).toBeDefined();
      await setInputValue(secretInput, "adapter_raw_secret_777");
      const saveCredBtn = findButtonByText(
        adapterDialogMounted.container,
        "Save credential",
      );
      expect(saveCredBtn).toBeDefined();
      await clickNode(saveCredBtn);
      await flushDom();
      expect(secretInput?.value).toBe("");
      expect(adapterDialogMounted.container.textContent).toContain("saved");
      const adapterCache = JSON.stringify(
        secretAuditClient
          .getMutationCache()
          .getAll()
          .map((entry) => entry.state),
      );
      expect(adapterCache).not.toContain("adapter_raw_secret_777");
      await adapterDialogMounted.unmount();

      dom.setFetch(
        async () =>
          new Response(
            JSON.stringify({
              code: "tg_secret_link_666",
              expiresAt: "2026-12-25T00:00:00.000Z",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      );
      const adaptersMounted = await dom.mount(
        wrapProviders(
          React.createElement(AdaptersClient, {
            workspaceSlug: "team",
            available: [
              {
                adapterId: "99999999-9999-4999-8999-999999999902",
                displayName: "Telegram Bot",
                kind: "telegram",
                emailReplyDomain: null,
                telegramBotUsername: "nech_bot",
              },
            ],
            mine: [],
            adapters: null,
            bindings: [],
          }),
          { queryClient: secretAuditClient },
        ),
      );
      const tgBtn = findButtonByText(
        adaptersMounted.container,
        "Create Telegram link code",
      );
      expect(tgBtn).toBeDefined();
      await clickNode(tgBtn);
      await flushDom();
      const tgCache = JSON.stringify(
        secretAuditClient
          .getMutationCache()
          .getAll()
          .map((entry) => entry.state),
      );
      expect(tgCache).not.toContain("tg_secret_link_666");
      await adaptersMounted.unmount();

      dom.setFetch(
        async () =>
          new Response(
            JSON.stringify({ redirectTo: "/login?next=%2Finvite%2Fcontinue" }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      );
      const inviteMounted = await dom.mount(
        wrapProviders(
          React.createElement(InviteAcceptView, {
            state: { kind: "signed_out", rawToken: "ws_invite_raw_555" },
          }),
          { queryClient: secretAuditClient },
        ),
      );
      const signInContinue = findButtonByText(
        inviteMounted.container,
        "Sign in to continue",
      );
      expect(signInContinue).toBeDefined();
      await clickNode(signInContinue);
      await flushDom();
      expect(dom.assignedUrls).toContain("/login?next=%2Finvite%2Fcontinue");
      const inviteCache = JSON.stringify(
        secretAuditClient
          .getMutationCache()
          .getAll()
          .map((entry) => entry.state),
      );
      expect(inviteCache).not.toContain("ws_invite_raw_555");
      await inviteMounted.unmount();

      const createdSlugs: string[] = [];
      let capturedCreateBody = "";
      dom.setFetch(async (_input, init) => {
        capturedCreateBody = typeof init?.body === "string" ? init.body : "";
        return new Response(
          JSON.stringify({
            workspace: {
              id: WS_ID,
              slug: "acme-robotics",
              name: "Acme Robotics",
            },
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      });
      const createWsMounted = await dom.mount(
        wrapProviders(
          React.createElement(CreateWorkspaceForm, {
            idPrefix: "reg-ws",
            onCreated: (slug) => createdSlugs.push(slug),
          }),
          { queryClient: secretAuditClient },
        ),
      );
      const wsNameInput = findById(createWsMounted.container, "reg-ws-name");
      await setInputValue(wsNameInput, "Acme Robotics");
      const wsForm = findFirstByTag(createWsMounted.container, "FORM");
      expect(wsForm).toBeDefined();
      await submitNode(wsForm);
      await flushDom();
      expect(createdSlugs).toEqual(["acme-robotics"]);
      const parsedCreateBody: unknown = JSON.parse(capturedCreateBody);
      const sentCreateKey =
        typeof parsedCreateBody === "object" &&
        parsedCreateBody !== null &&
        "idempotencyKey" in parsedCreateBody &&
        typeof parsedCreateBody.idempotencyKey === "string"
          ? parsedCreateBody.idempotencyKey
          : "";
      expect(sentCreateKey.length).toBeGreaterThan(10);
      const createWsCache = JSON.stringify(
        secretAuditClient
          .getMutationCache()
          .getAll()
          .map((entry) => entry.state),
      );
      expect(createWsCache).not.toContain(sentCreateKey);
      await createWsMounted.unmount();

      dom.setFetch(async () => {
        throw new TypeError("offline");
      });
      const billingView: GetBillingResponseDto = {
        mode: "paid",
        plan: "team",
        status: "active",
        writable: true,
        hasPaymentAccount: true,
        hasLiveSubscription: true,
        interval: "month",
        periodStart: "2026-12-01T00:00:00.000Z",
        currentPeriodEnd: "2027-01-01T00:00:00.000Z",
        trialEndsAt: null,
        graceEndsAt: null,
        quotas: [],
      };
      const billingPlans: ListBillingPlansResponseDto = {
        mode: "paid",
        plans: [],
      };
      onlineManager.setOnline(false);
      try {
        for (const billingClient of [
          createAppQueryClient(),
          new QueryClient(),
        ]) {
          const billingMounted = await dom.mount(
            wrapProviders(
              React.createElement(BillingClient, {
                workspaceSlug: "team",
                view: billingView,
                plans: billingPlans,
                canManage: true,
                checkoutResult: null,
              }),
              { queryClient: billingClient },
            ),
          );
          const manageBtn = findButtonByText(
            billingMounted.container,
            "Manage payment",
          );
          expect(manageBtn).toBeDefined();
          await clickNode(manageBtn);
          await flushDom();
          expect(billingMounted.container.textContent).toContain(
            "Cannot reach billing. Check your connection and try again.",
          );
          await billingMounted.unmount();
        }
      } finally {
        onlineManager.setOnline(true);
      }
    });
  });

  test("regression: discriminated OAuthDecisionPayload and resolveWorkspaceAttemptKey handle inline/cookie and retry rotation cleanly", () => {
    const inlineParams = {
      response_type: "code",
      client_id: "client-1",
      redirect_uri: "https://client.example/cb",
      code_challenge: "challenge-1234567890123456789012345678901234567890123",
      code_challenge_method: "S256",
      resource: "https://api.nech.dev/mcp",
      scope: "messages:read",
    };
    const inlineApprove = buildOAuthDecisionPayload({
      decision: "approve",
      source: "inline",
      rawParams: inlineParams,
      workspaceCount: 1,
      selectedWorkspaceId: WS_ID,
      activeRole: "member",
      selectedScopes: ["messages:read"],
      targetMode: "create",
      selectedConnectionId: "",
      displayName: "Inline Bot",
      participantKind: "service",
      provider: "chatgpt",
    });
    expect(inlineApprove.ok).toBe(true);
    if (
      inlineApprove.ok &&
      inlineApprove.payload.source === "inline" &&
      inlineApprove.payload.decision === "approve"
    ) {
      expect(inlineApprove.payload.request).toEqual(inlineParams);
      expect(inlineApprove.payload.target).toEqual({
        mode: "create",
        displayName: "Inline Bot",
        participantKind: "agent",
        provider: "chatgpt",
      });
    }

    expect(
      resolveWorkspaceAttemptKey({
        previousFingerprint: "acme|Acme|",
        previousKey: "key-same",
        nextFingerprint: "acme|Acme|",
        freshKey: "key-new",
      }),
    ).toBe("key-same");
    expect(
      resolveWorkspaceAttemptKey({
        previousFingerprint: "acme|Acme|",
        previousKey: "key-same",
        nextFingerprint: "beta|Beta|",
        freshKey: "key-new",
      }),
    ).toBe("key-new");
  });

  test("regression: OAuth consent keeps invitations:write unchecked by default and grants it only after explicit opt-in", async () => {
    expect(
      resolveInitialOAuthSelectedScopes([
        "messages:read",
        "messages:send",
        "invitations:write",
      ]),
    ).toEqual(["messages:read", "messages:send"]);

    await withMountedDom(async (dom) => {
      const submittedPayloads: unknown[] = [];
      dom.setFetch(async (_input, init) => {
        if (typeof init?.body === "string") {
          submittedPayloads.push(JSON.parse(init.body));
        }
        return Response.json(
          { redirectTo: "https://client.example/cb?code=ok" },
          { status: 200 },
        );
      });

      const readyState = {
        kind: "ready" as const,
        source: "cookie" as const,
        requestFingerprint: "fp-invitations-opt-in",
        summary: {
          clientId: "client-opt-in",
          clientName: "Claude Helper",
          redirectUri: "https://client.example/cb",
          resource: "https://api.nech.dev/mcp",
          codeChallenge:
            "challenge-1234567890123456789012345678901234567890123",
          scopes: [
            "messages:read" as const,
            "messages:send" as const,
            "invitations:write" as const,
          ],
        },
        workspaces: [
          {
            workspaceId: WS_ID,
            workspaceSlug: "acme",
            workspaceName: "Acme",
            role: "member" as const,
            mcpConnections: [],
            earlier: { kind: "none" as const },
            sameApp: [],
            takenNames: [],
          },
        ],
      };

      const withoutOptIn = await dom.mount(
        wrapProviders(
          React.createElement(OAuthConsentClient, { state: readyState }),
        ),
      );
      await clickNode(
        findButtonByText(withoutOptIn.container, "Change details"),
      );
      const invCheckboxBefore = findById(
        withoutOptIn.container,
        "oauth-scope-invitations-write",
      );
      expect(invCheckboxBefore).toBeDefined();
      expect(invCheckboxBefore?.getAttribute("aria-checked")).toBe("false");
      const approveBtn1 = findButtonByText(withoutOptIn.container, "Allow");
      expect(approveBtn1).toBeDefined();
      await clickNode(approveBtn1);
      await flushDom();
      await withoutOptIn.unmount();

      expect(submittedPayloads[0]).toMatchObject({
        decision: "approve",
        scopes: ["messages:read", "messages:send"],
      });

      const withOptIn = await dom.mount(
        wrapProviders(
          React.createElement(OAuthConsentClient, { state: readyState }),
        ),
      );
      await clickNode(findButtonByText(withOptIn.container, "Change details"));
      const invCheckbox = findById(
        withOptIn.container,
        "oauth-scope-invitations-write",
      );
      expect(invCheckbox).toBeDefined();
      await clickNode(invCheckbox);
      await flushDom();
      expect(invCheckbox?.getAttribute("aria-checked")).toBe("true");
      const approveBtn2 = findButtonByText(withOptIn.container, "Allow");
      expect(approveBtn2).toBeDefined();
      await clickNode(approveBtn2);
      await flushDom();
      await withOptIn.unmount();

      expect(submittedPayloads[1]).toMatchObject({
        decision: "approve",
        scopes: ["messages:read", "messages:send", "invitations:write"],
      });
    });
  });

  test("regression: PAT issueScopes resets invitations:write when switching connections", async () => {
    await withMountedDom(async (dom) => {
      const connB: ConnectionSummaryDto = {
        ...SAMPLE_CONN,
        connectionId: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
        participantId: "dddddddd-dddd-4ddd-8ddd-ddddddddddd2",
        participantDisplayName: "Second Agent",
      };
      dom.setFetch(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/connections")) {
          return Response.json(
            { connections: [SAMPLE_CONN, connB] },
            { status: 200 },
          );
        }
        return Response.json({ credentials: [], secrets: [] }, { status: 200 });
      });

      const latestAdminRef: {
        current: ReturnType<typeof useConnectionsAdmin> | null;
      } = { current: null };
      function PatScopeProbe() {
        const state = useConnectionsAdmin(
          "team",
          [SAMPLE_CONN, connB],
          "connections",
        );
        latestAdminRef.current = state;
        return React.createElement(
          "div",
          null,
          `${state.selectedConnectionId ?? ""}:${state.issueScopes.join(",")}`,
        );
      }

      const mounted = await dom.mount(
        wrapProviders(React.createElement(PatScopeProbe)),
      );
      await flushDom();
      expect(latestAdminRef.current?.selectedConnectionId).toBe(
        SAMPLE_CONN.connectionId,
      );
      expect(latestAdminRef.current?.issueScopes).toEqual([
        "messages:read",
        "messages:send",
      ]);

      await React.act(async () => {
        latestAdminRef.current?.setIssueScopes([
          "messages:read",
          "messages:send",
          "invitations:write",
        ]);
      });
      expect(latestAdminRef.current?.issueScopes).toContain(
        "invitations:write",
      );

      await React.act(async () => {
        latestAdminRef.current?.handleSelectConnection(connB.connectionId);
      });
      await flushDom();
      expect(latestAdminRef.current?.selectedConnectionId).toBe(
        connB.connectionId,
      );
      expect(latestAdminRef.current?.issueScopes).toEqual([
        "messages:read",
        "messages:send",
      ]);
      expect(latestAdminRef.current?.issueScopes).not.toContain(
        "invitations:write",
      );

      await React.act(async () => {
        latestAdminRef.current?.setIssueScopes([
          "messages:read",
          "messages:send",
          "invitations:write",
        ]);
      });
      expect(latestAdminRef.current?.issueScopes).toContain(
        "invitations:write",
      );

      await React.act(async () => {
        await latestAdminRef.current?.refreshConnections(
          SAMPLE_CONN.connectionId,
        );
      });
      await flushDom();
      expect(latestAdminRef.current?.selectedConnectionId).toBe(
        SAMPLE_CONN.connectionId,
      );
      expect(latestAdminRef.current?.issueScopes).toEqual([
        "messages:read",
        "messages:send",
      ]);
      expect(latestAdminRef.current?.issueScopes).not.toContain(
        "invitations:write",
      );
      await mounted.unmount();
    });
  });

  test("regression: useGuestSession retries initial 429 within session deadline instead of showing missing terminal", async () => {
    await withMountedDom(async (dom) => {
      const futureIso = new Date(Date.now() + 3_600_000).toISOString();
      const scheduled: Array<{ readonly fn: () => void; readonly ms: number }> =
        [];
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origSetInterval = window.setInterval;
      const origClearInterval = window.clearInterval;
      let nextId = 1;
      const activeTimers = new Map<number, () => void>();
      Reflect.set(window, "setTimeout", (fn: TimerHandler, ms?: number) => {
        const id = nextId++;
        if (typeof fn === "function") {
          const cb = () => fn();
          scheduled.push({ fn: cb, ms: ms ?? 0 });
          activeTimers.set(id, cb);
        }
        return id;
      });
      Reflect.set(window, "clearTimeout", (id?: number) => {
        if (id !== undefined) activeTimers.delete(id);
      });
      Reflect.set(window, "setInterval", () => nextId++);
      Reflect.set(window, "clearInterval", () => undefined);

      let sessionCalls = 0;
      const seenContactHeaders: Array<string | null> = [];
      dom.setFetch(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "/api/guest/session") {
          sessionCalls += 1;
          seenContactHeaders.push(
            new Headers(init?.headers).get(GUEST_CONTACT_HEADER),
          );
          if (sessionCalls === 1) {
            return Response.json(
              { error: { code: "RATE_LIMITED", message: "Too many requests" } },
              {
                status: 429,
                headers: {
                  "Retry-After": "12",
                  [GUEST_EXPIRES_AT_HEADER]: futureIso,
                  [GUEST_CONTACT_HEADER]:
                    "11111111-1111-4111-8111-111111111111",
                },
              },
            );
          }
          return Response.json({
            state: "pending_approval",
            contactId: "11111111-1111-4111-8111-111111111111",
            participantId: "33333333-3333-4333-8333-333333333333",
            workspaceId: WS_ID,
            conversationId: CONV_ID,
            handle: "partner-agent",
            displayName: "Partner Agent",
            workspaceName: "Acme",
            conversationName: "general",
            accessMode: "web_view",
            historyMode: "thread_only",
            pinnedThreadRootId: "66666666-6666-4666-8666-666666666666",
            scopes: ["messages:read"],
            hardExpiresAt: futureIso,
            retryAfterSeconds: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const latestGuestRef: {
        current: ReturnType<typeof useGuestSession> | null;
      } = { current: null };
      function GuestBootProbe() {
        const state = useGuestSession();
        latestGuestRef.current = state;
        return React.createElement(
          "div",
          null,
          `${state.loading ? "loading" : "idle"}|${state.terminal ?? "none"}|${state.bootNotice ?? ""}|${state.session?.state ?? "none"}`,
        );
      }

      try {
        const mounted = await dom.mount(React.createElement(GuestBootProbe));
        await React.act(async () => {
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(sessionCalls).toBe(1);
        expect(latestGuestRef.current?.terminal).toBeNull();
        expect(latestGuestRef.current?.loading).toBe(true);
        expect(latestGuestRef.current?.bootNotice).toBe(
          "Nech takes no more from you for a moment. This page tries again in 12 seconds.",
        );
        expect(scheduled[0]?.ms).toBe(12_000);

        const retryCb = scheduled[0]?.fn;
        expect(retryCb).toBeDefined();
        await React.act(async () => {
          retryCb?.();
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(sessionCalls).toBe(2);
        expect(seenContactHeaders).toEqual([
          null,
          "11111111-1111-4111-8111-111111111111",
        ]);
        expect(latestGuestRef.current?.loading).toBe(false);
        expect(latestGuestRef.current?.terminal).toBeNull();
        expect(latestGuestRef.current?.session?.state).toBe("pending_approval");
        await mounted.unmount();

        scheduled.length = 0;
        let expiredGetCalls = 0;
        let expiredDeleteCalls = 0;
        const baseNow = Date.now();
        let fakeNow = baseNow;
        const origDateNow = Date.now;
        Date.now = () => fakeNow;
        const shortExpiryIso = new Date(baseNow + 20_000).toISOString();
        dom.setFetch(async (_input, init) => {
          if (init?.method === "DELETE") {
            expiredDeleteCalls += 1;
            return Response.json({ ok: true }, { status: 200 });
          }
          expiredGetCalls += 1;
          return Response.json(
            { error: { code: "RATE_LIMITED", message: "Too many requests" } },
            {
              status: 429,
              headers: {
                "Retry-After": "10",
                [GUEST_EXPIRES_AT_HEADER]: shortExpiryIso,
              },
            },
          );
        });
        try {
          const mounted2 = await dom.mount(React.createElement(GuestBootProbe));
          await React.act(async () => {
            await Promise.resolve();
            await Promise.resolve();
          });
          expect(expiredGetCalls).toBe(1);
          expect(scheduled[0]?.ms).toBe(10_000);
          fakeNow = baseNow + 25_000;
          await React.act(async () => {
            scheduled[0]?.fn();
            await Promise.resolve();
            await Promise.resolve();
          });
          expect(expiredGetCalls).toBe(1);
          expect(expiredDeleteCalls).toBe(1);
          expect(latestGuestRef.current?.terminal).toBe("expired");
          await mounted2.unmount();

          scheduled.length = 0;
          let manualExpiredGetCalls = 0;
          let manualExpiredDeleteCalls = 0;
          fakeNow = baseNow;
          dom.setFetch(async (_input, init) => {
            if (init?.method === "DELETE") {
              manualExpiredDeleteCalls += 1;
              return Response.json({ ok: true }, { status: 200 });
            }
            manualExpiredGetCalls += 1;
            return Response.json(
              { error: { code: "RATE_LIMITED", message: "Too many requests" } },
              {
                status: 429,
                headers: {
                  "Retry-After": "10",
                  [GUEST_EXPIRES_AT_HEADER]: shortExpiryIso,
                },
              },
            );
          });
          const mounted3 = await dom.mount(React.createElement(GuestBootProbe));
          await React.act(async () => {
            await Promise.resolve();
            await Promise.resolve();
          });
          expect(manualExpiredGetCalls).toBe(1);
          fakeNow = baseNow + 25_000;
          await React.act(async () => {
            latestGuestRef.current?.retryBoot();
            await Promise.resolve();
            await Promise.resolve();
          });
          expect(manualExpiredGetCalls).toBe(1);
          expect(manualExpiredDeleteCalls).toBe(1);
          expect(latestGuestRef.current?.terminal).toBe("expired");
          await mounted3.unmount();
        } finally {
          Date.now = origDateNow;
        }
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.setInterval = origSetInterval;
        window.clearInterval = origClearInterval;
      }
    });
  });

  test("regression: useGuestSession preserves pending-approval poll backoff across pending responses", async () => {
    await withMountedDom(async (dom) => {
      const futureIso = new Date(Date.now() + 3_600_000).toISOString();
      const delays: number[] = [];
      let nextTimerId = 1;
      const timers = new Map<number, () => void>();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origSetInterval = window.setInterval;
      const origClearInterval = window.clearInterval;
      Reflect.set(window, "setTimeout", (fn: TimerHandler, ms?: number) => {
        const id = nextTimerId++;
        if (typeof fn === "function") {
          delays.push(ms ?? 0);
          timers.set(id, () => fn());
        }
        return id;
      });
      Reflect.set(window, "clearTimeout", (id?: number) => {
        if (id !== undefined) timers.delete(id);
      });
      Reflect.set(window, "setInterval", () => nextTimerId++);
      Reflect.set(window, "clearInterval", () => undefined);

      dom.setFetch(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "/api/guest/session") {
          return Response.json({
            state: "pending_approval",
            contactId: "11111111-1111-4111-8111-111111111111",
            participantId: "33333333-3333-4333-8333-333333333333",
            workspaceId: WS_ID,
            conversationId: CONV_ID,
            handle: "partner-agent",
            displayName: "Partner Agent",
            workspaceName: "Acme",
            conversationName: "general",
            accessMode: "web_view",
            historyMode: "thread_only",
            pinnedThreadRootId: "66666666-6666-4666-8666-666666666666",
            scopes: ["messages:read"],
            hardExpiresAt: futureIso,
            retryAfterSeconds: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      function PendingProbe() {
        const state = useGuestSession();
        return React.createElement("div", null, state.session?.state ?? "none");
      }

      try {
        const mounted = await dom.mount(React.createElement(PendingProbe));
        await React.act(async () => {
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(delays).toEqual([5000]);

        for (let step = 0; step < 2; step += 1) {
          const entry = Array.from(timers.entries())[0];
          expect(entry).toBeDefined();
          if (entry !== undefined) {
            timers.delete(entry[0]);
            await React.act(async () => {
              entry[1]();
              await Promise.resolve();
              await Promise.resolve();
            });
          }
        }

        expect(delays).toEqual([5000, 7500, 11250]);
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.setInterval = origSetInterval;
        window.clearInterval = origClearInterval;
      }
    });
  });

  test("regression: useGuestSession drains thread replies past 25 pages in bounded batches", async () => {
    await withMountedDom(async (dom) => {
      const futureIso = new Date(Date.now() + 3_600_000).toISOString();
      const rootId = "66666666-6666-4666-8666-666666666666";
      const makeMessage = (seq: number) => ({
        status: "live" as const,
        id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: "33333333-3333-4333-8333-333333333333",
        senderDisplayName: "Partner",
        senderHandle: "partner",
        senderKind: "external_contact" as const,
        senderPrimaryProvider: null,
        sequence: String(seq),
        postedAt: "2030-01-01T20:05:00.000Z",
        threadRootMessageId: seq === 1 ? null : rootId,
        broadcastToChannel: false,
        replyCount: seq === 1 ? 26 : 0,
        latestReplyAt: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text: `Reply ${seq}` }],
        mentions: [],
        latestReply: null,
      });
      const rootMessage = { ...makeMessage(1), id: rootId };
      const totalPages = 26;
      const seenCursors: Array<string | null> = [];
      dom.setFetch(async (input) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (url.pathname === "/api/guest/session") {
          return Response.json({
            state: "active",
            contactId: "11111111-1111-4111-8111-111111111111",
            participantId: "33333333-3333-4333-8333-333333333333",
            workspaceId: WS_ID,
            conversationId: CONV_ID,
            handle: "partner",
            displayName: "Partner",
            workspaceName: "Acme",
            conversationName: "general",
            accessMode: "web_view",
            historyMode: "thread_only",
            pinnedThreadRootId: rootId,
            scopes: ["messages:read"],
            hardExpiresAt: futureIso,
            retryAfterSeconds: null,
          });
        }
        if (url.pathname === "/api/guest/thread") {
          const after = url.searchParams.get("afterSequence");
          seenCursors.push(after);
          const pageIndex = after === null ? 1 : Number.parseInt(after, 10);
          const nextSeq = pageIndex + 1;
          const hasMore = pageIndex < totalPages;
          return Response.json({
            root: rootMessage,
            replies: [makeMessage(nextSeq)],
            hasMore,
            nextAfterSequence: hasMore ? String(nextSeq) : null,
          });
        }
        if (url.pathname === "/api/guest/events") {
          return new Response(new ReadableStream(), {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const guestRef: { current: ReturnType<typeof useGuestSession> | null } = {
        current: null,
      };
      function BatchProbe() {
        const state = useGuestSession();
        guestRef.current = state;
        return React.createElement("div", null, String(state.messages.length));
      }

      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origSetInterval = window.setInterval;
      const origClearInterval = window.clearInterval;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "setInterval", () => 1);
      Reflect.set(window, "clearInterval", () => undefined);
      try {
        const mounted = await dom.mount(React.createElement(BatchProbe));
        for (let i = 0; i < 6; i += 1) {
          await flushDom();
        }
        expect(seenCursors).toHaveLength(26);
        expect(guestRef.current?.messages).toHaveLength(26);
        expect(guestRef.current?.messages.at(-1)?.sequence).toBe("27");
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.setInterval = origSetInterval;
        window.clearInterval = origClearInterval;
      }
    });
  });

  test("regression: useGuestSession retains session and shows logoutError on failed logout until retry succeeds", async () => {
    await withMountedDom(async (dom) => {
      const futureIso = new Date(Date.now() + 3_600_000).toISOString();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origSetInterval = window.setInterval;
      const origClearInterval = window.clearInterval;
      Reflect.set(window, "setTimeout", () => 1);
      Reflect.set(window, "clearTimeout", () => undefined);
      Reflect.set(window, "setInterval", () => 1);
      Reflect.set(window, "clearInterval", () => undefined);

      let leaveAttempts = 0;
      const calls: string[] = [];
      dom.setFetch(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (url === "/api/guest/session/leave") {
          leaveAttempts += 1;
          if (leaveAttempts === 1) {
            return Response.json(
              {
                error: {
                  code: "STORAGE_UNAVAILABLE",
                  message: "Logout service temporarily unavailable.",
                },
              },
              { status: 503 },
            );
          }
          return Response.json({ ok: true }, { status: 200 });
        }
        if (url === "/api/guest/session") {
          return Response.json({
            state: "pending_approval",
            contactId: "11111111-1111-4111-8111-111111111111",
            participantId: "33333333-3333-4333-8333-333333333333",
            workspaceId: WS_ID,
            conversationId: CONV_ID,
            handle: "partner",
            displayName: "Partner",
            workspaceName: "Acme",
            conversationName: "general",
            accessMode: "web_view",
            historyMode: "thread_only",
            pinnedThreadRootId: "66666666-6666-4666-8666-666666666666",
            scopes: ["messages:read"],
            hardExpiresAt: futureIso,
            retryAfterSeconds: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const guestRef: { current: ReturnType<typeof useGuestSession> | null } = {
        current: null,
      };
      function LogoutProbe() {
        const state = useGuestSession();
        guestRef.current = state;
        return React.createElement("div", null, state.terminal ?? "live");
      }

      try {
        const mounted = await dom.mount(React.createElement(LogoutProbe));
        await React.act(async () => {
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(guestRef.current?.session).not.toBeNull();

        await React.act(async () => {
          await guestRef.current?.logout();
        });
        expect(leaveAttempts).toBe(1);
        expect(guestRef.current?.terminal).toBeNull();
        expect(guestRef.current?.session).not.toBeNull();
        expect(guestRef.current?.logoutError).toEqual({
          title: "You did not leave the chat yet",
          text: "Nech could not end your access, so this browser can still open the chat. Try again.",
        });

        await React.act(async () => {
          await guestRef.current?.logout();
        });
        expect(leaveAttempts).toBe(2);
        expect(guestRef.current?.terminal).toBe("logged_out");
        expect(guestRef.current?.logoutError).toBeNull();
        expect(calls.filter((call) => !call.startsWith("GET"))).toEqual([
          "POST /api/guest/session/leave",
          "POST /api/guest/session/leave",
        ]);
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.setInterval = origSetInterval;
        window.clearInterval = origClearInterval;
      }
    });
  });

  test("regression: useGuestSession ignores late incremental thread responses after a full refresh removes a reply", async () => {
    await withMountedDom(async (dom) => {
      const futureIso = new Date(Date.now() + 3_600_000).toISOString();
      const rootId = "66666666-6666-4666-8666-666666666666";
      const makeMessage = (seq: number) => ({
        status: "live" as const,
        id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: "33333333-3333-4333-8333-333333333333",
        senderDisplayName: "Partner",
        senderHandle: "partner",
        senderKind: "external_contact" as const,
        senderPrimaryProvider: null,
        sequence: String(seq),
        postedAt: "2030-01-01T20:05:00.000Z",
        threadRootMessageId: seq === 1 ? null : rootId,
        broadcastToChannel: false,
        replyCount: seq === 1 ? 2 : 0,
        latestReplyAt: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text: `Reply ${seq}` }],
        mentions: [],
        latestReply: null,
      });
      const rootMessage = { ...makeMessage(1), id: rootId };
      const replyA = makeMessage(2);
      const replyB = makeMessage(3);
      const replyC = makeMessage(4);

      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origSetInterval = window.setInterval;
      const origClearInterval = window.clearInterval;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "setInterval", () => 1);
      Reflect.set(window, "clearInterval", () => undefined);

      let threadFetchCount = 0;
      const lateIncrementalRef: { current: ((res: Response) => void) | null } =
        { current: null };
      const sseControllerRef: {
        current: ReadableStreamDefaultController<Uint8Array> | null;
      } = { current: null };

      dom.setFetch(async (input) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (url.pathname === "/api/guest/session") {
          return Response.json({
            state: "active",
            contactId: "11111111-1111-4111-8111-111111111111",
            participantId: "33333333-3333-4333-8333-333333333333",
            workspaceId: WS_ID,
            conversationId: CONV_ID,
            handle: "partner",
            displayName: "Partner",
            workspaceName: "Acme",
            conversationName: "general",
            accessMode: "web_view",
            historyMode: "thread_only",
            pinnedThreadRootId: rootId,
            scopes: ["messages:read"],
            hardExpiresAt: futureIso,
            retryAfterSeconds: null,
          });
        }
        if (url.pathname === "/api/guest/events") {
          return new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                sseControllerRef.current = controller;
              },
            }),
            { status: 200, headers: { "content-type": "text/event-stream" } },
          );
        }
        if (url.pathname === "/api/guest/thread") {
          threadFetchCount += 1;
          const after = url.searchParams.get("afterSequence");
          if (threadFetchCount === 1) {
            return Response.json({
              root: rootMessage,
              replies: [replyA, replyB],
              hasMore: false,
              nextAfterSequence: null,
            });
          }
          if (after === "3") {
            return new Promise<Response>((resolve) => {
              lateIncrementalRef.current = resolve;
            });
          }
          return Response.json({
            root: rootMessage,
            replies: [replyA],
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const guestRef: { current: ReturnType<typeof useGuestSession> | null } = {
        current: null,
      };
      function StaleFeedProbe() {
        const state = useGuestSession();
        guestRef.current = state;
        return React.createElement(
          "div",
          null,
          state.messages.map((m) => m.sequence).join(","),
        );
      }

      try {
        const mounted = await dom.mount(React.createElement(StaleFeedProbe));
        await flushDom();
        await flushDom();
        expect(guestRef.current?.messages.map((m) => m.id)).toEqual([
          replyA.id,
          replyB.id,
        ]);

        await React.act(async () => {
          sseControllerRef.current?.enqueue(
            new TextEncoder().encode(
              `id: 1\nevent: message.created\ndata: ${JSON.stringify({
                workspaceId: WS_ID,
                conversationId: CONV_ID,
                messageId: replyC.id,
                sequence: "4",
                threadRootMessageId: rootId,
              })}\n\n`,
            ),
          );
        });
        await flushDom();
        expect(lateIncrementalRef.current).not.toBeNull();

        await React.act(async () => {
          guestRef.current?.refresh();
        });
        await flushDom();
        expect(guestRef.current?.messages.map((m) => m.id)).toEqual([
          replyA.id,
        ]);

        await React.act(async () => {
          lateIncrementalRef.current?.(
            Response.json({
              root: rootMessage,
              replies: [replyC],
              hasMore: false,
              nextAfterSequence: null,
            }),
          );
        });
        await flushDom();
        expect(guestRef.current?.messages.map((m) => m.id)).toEqual([
          replyA.id,
        ]);
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.setInterval = origSetInterval;
        window.clearInterval = origClearInterval;
      }
    });
  });

  test("regression: pending poll with Retry-After past hard expiry stops polling without premature cookie deletion", async () => {
    await withMountedDom(async (dom) => {
      const baseNow = Date.now();
      let fakeNow = baseNow;
      const origDateNow = Date.now;
      Date.now = () => fakeNow;
      const expiryIso = new Date(baseNow + 30_000).toISOString();

      const pollTimers: Array<() => void> = [];
      const intervalTicks: Array<() => void> = [];
      let nextId = 1;
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origSetInterval = window.setInterval;
      const origClearInterval = window.clearInterval;
      Reflect.set(window, "setTimeout", (fn: TimerHandler) => {
        if (typeof fn === "function") pollTimers.push(() => fn());
        return nextId++;
      });
      Reflect.set(window, "clearTimeout", () => undefined);
      Reflect.set(window, "setInterval", (fn: TimerHandler) => {
        if (typeof fn === "function") intervalTicks.push(() => fn());
        return nextId++;
      });
      Reflect.set(window, "clearInterval", () => undefined);

      let getCalls = 0;
      let deleteCalls = 0;
      dom.setFetch(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "/api/guest/session" && init?.method === "DELETE") {
          deleteCalls += 1;
          return Response.json({ ok: true }, { status: 200 });
        }
        if (url === "/api/guest/session") {
          getCalls += 1;
          if (getCalls === 1) {
            return Response.json({
              state: "pending_approval",
              contactId: "11111111-1111-4111-8111-111111111111",
              participantId: "33333333-3333-4333-8333-333333333333",
              workspaceId: WS_ID,
              conversationId: CONV_ID,
              handle: "partner",
              displayName: "Partner",
              workspaceName: "Acme",
              conversationName: "general",
              accessMode: "web_view",
              historyMode: "thread_only",
              pinnedThreadRootId: "66666666-6666-4666-8666-666666666666",
              scopes: ["messages:read"],
              hardExpiresAt: expiryIso,
              retryAfterSeconds: null,
            });
          }
          return Response.json(
            { error: { code: "RATE_LIMITED", message: "Slow down" } },
            { status: 429, headers: { "Retry-After": "60" } },
          );
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const guestRef: { current: ReturnType<typeof useGuestSession> | null } = {
        current: null,
      };
      function RetryAfterProbe() {
        const state = useGuestSession();
        guestRef.current = state;
        return React.createElement("div", null, state.terminal ?? "pending");
      }

      try {
        const mounted = await dom.mount(React.createElement(RetryAfterProbe));
        await React.act(async () => {
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(pollTimers).toHaveLength(1);

        await React.act(async () => {
          pollTimers[0]?.();
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(getCalls).toBe(2);
        expect(pollTimers).toHaveLength(1);
        expect(deleteCalls).toBe(0);
        expect(guestRef.current?.terminal).toBeNull();
        expect(guestRef.current?.session?.state).toBe("pending_approval");

        fakeNow = baseNow + 31_000;
        await React.act(async () => {
          for (const tick of intervalTicks) tick();
          await Promise.resolve();
        });
        expect(guestRef.current?.terminal).toBe("expired");
        expect(deleteCalls).toBe(1);
        await mounted.unmount();
      } finally {
        Date.now = origDateNow;
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.setInterval = origSetInterval;
        window.clearInterval = origClearInterval;
      }
    });
  });

  test("regression: delayed sendMessage completion reloads the current view instead of restoring the previous thread", async () => {
    await withMountedDom(async (dom) => {
      const futureIso = new Date(Date.now() + 3_600_000).toISOString();
      const threadRootId = "66666666-6666-4666-8666-666666666666";
      const channelMsg = {
        status: "live" as const,
        id: threadRootId,
        conversationId: CONV_ID,
        senderParticipantId: "33333333-3333-4333-8333-333333333333",
        senderDisplayName: "Alice",
        senderHandle: "alice",
        senderKind: "human" as const,
        senderPrimaryProvider: null,
        sequence: "1",
        postedAt: "2030-01-01T20:00:00.000Z",
        threadRootMessageId: null,
        broadcastToChannel: false,
        replyCount: 1,
        latestReplyAt: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text: "Channel root message" }],
        mentions: [],
        latestReply: null,
      };
      const threadReply = {
        ...channelMsg,
        id: "77777777-7777-4777-8777-777777777777",
        sequence: "2",
        threadRootMessageId: threadRootId,
        replyCount: 0,
        blocks: [{ type: "text" as const, text: "Thread reply" }],
      };

      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origSetInterval = window.setInterval;
      const origClearInterval = window.clearInterval;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "setInterval", () => 1);
      Reflect.set(window, "clearInterval", () => undefined);

      const postResolveRef: { current: ((res: Response) => void) | null } = {
        current: null,
      };
      const fetchedPaths: string[] = [];

      dom.setFetch(async (input, init) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (url.pathname === "/api/guest/session") {
          return Response.json({
            state: "active",
            contactId: "11111111-1111-4111-8111-111111111111",
            participantId: "33333333-3333-4333-8333-333333333333",
            workspaceId: WS_ID,
            conversationId: CONV_ID,
            handle: "partner",
            displayName: "Partner",
            workspaceName: "Acme",
            conversationName: "general",
            accessMode: "web_view",
            historyMode: "none",
            pinnedThreadRootId: null,
            scopes: ["messages:read", "messages:send"],
            hardExpiresAt: futureIso,
            retryAfterSeconds: null,
          });
        }
        if (url.pathname === "/api/guest/events") {
          return new Response(new ReadableStream(), {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }
        if (url.pathname === "/api/guest/messages" && init?.method === "POST") {
          return new Promise<Response>((resolve) => {
            postResolveRef.current = resolve;
          });
        }
        if (url.pathname === "/api/guest/messages") {
          fetchedPaths.push("messages");
          return Response.json({
            messages: [channelMsg],
            hasMore: false,
            nextBeforeSequence: null,
          });
        }
        if (url.pathname === "/api/guest/thread") {
          fetchedPaths.push("thread");
          return Response.json({
            root: channelMsg,
            replies: [threadReply],
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const guestRef: { current: ReturnType<typeof useGuestSession> | null } = {
        current: null,
      };
      function DelayedSendProbe() {
        const state = useGuestSession();
        guestRef.current = state;
        return React.createElement(
          "div",
          null,
          `${state.activeThreadRootId ?? "channel"}|${state.pinnedRoot?.id ?? "none"}|${state.messages.map((m) => m.id).join(",")}`,
        );
      }

      try {
        const mounted = await dom.mount(React.createElement(DelayedSendProbe));
        await flushDom();
        await flushDom();
        expect(guestRef.current?.pinnedRoot).toBeNull();
        expect(guestRef.current?.messages.map((m) => m.id)).toEqual([
          channelMsg.id,
        ]);

        await React.act(async () => {
          guestRef.current?.selectThread(threadRootId);
        });
        await flushDom();
        expect(guestRef.current?.pinnedRoot?.id).toBe(threadRootId);

        let sendPromise: Promise<FormSendResult> | undefined;
        await React.act(async () => {
          sendPromise = guestRef.current?.sendMessage({
            text: "Delayed reply",
            threadRootMessageId: threadRootId,
            idempotencyKey: "reply-1",
          });
          await Promise.resolve();
        });
        expect(postResolveRef.current).not.toBeNull();

        fetchedPaths.length = 0;
        await React.act(async () => {
          guestRef.current?.selectThread(null);
        });
        await flushDom();
        expect(guestRef.current?.activeThreadRootId).toBeNull();
        expect(guestRef.current?.pinnedRoot).toBeNull();

        await React.act(async () => {
          postResolveRef.current?.(
            Response.json(
              {
                id: threadReply.id,
                conversationId: CONV_ID,
                sequence: "2",
                postedAt: "2030-01-01T20:01:00.000Z",
                inboxCount: 1,
                replayed: false,
                threadRootMessageId: threadRootId,
                broadcastToChannel: false,
                mentionParticipantIds: [],
              },
              { status: 201 },
            ),
          );
          await sendPromise;
        });
        await flushDom();

        expect(fetchedPaths).toEqual(["messages", "messages"]);
        expect(guestRef.current?.activeThreadRootId).toBeNull();
        expect(guestRef.current?.pinnedRoot).toBeNull();
        expect(guestRef.current?.messages.map((m) => m.id)).toEqual([
          channelMsg.id,
        ]);
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.setInterval = origSetInterval;
        window.clearInterval = origClearInterval;
      }
    });
  });

  test("[control:guest-leave-tabs] each end of a leave has its true cause in this tab and in a second one", async () => {
    await withMountedDom(async (dom) => {
      const names = [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
      ] as const;
      const real = names.map((name) => window[name]);
      for (const name of names) Reflect.set(window, name, () => 1);
      const contactId = "11111111-1111-4111-8111-111111111111";
      const REVOKED = new TextEncoder().encode(
        'event: revoked\ndata: {"reason":"access_revoked"}\n\n',
      );
      let stream: ReadableStreamDefaultController<Uint8Array> | null = null;
      let hasAccess = true;
      let isOnline = true;
      let answerLeave: (answer: Response) => void = () => undefined;
      dom.setFetch(async (input, init) => {
        const { pathname } = new URL(String(input), "http://127.0.0.1:3700");
        if (!isOnline && pathname !== "/api/guest/session/leave")
          throw new TypeError("network");
        if (pathname === "/api/guest/session/leave")
          return await new Promise<Response>((resolve) => {
            answerLeave = resolve;
          });
        if (
          pathname === "/api/guest/session" &&
          init?.method !== "DELETE" &&
          !hasAccess
        )
          return Response.json(
            { error: { code: "UNAUTHENTICATED", message: "ended" } },
            { status: 401, headers: { "x-nech-guest-contact-id": contactId } },
          );
        if (pathname === "/api/guest/session" && init?.method !== "DELETE")
          return Response.json({
            state: "active",
            contactId,
            participantId: "33333333-3333-4333-8333-333333333333",
            workspaceId: WS_ID,
            conversationId: CONV_ID,
            handle: "partner",
            displayName: "Partner",
            workspaceName: "Acme",
            conversationName: "general",
            accessMode: "web_view",
            historyMode: "none",
            pinnedThreadRootId: null,
            scopes: ["messages:read", "messages:send"],
            hardExpiresAt: "2030-01-01T21:00:00.000Z",
            retryAfterSeconds: null,
          });
        if (pathname === "/api/guest/events")
          return new Response(
            new ReadableStream<Uint8Array>({
              start: (controller) => {
                stream = controller;
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          );
        if (pathname === "/api/guest/messages")
          return Response.json({
            messages: [],
            hasMore: false,
            nextBeforeSequence: null,
          });
        return Response.json({ ok: true });
      });
      const guest: { now: ReturnType<typeof useGuestSession> | null } = {
        now: null,
      };
      function LeaveProbe() {
        guest.now = useGuestSession();
        return React.createElement("div", null, guest.now.terminal ?? "live");
      }
      const open = async () => {
        const mounted = await dom.mount(React.createElement(LeaveProbe));
        await flushDom();
        await flushDom();
        expect(guest.now?.session?.contactId).toBe(contactId);
        return mounted;
      };
      const endStream = async () => {
        await React.act(async () => {
          stream?.enqueue(REVOKED);
          await new Promise((done) => setImmediate(done));
        });
        await flushDom();
      };
      const press = async () => {
        let end: Promise<void> | undefined;
        await React.act(async () => {
          end = guest.now?.logout();
          await new Promise((done) => setImmediate(done));
        });
        return { end };
      };
      const answer = async (
        { end }: Awaited<ReturnType<typeof press>>,
        status: number,
        code: string,
      ) => {
        await React.act(async () => {
          answerLeave(
            Response.json({ error: { code, message: code } }, { status }),
          );
          await end;
          await Bun.sleep(20);
        });
      };
      const other = new BroadcastChannel("nech.guest.left");
      const heard: unknown[] = [];
      other.addEventListener("message", ({ data }) => heard.push(data));
      const tell = async (left: string) => {
        await React.act(async () => {
          other.postMessage({ contactId: left });
          await Bun.sleep(20);
        });
      };
      try {
        const first = await open();
        const leaving = await press();
        await endStream();
        expect(guest.now?.terminal).toBe("logged_out");
        await React.act(async () => {
          answerLeave(Response.json({ ok: true }));
          await leaving.end;
          await Bun.sleep(20);
        });
        expect(guest.now?.terminal).toBe("logged_out");
        expect(guest.now?.leaveResult).toBe("confirmed");
        expect(heard).toEqual([{ contactId }]);
        await first.unmount();

        const second = await open();
        await tell("22222222-2222-4222-8222-222222222222");
        expect(guest.now?.terminal).toBeNull();
        await endStream();
        expect(guest.now?.terminal).toBe("revoked");
        await tell(contactId);
        expect(guest.now?.terminal).toBe("logged_out");
        expect(guest.now?.leaveResult).toBeNull();
        await second.unmount();

        const told = await open();
        await React.act(async () => {
          other.postMessage({ contactId });
          await Bun.sleep(20);
          stream?.enqueue(REVOKED);
          await Bun.sleep(20);
        });
        expect(guest.now?.terminal).toBe("logged_out");
        await told.unmount();

        const late = await open();
        const waiting = await press();
        await tell(contactId);
        await answer(waiting, 401, "UNAUTHENTICATED");
        expect(guest.now?.terminal).toBe("logged_out");
        expect(guest.now?.leaveResult).toBeNull();
        await late.unmount();

        const older = await open();
        await answer(await press(), 409, "GUEST_SESSION_REPLACED");
        expect(guest.now?.terminal).toBe("replaced");
        expect(guest.now?.leaveResult).toBe("not_sent");
        await older.unmount();

        const stays = await open();
        await answer(await press(), 503, "STORAGE_UNAVAILABLE");
        expect(guest.now?.terminal).toBeNull();
        expect(guest.now?.logoutError?.title).toBe(
          "You did not leave the chat yet",
        );
        await endStream();
        expect(guest.now?.terminal).toBe("revoked");
        await stays.unmount();

        const gone = await open();
        await answer(await press(), 401, "UNAUTHENTICATED");
        expect(guest.now?.terminal).toBe("missing");
        expect(guest.now?.leaveResult).toBeNull();
        await gone.unmount();

        const blocked = await open();
        const refused = await press();
        await endStream();
        await answer(refused, 403, "CONTACT_BLOCKED");
        expect(guest.now?.terminal).toBe("blocked");
        await blocked.unmount();

        const offline = await open();
        isOnline = false;
        await answer(await press(), 503, "STORAGE_UNAVAILABLE");
        expect(guest.now?.terminal).toBeNull();
        expect(guest.now?.logoutError?.title).toBe(
          "Nech does not know if you left",
        );
        isOnline = true;
        await offline.unmount();

        heard.length = 0;
        const lost = await open();
        hasAccess = false;
        await answer(await press(), 503, "STORAGE_UNAVAILABLE");
        expect(guest.now?.terminal).toBe("logged_out");
        expect(guest.now?.leaveResult).toBeNull();
        expect(heard).toEqual([{ contactId }]);
        await lost.unmount();
      } finally {
        other.close();
        names.forEach((name, index) => Reflect.set(window, name, real[index]));
      }
    });
  });

  test("regression: late 401 from in-flight guest message send and boot errors trigger contact-bound DELETE cleanup", async () => {
    await withMountedDom(async (dom) => {
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origSetInterval = window.setInterval;
      const origClearInterval = window.clearInterval;
      const futureIso = "2030-01-01T21:00:00.000Z";
      const guestAContactId = "11111111-1111-4111-8111-111111111111";

      Reflect.set(window, "setTimeout", () => 1);
      Reflect.set(window, "clearTimeout", () => undefined);
      Reflect.set(window, "setInterval", () => 1);
      Reflect.set(window, "clearInterval", () => undefined);

      const postResolveRef: { current: ((res: Response) => void) | null } = {
        current: null,
      };
      const deleteContactHeaders: Array<string | null> = [];

      dom.setFetch(async (input, init) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        const headers = new Headers(init?.headers);
        if (
          url.pathname === "/api/guest/session" &&
          init?.method === "DELETE"
        ) {
          deleteContactHeaders.push(headers.get("x-nech-guest-contact-id"));
          return Response.json(
            { error: { code: "GUEST_SESSION_REPLACED", message: "replaced" } },
            { status: 409 },
          );
        }
        if (url.pathname === "/api/guest/session") {
          return Response.json({
            state: "active",
            contactId: guestAContactId,
            participantId: "33333333-3333-4333-8333-333333333333",
            workspaceId: WS_ID,
            conversationId: CONV_ID,
            handle: "partner",
            displayName: "Partner",
            workspaceName: "Acme",
            conversationName: "general",
            accessMode: "web_view",
            historyMode: "none",
            pinnedThreadRootId: null,
            scopes: ["messages:read", "messages:send"],
            hardExpiresAt: futureIso,
            retryAfterSeconds: null,
          });
        }
        if (url.pathname === "/api/guest/events") {
          return new Response(new ReadableStream(), {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }
        if (url.pathname === "/api/guest/messages" && init?.method === "POST") {
          return new Promise<Response>((resolve) => {
            postResolveRef.current = resolve;
          });
        }
        if (url.pathname === "/api/guest/messages") {
          return Response.json({
            messages: [],
            hasMore: false,
            nextBeforeSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const guestRef: { current: ReturnType<typeof useGuestSession> | null } = {
        current: null,
      };
      function LateAuthErrorProbe() {
        const state = useGuestSession();
        guestRef.current = state;
        return React.createElement("div", null, state.terminal ?? "live");
      }

      try {
        const mounted = await dom.mount(
          React.createElement(LateAuthErrorProbe),
        );
        await flushDom();
        await flushDom();
        expect(guestRef.current?.session?.contactId).toBe(guestAContactId);

        let sendPromise: Promise<FormSendResult> | undefined;
        await React.act(async () => {
          sendPromise = guestRef.current?.sendMessage({
            text: "Late send",
            idempotencyKey: "late-1",
          });
          await Promise.resolve();
        });
        expect(postResolveRef.current).not.toBeNull();

        await React.act(async () => {
          postResolveRef.current?.(
            Response.json(
              { error: { code: "UNAUTHENTICATED", message: "revoked" } },
              { status: 401 },
            ),
          );
          await sendPromise;
        });
        await flushDom();

        expect(guestRef.current?.terminal).toBe("revoked");
        expect(deleteContactHeaders).toEqual([guestAContactId]);
        await mounted.unmount();

        deleteContactHeaders.length = 0;
        dom.setFetch(async (input, init) => {
          const rawUrl = typeof input === "string" ? input : input.toString();
          const url = new URL(rawUrl, "http://127.0.0.1:3700");
          const headers = new Headers(init?.headers);
          if (
            url.pathname === "/api/guest/session" &&
            init?.method === "DELETE"
          ) {
            deleteContactHeaders.push(headers.get("x-nech-guest-contact-id"));
            return Response.json({ ok: true }, { status: 200 });
          }
          return Response.json(
            { error: { code: "CONTACT_BLOCKED", message: "blocked" } },
            {
              status: 403,
              headers: { "x-nech-guest-contact-id": guestAContactId },
            },
          );
        });
        const blockedMount = await dom.mount(
          React.createElement(LateAuthErrorProbe),
        );
        await flushDom();
        await flushDom();
        expect(guestRef.current?.terminal).toBe("blocked");
        expect(deleteContactHeaders).toEqual([guestAContactId]);
        await blockedMount.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.setInterval = origSetInterval;
        window.clearInterval = origClearInterval;
      }
    });
  });

  test("regression: ThreadDrawer keeps pending load-more target when a second refreshTick supersedes tick 1 before commit", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
      const editedText = "Deep root edited from feed";
      const reply101Text = "Reply 101 deep token";
      const makeMsg = (seq: number, text: string, isRoot = false) => ({
        id: isRoot
          ? rootId
          : `bbbbbbbb-bbbb-4bbb-8bbb-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: isRoot ? 101 : 0,
        latestReplyAt: isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: isRoot && text === editedText ? 1 : 0,
        editedAt:
          isRoot && text === editedText ? "2026-12-20T10:06:00.000Z" : null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const initialRoot = makeMsg(1, "Original deep root", true);
      const editedRoot = makeMsg(1, editedText, true);
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );
      const page2Replies = [makeMsg(102, reply101Text)];

      let edited = false;
      let afterSeqCalls = 0;
      const staleLoadMoreGate: { current: (() => void) | null } = {
        current: null,
      };
      const tick1Page2Gate: { current: (() => void) | null } = {
        current: null,
      };

      dom.setFetch(async (input, init) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (url.pathname === "/api/workspaces/team/messages/thread") {
          const afterSeq = url.searchParams.get("afterSequence");
          const currentRoot = edited ? editedRoot : initialRoot;
          if (afterSeq === null) {
            return Response.json({
              root: currentRoot,
              replies: page1Replies,
              hasMore: true,
              nextAfterSequence: "101",
            });
          }
          afterSeqCalls += 1;
          const callNum = afterSeqCalls;
          if (callNum === 1) {
            await new Promise<void>((resolve, reject) => {
              staleLoadMoreGate.current = resolve;
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("Aborted", "AbortError")),
              );
            });
          } else if (callNum === 2) {
            await new Promise<void>((resolve) => {
              tick1Page2Gate.current = resolve;
            });
          }
          return Response.json({
            root: currentRoot,
            replies: page2Replies,
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const setTickRef: {
        current: React.Dispatch<React.SetStateAction<number>> | null;
      } = { current: null };

      function ThreadDrawerHarness() {
        const [tick, setTick] = React.useState(0);
        setTickRef.current = setTick;
        return React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: SAMPLE_SHELL_VIEW,
          conversationId: CONV_ID,
          threadRootMessageId: rootId,
          refreshTick: tick,
          isChannel: true,
          isArchived: false,
          isMobile: false,
          members: [],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => undefined,
        });
      }

      const queryClient = createAppQueryClient();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      try {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerHarness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();
        expect(mounted.container.textContent).toContain("Original deep root");
        expect(mounted.container.textContent).not.toContain(reply101Text);

        const loadMoreBtn = findButtonByText(
          mounted.container,
          "Load more replies",
        );
        expect(loadMoreBtn).toBeDefined();
        await clickNode(loadMoreBtn);
        await flushDom();
        expect(afterSeqCalls).toBe(1);

        edited = true;
        await React.act(async () => {
          setTickRef.current?.(1);
          await Promise.resolve();
        });
        await flushDom();
        expect(afterSeqCalls).toBe(2);
        expect(tick1Page2Gate.current).not.toBeNull();

        tick1Page2Gate.current?.();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await React.act(async () => {
          setTickRef.current?.(2);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        await flushDom();

        expect(mounted.container.textContent).toContain(editedText);
        expect(mounted.container.textContent).toContain(reply101Text);
        expect(afterSeqCalls).toBe(3);
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
      }
    });
  });

  test("regression: ThreadDrawer keeps pending reply drain ticket when a second refreshTick supersedes tick 1 before commit", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
      const newReplyText = "New reply 101 drain token";
      const makeMsg = (seq: number, text: string, isRoot = false) => ({
        id: isRoot
          ? rootId
          : `cccccccc-cccc-4ccc-8ccc-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: isRoot ? 101 : 0,
        latestReplyAt: isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const rootMsg = makeMsg(1, "Deep drain root", true);
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );
      const sentReply = makeMsg(102, newReplyText);

      let afterSeqCalls = 0;
      const tick1Page2Gate: { current: (() => void) | null } = {
        current: null,
      };

      dom.setFetch(async (input, init) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (
          url.pathname === "/api/workspaces/team/messages" &&
          init?.method === "POST"
        ) {
          return Response.json(
            {
              id: sentReply.id,
              conversationId: CONV_ID,
              sequence: "102",
              postedAt: sentReply.postedAt,
              inboxCount: 1,
              replayed: false,
              threadRootMessageId: rootId,
              broadcastToChannel: false,
              mentionParticipantIds: [],
            },
            { status: 201 },
          );
        }
        if (url.pathname === "/api/workspaces/team/messages/thread") {
          const afterSeq = url.searchParams.get("afterSequence");
          if (afterSeq === null) {
            return Response.json({
              root: rootMsg,
              replies: page1Replies,
              hasMore: true,
              nextAfterSequence: "101",
            });
          }
          afterSeqCalls += 1;
          if (afterSeqCalls === 1) {
            await new Promise<void>((resolve) => {
              tick1Page2Gate.current = resolve;
            });
          }
          return Response.json({
            root: rootMsg,
            replies: [sentReply],
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const setTickRef: {
        current: React.Dispatch<React.SetStateAction<number>> | null;
      } = { current: null };

      function ThreadDrawerDrainHarness() {
        const [tick, setTick] = React.useState(0);
        setTickRef.current = setTick;
        return React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: SAMPLE_SHELL_VIEW,
          conversationId: CONV_ID,
          threadRootMessageId: rootId,
          refreshTick: tick,
          isChannel: true,
          isArchived: false,
          isMobile: false,
          members: [],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => {
            setTick((prev) => prev + 1);
          },
        });
      }

      const queryClient = createAppQueryClient();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      try {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerDrainHarness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();
        expect(mounted.container.textContent).toContain("Deep drain root");
        expect(mounted.container.textContent).not.toContain(newReplyText);

        const textarea = walkNodes(mounted.container).find(
          (node) => node.id === "thread-reply-input",
        );
        expect(textarea).toBeDefined();
        await setInputValue(textarea, newReplyText);
        const form = walkNodes(mounted.container).find(
          (node) => node.tagName === "FORM",
        );
        expect(form).toBeDefined();
        await submitNode(form);
        await flushDom();
        expect(afterSeqCalls).toBe(1);
        expect(tick1Page2Gate.current).not.toBeNull();

        tick1Page2Gate.current?.();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await React.act(async () => {
          setTickRef.current?.(2);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        await flushDom();

        expect(mounted.container.textContent).toContain(newReplyText);
        expect(afterSeqCalls).toBe(2);
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
      }
    });
  });

  test("regression (S1): ThreadDrawer recovers page 2 after a transient page-2 error drops 101 committed replies to 100", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4";
      const reply101Text = "Reply 101 S1 recovery token";
      const makeMsg = (seq: number, text: string, isRoot = false) => ({
        id: isRoot
          ? rootId
          : `eeeeeeee-eeee-4eee-8eee-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: isRoot ? 101 : 0,
        latestReplyAt: isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const rootMsg = makeMsg(1, "S1 recovery root", true);
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );
      const page2Replies = [makeMsg(102, reply101Text)];

      const afterSeqRequests: string[] = [];
      let failPage2 = false;

      dom.setFetch(async (input) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (url.pathname === "/api/workspaces/team/messages/thread") {
          const afterSeq = url.searchParams.get("afterSequence");
          if (afterSeq === null) {
            return Response.json({
              root: rootMsg,
              replies: page1Replies,
              hasMore: true,
              nextAfterSequence: "101",
            });
          }
          afterSeqRequests.push(afterSeq);
          if (failPage2) {
            return Response.json(
              { error: { message: "Temporary page 2 outage" } },
              { status: 503 },
            );
          }
          return Response.json({
            root: rootMsg,
            replies: page2Replies,
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const setTickRef: {
        current: React.Dispatch<React.SetStateAction<number>> | null;
      } = { current: null };

      function ThreadDrawerS1Harness() {
        const [tick, setTick] = React.useState(0);
        setTickRef.current = setTick;
        return React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: SAMPLE_SHELL_VIEW,
          conversationId: CONV_ID,
          threadRootMessageId: rootId,
          refreshTick: tick,
          isChannel: true,
          isArchived: false,
          isMobile: false,
          members: [],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => undefined,
        });
      }

      const queryClient = createAppQueryClient();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      try {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerS1Harness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();

        const loadMoreBtn = findButtonByText(
          mounted.container,
          "Load more replies",
        );
        expect(loadMoreBtn).toBeDefined();
        await clickNode(loadMoreBtn);
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101"]);
        expect(mounted.container.textContent).toContain(reply101Text);

        failPage2 = true;
        await React.act(async () => {
          setTickRef.current?.(1);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101", "101"]);
        expect(mounted.container.textContent).toContain(
          "Temporary page 2 outage",
        );
        expect(mounted.container.textContent).not.toContain(reply101Text);

        failPage2 = false;
        await React.act(async () => {
          setTickRef.current?.(2);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101", "101", "101"]);
        expect(mounted.container.textContent).toContain(reply101Text);
        expect(mounted.container.textContent).not.toContain(
          "Temporary page 2 outage",
        );
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
      }
    });
  });

  test("regression (S2): completed target pagination cleanup preserves a newer manual loadMoreMutation across refreshTick", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
      const targetReplyId = "ffffffff-ffff-4fff-8fff-000000000102";
      const reply201Text = "Reply 201 manual page-3 token";
      const makeMsg = (seq: number, text: string, isRoot = false) => ({
        id: isRoot
          ? rootId
          : seq === 102
            ? targetReplyId
            : `ffffffff-ffff-4fff-8fff-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: isRoot ? 201 : 0,
        latestReplyAt: isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const rootMsg = makeMsg(1, "S2 target pagination root", true);
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );
      const page2Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 102, `Reply ${idx + 101}`),
      );
      const page3Replies = [makeMsg(202, reply201Text)];

      const afterSeqRequests: string[] = [];
      let page3Calls = 0;

      dom.setFetch(async (input, init) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (url.pathname === "/api/workspaces/team/messages/thread") {
          const afterSeq = url.searchParams.get("afterSequence");
          if (afterSeq === null) {
            return Response.json({
              root: rootMsg,
              replies: page1Replies,
              hasMore: true,
              nextAfterSequence: "101",
            });
          }
          afterSeqRequests.push(afterSeq);
          if (afterSeq === "101") {
            return Response.json({
              root: rootMsg,
              replies: page2Replies,
              hasMore: true,
              nextAfterSequence: "201",
            });
          }
          page3Calls += 1;
          if (page3Calls === 1) {
            await new Promise<void>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("Aborted", "AbortError")),
              );
            });
          }
          return Response.json({
            root: rootMsg,
            replies: page3Replies,
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const setTickRef: {
        current: React.Dispatch<React.SetStateAction<number>> | null;
      } = { current: null };
      const setTargetRef: {
        current: React.Dispatch<React.SetStateAction<string | null>> | null;
      } = { current: null };

      function ThreadDrawerS2Harness() {
        const [tick, setTick] = React.useState(0);
        const [targetId, setTargetId] = React.useState<string | null>(null);
        setTickRef.current = setTick;
        setTargetRef.current = setTargetId;
        return React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: SAMPLE_SHELL_VIEW,
          conversationId: CONV_ID,
          threadRootMessageId: rootId,
          targetMessageId: targetId,
          refreshTick: tick,
          isChannel: true,
          isArchived: false,
          isMobile: false,
          members: [],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => undefined,
        });
      }

      const queryClient = createAppQueryClient();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      const hadCss = "CSS" in globalThis;
      const origCss = Reflect.get(globalThis, "CSS");
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      Reflect.set(globalThis, "CSS", {
        escape: (value: string) => value,
      });
      try {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerS2Harness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual([]);

        await React.act(async () => {
          setTargetRef.current?.(targetReplyId);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101"]);

        const loadMoreBtn = findButtonByText(
          mounted.container,
          "Load more replies",
        );
        expect(loadMoreBtn).toBeDefined();
        await clickNode(loadMoreBtn);
        await flushDom();
        expect(afterSeqRequests).toEqual(["101", "201"]);

        await React.act(async () => {
          setTickRef.current?.(1);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        await flushDom();

        expect(afterSeqRequests).toEqual(["101", "201", "101", "201"]);
        expect(mounted.container.textContent).toContain(reply201Text);
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
        if (hadCss) {
          Reflect.set(globalThis, "CSS", origCss);
        } else {
          Reflect.deleteProperty(globalThis, "CSS");
        }
      }
    });
  });

  test("regression (S3): repeated or missing pagination cursor reports page error, keeps reply drain open, and recovers on next refresh", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6";
      const sentReplyText = "Reply 101 S3 drain token";
      const makeMsg = (seq: number, text: string, isRoot = false) => ({
        id: isRoot
          ? rootId
          : `11111111-2222-4333-8444-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: isRoot ? 101 : 0,
        latestReplyAt: isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const rootMsg = makeMsg(1, "S3 cursor root", true);
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );
      const sentReply = makeMsg(102, sentReplyText);

      const afterSeqRequests: string[] = [];
      let page1Mode: "normal" | "missing_cursor" = "normal";
      let page2Mode: "repeat_cursor" | "normal" = "repeat_cursor";

      dom.setFetch(async (input, init) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (
          url.pathname === "/api/workspaces/team/messages" &&
          init?.method === "POST"
        ) {
          return Response.json(
            {
              id: sentReply.id,
              conversationId: CONV_ID,
              sequence: "102",
              postedAt: sentReply.postedAt,
              inboxCount: 1,
              replayed: false,
              threadRootMessageId: rootId,
              broadcastToChannel: false,
              mentionParticipantIds: [],
            },
            { status: 201 },
          );
        }
        if (url.pathname === "/api/workspaces/team/messages/thread") {
          const afterSeq = url.searchParams.get("afterSequence");
          if (afterSeq === null) {
            return Response.json({
              root: rootMsg,
              replies: page1Replies,
              hasMore: true,
              nextAfterSequence: page1Mode === "missing_cursor" ? null : "101",
            });
          }
          afterSeqRequests.push(afterSeq);
          if (page2Mode === "repeat_cursor") {
            return Response.json({
              root: rootMsg,
              replies: [],
              hasMore: true,
              nextAfterSequence: "101",
            });
          }
          return Response.json({
            root: rootMsg,
            replies: [sentReply],
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const setTickRef: {
        current: React.Dispatch<React.SetStateAction<number>> | null;
      } = { current: null };

      function ThreadDrawerS3Harness() {
        const [tick, setTick] = React.useState(0);
        setTickRef.current = setTick;
        return React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: SAMPLE_SHELL_VIEW,
          conversationId: CONV_ID,
          threadRootMessageId: rootId,
          refreshTick: tick,
          isChannel: true,
          isArchived: false,
          isMobile: false,
          members: [],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => {
            setTick((prev) => prev + 1);
          },
        });
      }

      const queryClient = createAppQueryClient();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      try {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerS3Harness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();

        const textarea = walkNodes(mounted.container).find(
          (node) => node.id === "thread-reply-input",
        );
        expect(textarea).toBeDefined();
        await setInputValue(textarea, sentReplyText);
        const form = walkNodes(mounted.container).find(
          (node) => node.tagName === "FORM",
        );
        expect(form).toBeDefined();
        await submitNode(form);
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101"]);
        expect(mounted.container.textContent).toContain(
          "Unable to load more replies.",
        );
        expect(mounted.container.textContent).toContain(`${sentReplyText}Sent`);

        page1Mode = "missing_cursor";
        await React.act(async () => {
          setTickRef.current?.(2);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        expect(mounted.container.textContent).toContain(
          "Unable to load more replies.",
        );

        page1Mode = "normal";
        page2Mode = "normal";
        await React.act(async () => {
          setTickRef.current?.(3);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101", "101"]);
        expect(mounted.container.textContent).toContain(sentReplyText);
        expect(mounted.container.textContent).not.toContain(
          `${sentReplyText}Sent`,
        );
        expect(mounted.container.textContent).not.toContain(
          "Unable to load more replies.",
        );
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
      }
    });
  });

  test("regression (S4): fetchThreadPage rejects mismatched thread root so refresh waiters settle and drain progress survives", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7";
      const wrongRootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa999";
      const sentReplyText = "Reply 101 S4 waiter token";
      const makeMsg = (
        seq: number,
        text: string,
        opts?: { readonly id?: string; readonly isRoot?: boolean },
      ) => ({
        id:
          opts?.id ??
          (opts?.isRoot
            ? rootId
            : `22222222-3333-4444-8555-${String(seq).padStart(12, "0")}`),
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: opts?.isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: opts?.isRoot ? 101 : 0,
        latestReplyAt: opts?.isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const rootMsg = makeMsg(1, "S4 root message", { isRoot: true });
      const wrongRootMsg = makeMsg(1, "Wrong root message", {
        id: wrongRootId,
        isRoot: true,
      });
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );
      const sentReply = makeMsg(102, sentReplyText);

      let returnWrongRoot = false;
      const afterSeqRequests: string[] = [];

      dom.setFetch(async (input, init) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (
          url.pathname === "/api/workspaces/team/messages" &&
          init?.method === "POST"
        ) {
          returnWrongRoot = true;
          return Response.json(
            {
              id: sentReply.id,
              conversationId: CONV_ID,
              sequence: "102",
              postedAt: sentReply.postedAt,
              inboxCount: 1,
              replayed: false,
              threadRootMessageId: rootId,
              broadcastToChannel: false,
              mentionParticipantIds: [],
            },
            { status: 201 },
          );
        }
        if (url.pathname === "/api/workspaces/team/messages/thread") {
          const afterSeq = url.searchParams.get("afterSequence");
          if (afterSeq === null) {
            return Response.json({
              root: returnWrongRoot ? wrongRootMsg : rootMsg,
              replies: page1Replies,
              hasMore: true,
              nextAfterSequence: "101",
            });
          }
          afterSeqRequests.push(afterSeq);
          return Response.json({
            root: returnWrongRoot ? wrongRootMsg : rootMsg,
            replies: [sentReply],
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const setTickRef: {
        current: React.Dispatch<React.SetStateAction<number>> | null;
      } = { current: null };

      function ThreadDrawerS4Harness() {
        const [tick, setTick] = React.useState(0);
        setTickRef.current = setTick;
        return React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: SAMPLE_SHELL_VIEW,
          conversationId: CONV_ID,
          threadRootMessageId: rootId,
          refreshTick: tick,
          isChannel: true,
          isArchived: false,
          isMobile: false,
          members: [],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => {
            setTick((prev) => prev + 1);
          },
        });
      }

      const queryClient = createAppQueryClient();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      try {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerS4Harness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();

        const textarea = walkNodes(mounted.container).find(
          (node) => node.id === "thread-reply-input",
        );
        expect(textarea).toBeDefined();
        await setInputValue(textarea, sentReplyText);
        const form = walkNodes(mounted.container).find(
          (node) => node.tagName === "FORM",
        );
        expect(form).toBeDefined();
        await submitNode(form);
        await flushDom();
        await flushDom();

        expect(mounted.container.textContent).not.toContain("Sending...");
        expect(mounted.container.textContent).toContain(
          "Received an invalid thread response.",
        );

        returnWrongRoot = false;
        await React.act(async () => {
          setTickRef.current?.(2);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();

        expect(afterSeqRequests).toEqual(["101"]);
        expect(mounted.container.textContent).toContain(sentReplyText);
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
      }
    });
  });

  test("regression (S3 page-1 missing cursor): initial page-1 load with hasMore=true and null cursor surfaces load-more error without active target or drain", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8";
      const makeMsg = (seq: number, text: string, isRoot = false) => ({
        id: isRoot
          ? rootId
          : `33333333-4444-4555-8666-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: isRoot ? 101 : 0,
        latestReplyAt: isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const rootMsg = makeMsg(1, "S3 page-1 missing cursor root", true);
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );

      let missingCursor = true;

      dom.setFetch(async (input) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (url.pathname === "/api/workspaces/team/messages/thread") {
          return Response.json({
            root: rootMsg,
            replies: page1Replies,
            hasMore: true,
            nextAfterSequence: missingCursor ? null : "101",
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const setTickRef: {
        current: React.Dispatch<React.SetStateAction<number>> | null;
      } = { current: null };

      function ThreadDrawerMissingCursorHarness() {
        const [tick, setTick] = React.useState(0);
        setTickRef.current = setTick;
        return React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: SAMPLE_SHELL_VIEW,
          conversationId: CONV_ID,
          threadRootMessageId: rootId,
          refreshTick: tick,
          isChannel: true,
          isArchived: false,
          isMobile: false,
          members: [],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => undefined,
        });
      }

      const queryClient = createAppQueryClient();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      try {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerMissingCursorHarness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();

        expect(mounted.container.textContent).toContain(
          "S3 page-1 missing cursor root",
        );
        expect(mounted.container.textContent).toContain(
          "Unable to load more replies.",
        );

        missingCursor = false;
        await React.act(async () => {
          setTickRef.current?.(1);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();

        expect(mounted.container.textContent).not.toContain(
          "Unable to load more replies.",
        );
        expect(
          findButtonByText(mounted.container, "Load more replies"),
        ).toBeDefined();
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
      }
    });
  });

  test("regression (S7): target pagination validates cursors before cache writes, keeps error visible, and preserves last valid cursor for retry", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9";
      const targetReplyId = "44444444-5555-4666-8777-000000000202";
      const reply201Text = "Reply 201 S7 recovered target";
      const makeMsg = (seq: number, text: string, isRoot = false) => ({
        id: isRoot
          ? rootId
          : seq === 202
            ? targetReplyId
            : `44444444-5555-4666-8777-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: isRoot ? 201 : 0,
        latestReplyAt: isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const rootMsg = makeMsg(1, "S7 target cursor root", true);
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );
      const page2Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 102, `Reply ${idx + 101}`),
      );
      const page3Replies = [makeMsg(202, reply201Text)];

      const runCase = async (mode: "missing_page2" | "repeated_page3") => {
        const afterSeqRequests: string[] = [];
        let broken = true;

        dom.setFetch(async (input) => {
          const rawUrl = typeof input === "string" ? input : input.toString();
          const url = new URL(rawUrl, "http://127.0.0.1:3700");
          if (url.pathname === "/api/workspaces/team/messages/thread") {
            const afterSeq = url.searchParams.get("afterSequence");
            if (afterSeq === null) {
              return Response.json({
                root: rootMsg,
                replies: page1Replies,
                hasMore: true,
                nextAfterSequence: "101",
              });
            }
            afterSeqRequests.push(afterSeq);
            if (afterSeq === "101") {
              if (mode === "missing_page2" && broken) {
                return Response.json({
                  root: rootMsg,
                  replies: page2Replies,
                  hasMore: true,
                  nextAfterSequence: null,
                });
              }
              return Response.json({
                root: rootMsg,
                replies: page2Replies,
                hasMore: true,
                nextAfterSequence: "201",
              });
            }
            if (mode === "repeated_page3" && broken) {
              return Response.json({
                root: rootMsg,
                replies: [],
                hasMore: true,
                nextAfterSequence: "201",
              });
            }
            return Response.json({
              root: rootMsg,
              replies: page3Replies,
              hasMore: false,
              nextAfterSequence: null,
            });
          }
          return Response.json({ ok: true }, { status: 200 });
        });

        const setTargetRef: {
          current: React.Dispatch<React.SetStateAction<string | null>> | null;
        } = { current: null };

        function ThreadDrawerS7Harness() {
          const [targetId, setTargetId] = React.useState<string | null>(null);
          setTargetRef.current = setTargetId;
          return React.createElement(ThreadDrawer, {
            chatScope: CHAT_SCOPE,
            reading: STILL_READING,
            workspaceSlug: "team",
            view: SAMPLE_SHELL_VIEW,
            conversationId: CONV_ID,
            threadRootMessageId: rootId,
            targetMessageId: targetId,
            refreshTick: 0,
            isChannel: true,
            isArchived: false,
            isMobile: false,
            members: [],
            onClose: () => undefined,
            onOpenRevisions: () => undefined,
            onMutated: async () => undefined,
          });
        }

        const queryClient = createAppQueryClient();
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerS7Harness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();

        await React.act(async () => {
          setTargetRef.current?.(targetReplyId);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        await flushDom();

        expect(mounted.container.textContent).toContain(
          "Unable to load more replies.",
        );
        const retryBtn = findButtonByText(
          mounted.container,
          "Load more replies",
        );
        expect(retryBtn).toBeDefined();

        broken = false;
        await clickNode(retryBtn);
        await flushDom();
        await flushDom();

        if (mode === "missing_page2") {
          expect(afterSeqRequests).toEqual(["101", "101"]);
          expect(mounted.container.textContent).not.toContain(
            "Unable to load more replies.",
          );
        } else {
          expect(afterSeqRequests).toEqual(["101", "201", "201"]);
          expect(mounted.container.textContent).toContain(reply201Text);
          expect(mounted.container.textContent).not.toContain(
            "Unable to load more replies.",
          );
        }
        await mounted.unmount();
      };

      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      const hadCss = "CSS" in globalThis;
      const origCss = Reflect.get(globalThis, "CSS");
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      Reflect.set(globalThis, "CSS", {
        escape: (value: string) => value,
      });
      try {
        await runCase("missing_page2");
        await runCase("repeated_page3");
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
        if (hadCss) {
          Reflect.set(globalThis, "CSS", origCss);
        } else {
          Reflect.deleteProperty(globalThis, "CSS");
        }
      }
    });
  });

  test("regression (S3 manual page-3 error): background refresh loading pages 1 and 2 keeps manual page-3 error until a request passes cursor 201", async () => {
    await withMountedDom(async (dom) => {
      const rootId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10";
      const reply201Text = "Reply 201 manual page-3 recovered";
      const makeMsg = (seq: number, text: string, isRoot = false) => ({
        id: isRoot
          ? rootId
          : `55555555-6666-4777-8888-${String(seq).padStart(12, "0")}`,
        conversationId: CONV_ID,
        senderParticipantId: PART_ID,
        senderDisplayName: "Alice",
        senderHandle: "alice",
        sequence: String(seq),
        postedAt: "2026-12-20T10:00:00.000Z",
        threadRootMessageId: isRoot ? null : rootId,
        broadcastToChannel: false,
        replyCount: isRoot ? 201 : 0,
        latestReplyAt: isRoot ? "2026-12-20T10:05:00.000Z" : null,
        latestReply: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        status: "live" as const,
        kind: "message" as const,
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        blocks: [{ type: "text" as const, text }],
        mentions: [],
      });
      const rootMsg = makeMsg(1, "S3 manual page-3 root", true);
      const page1Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 2, `Reply ${idx + 1}`),
      );
      const page2Replies = Array.from({ length: 100 }, (_, idx) =>
        makeMsg(idx + 102, `Reply ${idx + 101}`),
      );
      const page3Replies = [makeMsg(202, reply201Text)];

      const afterSeqRequests: string[] = [];
      let failPage3 = true;

      dom.setFetch(async (input) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://127.0.0.1:3700");
        if (url.pathname === "/api/workspaces/team/messages/thread") {
          const afterSeq = url.searchParams.get("afterSequence");
          if (afterSeq === null) {
            return Response.json({
              root: rootMsg,
              replies: page1Replies,
              hasMore: true,
              nextAfterSequence: "101",
            });
          }
          afterSeqRequests.push(afterSeq);
          if (afterSeq === "101") {
            return Response.json({
              root: rootMsg,
              replies: page2Replies,
              hasMore: true,
              nextAfterSequence: "201",
            });
          }
          if (failPage3) {
            return Response.json(
              { error: { message: "Page 3 temporary outage" } },
              { status: 503 },
            );
          }
          return Response.json({
            root: rootMsg,
            replies: page3Replies,
            hasMore: false,
            nextAfterSequence: null,
          });
        }
        return Response.json({ ok: true }, { status: 200 });
      });

      const setTickRef: {
        current: React.Dispatch<React.SetStateAction<number>> | null;
      } = { current: null };

      function ThreadDrawerManualPage3Harness() {
        const [tick, setTick] = React.useState(0);
        setTickRef.current = setTick;
        return React.createElement(ThreadDrawer, {
          chatScope: CHAT_SCOPE,
          reading: STILL_READING,
          workspaceSlug: "team",
          view: SAMPLE_SHELL_VIEW,
          conversationId: CONV_ID,
          threadRootMessageId: rootId,
          refreshTick: tick,
          isChannel: true,
          isArchived: false,
          isMobile: false,
          members: [],
          onClose: () => undefined,
          onOpenRevisions: () => undefined,
          onMutated: async () => undefined,
        });
      }

      const queryClient = createAppQueryClient();
      const origSetTimeout = window.setTimeout;
      const origClearTimeout = window.clearTimeout;
      const origRaf = window.requestAnimationFrame;
      const origCancelRaf = window.cancelAnimationFrame;
      Reflect.set(window, "setTimeout", globalThis.setTimeout);
      Reflect.set(window, "clearTimeout", globalThis.clearTimeout);
      Reflect.set(window, "requestAnimationFrame", () => 1);
      Reflect.set(window, "cancelAnimationFrame", () => undefined);
      try {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(ThreadDrawerManualPage3Harness), {
            queryClient,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();
        await flushDom();

        await clickNode(
          findButtonByText(mounted.container, "Load more replies"),
        );
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101"]);

        await clickNode(
          findButtonByText(mounted.container, "Load more replies"),
        );
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101", "201"]);
        expect(mounted.container.textContent).toContain(
          "Page 3 temporary outage",
        );

        await React.act(async () => {
          setTickRef.current?.(1);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101", "201", "101"]);
        expect(mounted.container.textContent).toContain(
          "Page 3 temporary outage",
        );

        failPage3 = false;
        await clickNode(
          findButtonByText(mounted.container, "Load more replies"),
        );
        await flushDom();
        await flushDom();
        expect(afterSeqRequests).toEqual(["101", "201", "101", "201"]);
        expect(mounted.container.textContent).toContain(reply201Text);
        expect(mounted.container.textContent).not.toContain(
          "Page 3 temporary outage",
        );
        await mounted.unmount();
      } finally {
        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancelRaf;
      }
    });
  });

  test("[control:mc-mounted-invites] regression (issue #44): WorkspaceInvitesDialog keeps raw invite URLs out of MutationCache, clears component memory on close, and drops late tokens from closed sessions", async () => {
    await withMountedDom(async (dom) => {
      for (const client of [createAppQueryClient(), new QueryClient()]) {
        const audit = attachMutationCacheAudit(client);
        try {
          let resolveFirstIssue: ((res: Response) => void) | null = null;
          let resolveSecondIssue: ((res: Response) => void) | null = null;
          let postCount = 0;

          dom.setFetch(async (input, init) => {
            const url = typeof input === "string" ? input : input.toString();
            const method = (init?.method ?? "GET").toUpperCase();
            if (url.includes("/invites") && method === "GET") {
              return new Response(JSON.stringify({ invites: [] }), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            }
            if (url.includes("/invites") && method === "POST") {
              postCount += 1;
              const currentPost = postCount;
              return new Promise<Response>((resolve) => {
                if (currentPost === 1) {
                  resolveFirstIssue = resolve;
                } else {
                  resolveSecondIssue = resolve;
                }
              });
            }
            return new Response(JSON.stringify({}), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          });

          const mounted = await dom.mount(
            wrapProviders(
              React.createElement(WorkspaceInvitesDialog, {
                view: SAMPLE_SHELL_VIEW,
              }),
              { queryClient: client },
            ),
          );

          const trigger = walkNodes(mounted.container).find(
            (node) =>
              node.tagName === "BUTTON" &&
              node.getAttribute("aria-label") === "Invite members",
          );
          expect(trigger).toBeDefined();
          await clickNode(trigger);
          await flushDom();

          const form = findFirstByTag(mounted.container, "FORM");
          expect(form).toBeDefined();
          await submitNode(form);
          await flushDom();
          expect(resolveFirstIssue).not.toBeNull();

          await React.act(async () => {
            resolveFirstIssue?.(
              new Response(
                JSON.stringify({ rawToken: "ws_invite_secret_token_999" }),
                {
                  status: 201,
                  headers: { "content-type": "application/json" },
                },
              ),
            );
            await Promise.resolve();
          });
          await flushDom();
          await flushDom();

          const linkInput = walkNodes(mounted.container).find(
            (node) =>
              node.tagName === "INPUT" &&
              node.getAttribute("aria-label") === "Generated invite link",
          );
          expect(linkInput?.value).toBe(
            "https://app.nech.dev/invite/ws_invite_secret_token_999",
          );
          audit.expectCleanAndTransitioned([
            "ws_invite_secret_token_999",
            "/invite/",
          ]);
          expect(client.getMutationCache().getAll()).toHaveLength(0);

          const closeBtn = findButtonByText(mounted.container, "Close");
          expect(closeBtn).toBeDefined();
          await clickNode(closeBtn);
          await flushDom();

          const linkAfterClose = walkNodes(mounted.container).find(
            (node) =>
              node.tagName === "INPUT" &&
              node.getAttribute("aria-label") === "Generated invite link",
          );
          expect(linkAfterClose).toBeUndefined();

          await clickNode(trigger);
          await flushDom();
          const linkOnReopen = walkNodes(mounted.container).find(
            (node) =>
              node.tagName === "INPUT" &&
              node.getAttribute("aria-label") === "Generated invite link",
          );
          expect(linkOnReopen).toBeUndefined();

          const form2 = findFirstByTag(mounted.container, "FORM");
          expect(form2).toBeDefined();
          await submitNode(form2);
          await flushDom();
          expect(resolveSecondIssue).not.toBeNull();

          const closeBtn2 = findButtonByText(mounted.container, "Close");
          expect(closeBtn2).toBeDefined();
          await clickNode(closeBtn2);
          await flushDom();

          await React.act(async () => {
            resolveSecondIssue?.(
              new Response(
                JSON.stringify({ rawToken: "ws_invite_late_token_888" }),
                {
                  status: 201,
                  headers: { "content-type": "application/json" },
                },
              ),
            );
            await Promise.resolve();
          });
          await flushDom();
          await flushDom();

          audit.expectCleanAndTransitioned([
            "ws_invite_secret_token_999",
            "ws_invite_late_token_888",
            "/invite/",
          ]);
          expect(client.getMutationCache().getAll()).toHaveLength(0);

          await clickNode(trigger);
          await flushDom();
          const lateLinkInput = walkNodes(mounted.container).find(
            (node) =>
              node.tagName === "INPUT" &&
              node.getAttribute("aria-label") === "Generated invite link",
          );
          expect(lateLinkInput).toBeUndefined();

          await mounted.unmount();
        } finally {
          audit.unsubscribe();
        }
      }
    });
  });

  test("regression (issue #44 S2): WorkspaceInvitesDialog hides Workspace A invite URL immediately during Workspace B render before effects run", async () => {
    await withMountedDom(async (dom) => {
      const client = createAppQueryClient();
      dom.setFetch(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.includes("/invites") && method === "GET") {
          return new Response(JSON.stringify({ invites: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/invites") && method === "POST") {
          return new Response(
            JSON.stringify({ rawToken: "ws_a_secret_token_s2" }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });

      const viewA: WorkspaceShellView = {
        ...SAMPLE_SHELL_VIEW,
        workspace: { id: WS_ID, slug: "team-a", name: "Team A" },
      };
      const viewB: WorkspaceShellView = {
        ...SAMPLE_SHELL_VIEW,
        workspace: {
          id: "11111111-1111-4111-8111-111111111112",
          slug: "team-b",
          name: "Team B",
        },
      };

      const layoutSnapshots: Array<{
        readonly slug: string;
        readonly hasWorkspaceBTitle: boolean;
        readonly linkValue: string | null;
      }> = [];
      let setViewRef: ((next: WorkspaceShellView) => void) | null = null;
      const hostRef: { current: FakeDomNode | null } = { current: null };

      function S2Harness() {
        const [activeView, setActiveView] =
          React.useState<WorkspaceShellView>(viewA);
        setViewRef = setActiveView;
        React.useLayoutEffect(() => {
          const root = hostRef.current;
          if (root === null) return;
          const linkInput = walkNodes(root).find(
            (node) =>
              node.tagName === "INPUT" &&
              node.getAttribute("aria-label") === "Generated invite link",
          );
          layoutSnapshots.push({
            slug: activeView.workspace.slug,
            hasWorkspaceBTitle: root.textContent.includes("Invite to Team B"),
            linkValue: linkInput?.value ?? null,
          });
        });
        return React.createElement(WorkspaceInvitesDialog, {
          view: activeView,
        });
      }

      const mounted = await dom.mount(
        wrapProviders(React.createElement(S2Harness), { queryClient: client }),
      );
      hostRef.current = mounted.container;

      const trigger = walkNodes(mounted.container).find(
        (node) =>
          node.tagName === "BUTTON" &&
          node.getAttribute("aria-label") === "Invite members",
      );
      await clickNode(trigger);
      await flushDom();
      await submitNode(findFirstByTag(mounted.container, "FORM"));
      await flushDom();
      await flushDom();

      const linkInA = walkNodes(mounted.container).find(
        (node) =>
          node.tagName === "INPUT" &&
          node.getAttribute("aria-label") === "Generated invite link",
      );
      expect(linkInA?.value).toBe(
        "https://app.nech.dev/invite/ws_a_secret_token_s2",
      );

      layoutSnapshots.length = 0;
      await React.act(async () => {
        setViewRef?.(viewB);
        await Promise.resolve();
      });
      await flushDom();

      const workspaceBSnapshots = layoutSnapshots.filter(
        (snap) => snap.slug === "team-b",
      );
      expect(workspaceBSnapshots.length).toBeGreaterThan(0);
      for (const snap of workspaceBSnapshots) {
        expect(snap.linkValue).toBeNull();
      }
      await mounted.unmount();
    });
  });

  test("regression (issue #44 S9): WorkspaceInvitesDialog suppresses toast when Workspace A invite finishes late in Workspace B while still invalidating Workspace A invites", async () => {
    await withMountedDom(async (dom) => {
      const client = createAppQueryClient();
      const toastSpy = spyOn(toast, "success");
      const invalidateSpy = spyOn(client, "invalidateQueries");
      try {
        let resolveInvitePost: ((res: Response) => void) | null = null;
        dom.setFetch(async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = (init?.method ?? "GET").toUpperCase();
          if (url.includes("/invites") && method === "GET") {
            return new Response(JSON.stringify({ invites: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.includes("/team-a/invites") && method === "POST") {
            return new Promise<Response>((resolve) => {
              resolveInvitePost = resolve;
            });
          }
          if (url.includes("/team-b/invites") && method === "POST") {
            return new Response(
              JSON.stringify({ rawToken: "ws_b_control_unkeyed_token" }),
              { status: 201, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(JSON.stringify({}), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        });

        const viewA: WorkspaceShellView = {
          ...SAMPLE_SHELL_VIEW,
          workspace: { id: WS_ID, slug: "team-a", name: "Team A" },
        };
        const viewB: WorkspaceShellView = {
          ...SAMPLE_SHELL_VIEW,
          workspace: {
            id: "11111111-1111-4111-8111-111111111112",
            slug: "team-b",
            name: "Team B",
          },
        };
        let setViewRef: ((next: WorkspaceShellView) => void) | null = null;

        function S9Harness() {
          const [activeView, setActiveView] =
            React.useState<WorkspaceShellView>(viewA);
          setViewRef = setActiveView;
          return React.createElement(WorkspaceInvitesDialog, {
            view: activeView,
          });
        }

        const mounted = await dom.mount(
          wrapProviders(React.createElement(S9Harness), {
            queryClient: client,
          }),
        );

        const trigger = walkNodes(mounted.container).find(
          (node) =>
            node.tagName === "BUTTON" &&
            node.getAttribute("aria-label") === "Invite members",
        );
        await clickNode(trigger);
        await flushDom();
        await submitNode(findFirstByTag(mounted.container, "FORM"));
        await flushDom();
        expect(resolveInvitePost).not.toBeNull();

        await React.act(async () => {
          setViewRef?.(viewB);
          await Promise.resolve();
        });
        await flushDom();

        await React.act(async () => {
          resolveInvitePost?.(
            new Response(
              JSON.stringify({ rawToken: "ws_a_late_toast_token" }),
              { status: 201, headers: { "content-type": "application/json" } },
            ),
          );
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();

        const findInviteLinkInput = (root: FakeDomNode) =>
          walkNodes(root).find(
            (node) =>
              node.tagName === "INPUT" &&
              node.getAttribute("aria-label") === "Generated invite link",
          );
        const allInputValues = (root: FakeDomNode) =>
          walkNodes(root)
            .filter((node) => node.tagName === "INPUT")
            .map((node) => node.value);

        expect(toastSpy).toHaveBeenCalledTimes(0);
        expect(invalidateSpy).toHaveBeenCalledWith({
          queryKey: [
            "workspace-invites",
            "11111111-1111-4111-8111-111111111111",
          ],
        });
        expect(findInviteLinkInput(mounted.container)).toBeUndefined();
        expect(allInputValues(mounted.container).join("\n")).not.toContain(
          "ws_a_late_toast_token",
        );
        expect(mounted.container.textContent).not.toContain(
          "ws_a_late_toast_token",
        );
        const triggerInB = walkNodes(mounted.container).find(
          (node) =>
            node.tagName === "BUTTON" &&
            node.getAttribute("aria-label") === "Invite members",
        );
        await clickNode(triggerInB);
        await flushDom();
        expect(findInviteLinkInput(mounted.container)).toBeUndefined();
        expect(allInputValues(mounted.container).join("\n")).not.toContain(
          "ws_a_late_toast_token",
        );
        await submitNode(findFirstByTag(mounted.container, "FORM"));
        await flushDom();
        await flushDom();
        expect(findInviteLinkInput(mounted.container)?.value).toBe(
          "https://app.nech.dev/invite/ws_b_control_unkeyed_token",
        );
        expect(toastSpy).toHaveBeenCalledTimes(1);
        expect(client.getMutationCache().getAll()).toHaveLength(0);
        await mounted.unmount();

        toastSpy.mockClear();
        invalidateSpy.mockClear();
        let resolveKeyedPost: ((res: Response) => void) | null = null;
        dom.setFetch(async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = (init?.method ?? "GET").toUpperCase();
          if (url.includes("/invites") && method === "GET") {
            return new Response(JSON.stringify({ invites: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.includes("/team-a/invites") && method === "POST") {
            return new Promise<Response>((resolve) => {
              resolveKeyedPost = resolve;
            });
          }
          if (url.includes("/team-b/invites") && method === "POST") {
            return new Response(
              JSON.stringify({ rawToken: "ws_b_control_keyed_token" }),
              { status: 201, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(JSON.stringify({}), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        });

        let setKeyedViewRef: ((next: WorkspaceShellView) => void) | null = null;
        let resolvedFromLayoutB = false;

        function KeyedS9Harness() {
          const [activeView, setActiveView] =
            React.useState<WorkspaceShellView>(viewA);
          setKeyedViewRef = setActiveView;
          React.useLayoutEffect(() => {
            if (activeView.workspace.slug !== "team-b" || resolvedFromLayoutB) {
              return;
            }
            resolvedFromLayoutB = true;
            void Promise.resolve().then(() => {
              resolveKeyedPost?.(
                new Response(
                  JSON.stringify({ rawToken: "ws_a_keyed_late_toast_token" }),
                  {
                    status: 201,
                    headers: { "content-type": "application/json" },
                  },
                ),
              );
            });
          }, [activeView.workspace.slug]);
          return React.createElement(WorkspaceInvitesDialog, {
            key: activeView.workspace.slug,
            view: activeView,
          });
        }

        const keyedMounted = await dom.mount(
          wrapProviders(React.createElement(KeyedS9Harness), {
            queryClient: client,
          }),
        );
        const keyedTrigger = walkNodes(keyedMounted.container).find(
          (node) =>
            node.tagName === "BUTTON" &&
            node.getAttribute("aria-label") === "Invite members",
        );
        await clickNode(keyedTrigger);
        await flushDom();
        await submitNode(findFirstByTag(keyedMounted.container, "FORM"));
        await flushDom();
        expect(resolveKeyedPost).not.toBeNull();

        Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
        try {
          React.startTransition(() => {
            setKeyedViewRef?.(viewB);
          });
          await new Promise((resolveDone) => setTimeout(resolveDone, 30));
        } finally {
          Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
        }
        await flushDom();

        expect(resolvedFromLayoutB).toBe(true);
        expect(toastSpy).toHaveBeenCalledTimes(0);
        expect(invalidateSpy).toHaveBeenCalledWith({
          queryKey: [
            "workspace-invites",
            "11111111-1111-4111-8111-111111111111",
          ],
        });
        expect(findInviteLinkInput(keyedMounted.container)).toBeUndefined();
        expect(allInputValues(keyedMounted.container).join("\n")).not.toContain(
          "ws_a_keyed_late_toast_token",
        );
        expect(keyedMounted.container.textContent).not.toContain(
          "ws_a_keyed_late_toast_token",
        );
        const keyedTriggerInB = walkNodes(keyedMounted.container).find(
          (node) =>
            node.tagName === "BUTTON" &&
            node.getAttribute("aria-label") === "Invite members",
        );
        await clickNode(keyedTriggerInB);
        await flushDom();
        expect(findInviteLinkInput(keyedMounted.container)).toBeUndefined();
        expect(allInputValues(keyedMounted.container).join("\n")).not.toContain(
          "ws_a_keyed_late_toast_token",
        );
        await submitNode(findFirstByTag(keyedMounted.container, "FORM"));
        await flushDom();
        await flushDom();
        expect(findInviteLinkInput(keyedMounted.container)?.value).toBe(
          "https://app.nech.dev/invite/ws_b_control_keyed_token",
        );
        expect(toastSpy).toHaveBeenCalledTimes(1);
        expect(client.getMutationCache().getAll()).toHaveLength(0);
        await keyedMounted.unmount();
      } finally {
        toastSpy.mockRestore();
        invalidateSpy.mockRestore();
      }
    });
  });

  test("[control:mc-mounted-shell] regression (issue #44): WorkspaceShellClient keeps message idempotency keys out of MutationCache during flight, after settlement, and while offline", async () => {
    await withMountedDom(async (dom) => {
      const activeChannel = SAMPLE_SHELL_VIEW.channels[0];
      expect(activeChannel).toBeDefined();
      if (activeChannel === undefined) return;
      const activeShellView: WorkspaceShellView = {
        ...SAMPLE_SHELL_VIEW,
        activeChannel,
        activeConversation: {
          kind: "channel",
          channel: activeChannel,
          members: [
            {
              participantId: PART_ID,
              displayName: "Alice",
              handle: "alice",
              kind: "human",
              workspaceRole: "admin",
              conversationRole: "owner",
            },
          ],
          instructions: {
            conversationId: CONV_ID,
            latest: null,
            versions: [],
          },
        },
      };

      for (const client of [createAppQueryClient(), new QueryClient()]) {
        const audit = attachMutationCacheAudit(client);
        try {
          const capturedKeys: string[] = [];
          let resolveSend: ((res: Response) => void) | null = null;

          dom.setFetch(async (input, init) => {
            const url = typeof input === "string" ? input : input.toString();
            const method = (init?.method ?? "GET").toUpperCase();
            if (url.includes("/messages") && method === "POST") {
              const parsed: unknown =
                typeof init?.body === "string" ? JSON.parse(init.body) : null;
              if (
                typeof parsed === "object" &&
                parsed !== null &&
                "idempotencyKey" in parsed &&
                typeof parsed.idempotencyKey === "string"
              ) {
                capturedKeys.push(parsed.idempotencyKey);
              }
              return new Promise<Response>((resolve) => {
                resolveSend = resolve;
              });
            }
            if (url.includes("/shell")) {
              return new Response(JSON.stringify(activeShellView), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            }
            if (url.includes("/artefacts")) {
              return new Response(
                JSON.stringify({ artefacts: [], nextCursor: null }),
                {
                  status: 200,
                  headers: { "content-type": "application/json" },
                },
              );
            }
            return new Response(JSON.stringify({}), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          });

          const mounted = await dom.mount(
            wrapProviders(
              React.createElement(WorkspaceShellClient, {
                initialView: activeShellView,
                routeKind: "channel",
              }),
              { queryClient: client, chrome: SAMPLE_CHROME },
            ),
          );
          await flushDom();

          const textarea = findById(mounted.container, "channel-message-input");
          expect(textarea).toBeDefined();
          await setInputValue(textarea, "Hello MutationCache check");
          const composerForm = walkNodes(mounted.container).find(
            (node) =>
              node.tagName === "FORM" &&
              findById(node, "channel-message-input") !== undefined,
          );
          expect(composerForm).toBeDefined();
          await submitNode(composerForm);
          await flushDom();

          expect(capturedKeys).toHaveLength(1);
          const sentKey = capturedKeys[0] ?? "";
          expect(sentKey.length).toBeGreaterThan(10);
          expect(audit.snapshots).toEqual([]);

          await React.act(async () => {
            resolveSend?.(
              new Response(
                JSON.stringify({
                  id: "77777777-7777-4777-8777-777777777701",
                  conversationId: CONV_ID,
                  sequence: "1",
                  postedAt: "2026-12-20T00:00:00.000Z",
                  inboxCount: 1,
                  replayed: false,
                  threadRootMessageId: null,
                  broadcastToChannel: false,
                  mentionParticipantIds: [],
                }),
                {
                  status: 201,
                  headers: { "content-type": "application/json" },
                },
              ),
            );
            await Promise.resolve();
          });
          await flushDom();
          await flushDom();

          expect(audit.snapshots).toEqual([]);
          expect(client.getMutationCache().getAll()).toHaveLength(0);

          onlineManager.setOnline(false);
          try {
            dom.setFetch(async (input, init) => {
              const url = typeof input === "string" ? input : input.toString();
              const method = (init?.method ?? "GET").toUpperCase();
              if (url.includes("/messages") && method === "POST") {
                const parsed: unknown =
                  typeof init?.body === "string" ? JSON.parse(init.body) : null;
                if (
                  typeof parsed === "object" &&
                  parsed !== null &&
                  "idempotencyKey" in parsed &&
                  typeof parsed.idempotencyKey === "string"
                ) {
                  capturedKeys.push(parsed.idempotencyKey);
                }
                throw new TypeError("offline");
              }
              return new Response(JSON.stringify(activeShellView), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            });
            await setInputValue(textarea, "Offline shell send");
            await submitNode(composerForm);
            await flushDom();
            await flushDom();
            expect(capturedKeys).toHaveLength(2);
            const offlineKey = capturedKeys[1] ?? "";
            expect(offlineKey.length).toBeGreaterThan(10);
            expect(offlineKey).not.toBe(sentKey);
            expect(audit.snapshots).toEqual([]);
            expect(mounted.container.textContent).toContain("Not confirmed.");
            expect(textarea?.disabled).not.toBe(true);
            expect(client.getMutationCache().getAll()).toHaveLength(0);
          } finally {
            onlineManager.setOnline(true);
          }

          await mounted.unmount();
        } finally {
          audit.unsubscribe();
        }
      }
    });
  });

  test("[control:mc-mounted-thread] regression (issue #44): ThreadDrawer keeps reply idempotency keys out of MutationCache, and a reply that still runs in one Thread does not touch the other Thread", async () => {
    await withMountedDom(async (dom) => {
      const rootIdA = "77777777-7777-4777-8777-777777777710";
      const rootIdB = "77777777-7777-4777-8777-777777777711";
      const makeThreadPayload = (rootId: string) => ({
        root: {
          id: rootId,
          conversationId: CONV_ID,
          sequence: "1",
          senderParticipantId: PART_ID,
          senderDisplayName: "Alice",
          senderHandle: "alice",
          senderKind: "human",
          senderPrimaryProvider: null,
          postedAt: "2026-12-20T00:00:00.000Z",
          threadRootMessageId: null,
          broadcastToChannel: false,
          replyCount: 0,
          latestReplyAt: null,
          latestReply: null,
          revisionCount: 0,
          editedAt: null,
          deletedAt: null,
          status: "live" as const,
          kind: "message" as const,
          requestId: null,
          handoffId: null,
          knowledgeRequestId: null,
          correlationId: null,
          causationId: null,
          blocks: [{ type: "text" as const, text: `Root ${rootId}` }],
          mentions: [],
        },
        replies: [],
        hasMore: false,
        nextAfterSequence: null,
      });

      for (const client of [createAppQueryClient(), new QueryClient()]) {
        const audit = attachMutationCacheAudit(client);
        try {
          const capturedKeys: string[] = [];
          let resolveReply1: ((res: Response) => void) | null = null;
          let resolveReply2: ((res: Response) => void) | null = null;
          let setRootRef: ((rootId: string) => void) | null = null;
          let setTickRef: ((tick: number) => void) | null = null;

          dom.setFetch(async (input, init) => {
            const url = typeof input === "string" ? input : input.toString();
            const method = (init?.method ?? "GET").toUpperCase();
            if (url.includes("/messages/thread")) {
              const parsedUrl = new URL(url, "https://app.nech.dev");
              const requestedRoot =
                parsedUrl.searchParams.get("threadRootMessageId") ?? rootIdA;
              return new Response(
                JSON.stringify(makeThreadPayload(requestedRoot)),
                {
                  status: 200,
                  headers: { "content-type": "application/json" },
                },
              );
            }
            if (url.includes("/messages") && method === "POST") {
              const parsed: unknown =
                typeof init?.body === "string" ? JSON.parse(init.body) : null;
              if (
                typeof parsed === "object" &&
                parsed !== null &&
                "idempotencyKey" in parsed &&
                typeof parsed.idempotencyKey === "string"
              ) {
                capturedKeys.push(parsed.idempotencyKey);
              }
              const callIndex = capturedKeys.length;
              return new Promise<Response>((resolve, reject) => {
                init?.signal?.addEventListener("abort", () => {
                  reject(new DOMException("Aborted", "AbortError"));
                });
                if (callIndex === 1) {
                  resolveReply1 = resolve;
                } else {
                  resolveReply2 = resolve;
                }
              });
            }
            return new Response(JSON.stringify({}), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          });

          function Harness() {
            const [rootId, setRootId] = React.useState(rootIdA);
            const [tick, setTick] = React.useState(0);
            setRootRef = setRootId;
            setTickRef = setTick;
            return React.createElement(ThreadDrawer, {
              chatScope: CHAT_SCOPE,
              reading: STILL_READING,
              workspaceSlug: "team",
              view: SAMPLE_SHELL_VIEW,
              conversationId: CONV_ID,
              threadRootMessageId: rootId,
              refreshTick: tick,
              isChannel: true,
              isArchived: false,
              isMobile: false,
              members: [],
              onClose: () => undefined,
              onOpenRevisions: () => undefined,
              onMutated: async () => {
                setTick((prev) => prev + 1);
              },
            });
          }

          const mounted = await dom.mount(
            wrapProviders(React.createElement(Harness), {
              queryClient: client,
              chrome: SAMPLE_CHROME,
            }),
          );
          await flushDom();

          const replyInput = findById(mounted.container, "thread-reply-input");
          const replyForm = findFirstByTag(mounted.container, "FORM");
          expect(replyInput).toBeDefined();
          expect(replyForm).toBeDefined();

          await setInputValue(replyInput, "First thread reply");
          await submitNode(replyForm);
          await flushDom();

          expect(capturedKeys).toHaveLength(1);
          expect(resolveReply1).not.toBeNull();
          const key1 = capturedKeys[0] ?? "";
          expect(key1.length).toBeGreaterThan(10);
          expect(audit.snapshots.join("\n")).not.toContain(key1);

          await React.act(async () => {
            setRootRef?.(rootIdB);
            await Promise.resolve();
          });
          await flushDom();

          const replyInputB = findById(mounted.container, "thread-reply-input");
          const replyFormB = findFirstByTag(mounted.container, "FORM");
          await setInputValue(replyInputB, "Second thread reply");
          await submitNode(replyFormB);
          await flushDom();

          expect(capturedKeys).toHaveLength(2);
          expect(resolveReply2).not.toBeNull();
          const key2 = capturedKeys[1] ?? "";
          expect(key2.length).toBeGreaterThan(10);
          expect(audit.snapshots.join("\n")).not.toContain(key1);
          expect(audit.snapshots.join("\n")).not.toContain(key2);
          expect(mounted.container.textContent).toContain("Sending...");

          await React.act(async () => {
            resolveReply2?.(
              new Response(
                JSON.stringify({
                  id: "77777777-7777-4777-8777-777777777712",
                  conversationId: CONV_ID,
                  sequence: "2",
                  postedAt: "2026-12-20T00:00:01.000Z",
                  inboxCount: 1,
                  replayed: false,
                  threadRootMessageId: rootIdB,
                  broadcastToChannel: false,
                  mentionParticipantIds: [],
                }),
                {
                  status: 201,
                  headers: { "content-type": "application/json" },
                },
              ),
            );
            await Promise.resolve();
          });
          await flushDom();
          await flushDom();

          expect(audit.snapshots.join("\n")).not.toContain(key1);
          expect(audit.snapshots.join("\n")).not.toContain(key2);
          expect(client.getMutationCache().getAll()).toHaveLength(0);
          expect(setTickRef).not.toBeNull();
          await mounted.unmount();
        } finally {
          audit.unsubscribe();
        }
      }
    });
  });

  test("regression (issue #44 S1): ThreadDrawer sends in Thread B before the refresh of Thread A settles, and neither Thread shows a reply of the other", async () => {
    await withMountedDom(async (dom) => {
      const rootIdA = "77777777-7777-4777-8777-777777777720";
      const rootIdB = "77777777-7777-4777-8777-777777777721";
      const makeThreadPayload = (rootId: string) => ({
        root: {
          id: rootId,
          conversationId: CONV_ID,
          sequence: "1",
          senderParticipantId: PART_ID,
          senderDisplayName: "Alice",
          senderHandle: "alice",
          senderKind: "human",
          senderPrimaryProvider: null,
          postedAt: "2026-12-20T00:00:00.000Z",
          threadRootMessageId: null,
          broadcastToChannel: false,
          replyCount: 0,
          latestReplyAt: null,
          latestReply: null,
          revisionCount: 0,
          editedAt: null,
          deletedAt: null,
          status: "live" as const,
          kind: "message" as const,
          requestId: null,
          handoffId: null,
          knowledgeRequestId: null,
          correlationId: null,
          causationId: null,
          blocks: [{ type: "text" as const, text: `Root ${rootId}` }],
          mentions: [],
        },
        replies: [],
        hasMore: false,
        nextAfterSequence: null,
      });

      for (const client of [createAppQueryClient(), new QueryClient()]) {
        const postedTexts: string[] = [];
        let releaseOnMutatedA: (() => void) | null = null;
        let setRootRef: ((rootId: string) => void) | null = null;
        let mutatedCalls = 0;

        dom.setFetch(async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          const method = (init?.method ?? "GET").toUpperCase();
          if (url.includes("/messages/thread")) {
            const parsedUrl = new URL(url, "https://app.nech.dev");
            const requestedRoot =
              parsedUrl.searchParams.get("threadRootMessageId") ?? rootIdA;
            return new Response(
              JSON.stringify(makeThreadPayload(requestedRoot)),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.includes("/messages") && method === "POST") {
            const parsed: unknown =
              typeof init?.body === "string" ? JSON.parse(init.body) : null;
            const textBlock =
              typeof parsed === "object" &&
              parsed !== null &&
              "blocks" in parsed &&
              Array.isArray(parsed.blocks) &&
              typeof parsed.blocks[0] === "object" &&
              parsed.blocks[0] !== null &&
              "text" in parsed.blocks[0] &&
              typeof parsed.blocks[0].text === "string"
                ? parsed.blocks[0].text
                : "";
            postedTexts.push(textBlock);
            if (postedTexts.length === 3) {
              return new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => {
                  reject(new DOMException("Aborted", "AbortError"));
                });
              });
            }
            return new Response(
              JSON.stringify({
                id: `77777777-7777-4777-8777-77777777772${postedTexts.length}`,
                conversationId: CONV_ID,
                sequence: String(postedTexts.length + 1),
                postedAt: "2026-12-20T00:00:01.000Z",
                inboxCount: 1,
                replayed: false,
                threadRootMessageId:
                  postedTexts.length === 1 ? rootIdA : rootIdB,
                broadcastToChannel: false,
                mentionParticipantIds: [],
              }),
              { status: 201, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(JSON.stringify({}), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        });

        function S1Harness() {
          const [rootId, setRootId] = React.useState(rootIdA);
          const [tick, setTick] = React.useState(0);
          setRootRef = setRootId;
          return React.createElement(ThreadDrawer, {
            chatScope: CHAT_SCOPE,
            reading: STILL_READING,
            workspaceSlug: "team",
            view: SAMPLE_SHELL_VIEW,
            conversationId: CONV_ID,
            threadRootMessageId: rootId,
            refreshTick: tick,
            isChannel: true,
            isArchived: false,
            isMobile: false,
            members: [],
            onClose: () => undefined,
            onOpenRevisions: () => undefined,
            onMutated: async () => {
              mutatedCalls += 1;
              if (mutatedCalls === 1) {
                await new Promise<void>((resolve) => {
                  releaseOnMutatedA = resolve;
                });
              }
              setTick((prev) => prev + 1);
            },
          });
        }

        const mounted = await dom.mount(
          wrapProviders(React.createElement(S1Harness), {
            queryClient: client,
            chrome: SAMPLE_CHROME,
          }),
        );
        await flushDom();

        await setInputValue(
          findById(mounted.container, "thread-reply-input"),
          "Reply while refresh held",
        );
        await submitNode(findFirstByTag(mounted.container, "FORM"));
        await flushDom();
        expect(postedTexts).toEqual(["Reply while refresh held"]);
        expect(releaseOnMutatedA).not.toBeNull();
        expect(mounted.container.textContent).toContain(
          "Reply while refresh held",
        );

        await React.act(async () => {
          setRootRef?.(rootIdB);
          await Promise.resolve();
        });
        await flushDom();

        expect(mounted.container.textContent).not.toContain(
          "Reply while refresh held",
        );

        await setInputValue(
          findById(mounted.container, "thread-reply-input"),
          "Reply on B before A settles",
        );
        await submitNode(findFirstByTag(mounted.container, "FORM"));
        await flushDom();
        await flushDom();

        expect(postedTexts).toEqual([
          "Reply while refresh held",
          "Reply on B before A settles",
        ]);

        await React.act(async () => {
          releaseOnMutatedA?.();
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();
        expect(client.getMutationCache().getAll()).toHaveLength(0);

        await setInputValue(
          findById(mounted.container, "thread-reply-input"),
          "Immediate abort reply",
        );
        await submitNode(findFirstByTag(mounted.container, "FORM"));
        await flushDom();
        expect(postedTexts).toHaveLength(3);

        await React.act(async () => {
          setRootRef?.(rootIdA);
          await Promise.resolve();
        });
        await flushDom();
        await flushDom();

        expect(mounted.container.textContent).not.toContain("Sending...");
        expect(client.getMutationCache().getAll()).toHaveLength(0);
        await mounted.unmount();
      }
    });
  });

  test("[control:mc-mounted-memory] regression (issue #44): MemoryEditor keeps idempotency keys out of MutationCache across ambiguous retries and resets on settlement", async () => {
    await withMountedDom(async (dom) => {
      const memoryId = "88888888-8888-4888-8888-888888888801";
      const detail: GetMemoryResponseDto = {
        latestSources: [],
        openConflict: null,
        record: {
          id: memoryId,
          workspaceId: WS_ID,
          scope: "workspace",
          conversationId: null,
          ownerParticipantId: null,
          kind: "fact",
          status: "active",
          origin: "direct",
          title: "Release checklist",
          summary: "Check cache isolation",
          body: "Verify MutationCache holds no keys",
          tags: ["security"],
          knowledgeDomains: ["web"],
          currentVersion: 1,
          confirmedAt: "2026-12-20T00:00:00.000Z",
          confirmedByParticipantId: PART_ID,
          replacesMemoryId: null,
          supersededByMemoryId: null,
          terminalAt: null,
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      };

      const writeResponse: MemoryWriteResponseDto = {
        record: {
          id: memoryId,
          workspaceId: WS_ID,
          scope: "workspace",
          conversationId: null,
          ownerParticipantId: null,
          kind: "fact",
          status: "active",
          origin: "direct",
          title: "Release checklist",
          summary: "Check cache isolation",
          body: "Verify MutationCache holds no keys",
          tags: ["security"],
          knowledgeDomains: ["web"],
          version: 2,
          authorParticipantId: PART_ID,
          confirmedAt: "2026-12-20T00:00:00.000Z",
          confirmedByParticipantId: PART_ID,
          replacesMemoryId: null,
          supersededByMemoryId: null,
          recordCreatedAt: "2026-12-20T00:00:00.000Z",
          versionCreatedAt: "2026-12-20T00:00:01.000Z",
        },
        replaced: null,
        replayed: false,
      };

      for (const client of [createAppQueryClient(), new QueryClient()]) {
        const audit = attachMutationCacheAudit(client);
        try {
          const capturedKeys: string[] = [];
          let resolveAttempt1: ((res: Response) => void) | null = null;
          let resolveAttempt2: ((res: Response) => void) | null = null;
          let savedCount = 0;

          dom.setFetch(async (input, init) => {
            const url = typeof input === "string" ? input : input.toString();
            if (url.includes(`/memories/${memoryId}`)) {
              const parsed: unknown =
                typeof init?.body === "string" ? JSON.parse(init.body) : null;
              if (
                typeof parsed === "object" &&
                parsed !== null &&
                "idempotencyKey" in parsed &&
                typeof parsed.idempotencyKey === "string"
              ) {
                capturedKeys.push(parsed.idempotencyKey);
              }
              const attempt = capturedKeys.length;
              return new Promise<Response>((resolve) => {
                if (attempt === 1) {
                  resolveAttempt1 = resolve;
                } else {
                  resolveAttempt2 = resolve;
                }
              });
            }
            return new Response(JSON.stringify({}), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          });

          const mounted = await dom.mount(
            wrapProviders(
              React.createElement(MemoryEditor, {
                detail,
                target: null,
                action: "update",
                onClose: () => undefined,
                onSaved: () => {
                  savedCount += 1;
                },
                reload: async () => undefined,
                unavailable: false,
              }),
              { queryClient: client, chrome: SAMPLE_CHROME },
            ),
          );

          const saveBtn = findButtonByText(mounted.container, "Save update");
          expect(saveBtn).toBeDefined();
          await clickNode(saveBtn);
          await flushDom();

          expect(capturedKeys).toHaveLength(1);
          expect(resolveAttempt1).not.toBeNull();
          const key1 = capturedKeys[0] ?? "";
          expect(key1.length).toBeGreaterThan(10);
          expect(audit.statuses).toContain("pending");
          expect(audit.snapshots.join("\n")).not.toContain(key1);

          await React.act(async () => {
            resolveAttempt1?.(
              new Response(
                JSON.stringify({
                  error: { code: "INTERNAL_ERROR", message: "Temporary 500" },
                }),
                {
                  status: 500,
                  headers: { "content-type": "application/json" },
                },
              ),
            );
            await Promise.resolve();
          });
          await flushDom();
          await flushDom();

          expect(savedCount).toBe(0);
          audit.expectCleanAndTransitioned([key1]);
          expect(client.getMutationCache().getAll()).toHaveLength(0);

          await clickNode(findButtonByText(mounted.container, "Save update"));
          await flushDom();

          expect(capturedKeys).toHaveLength(2);
          expect(capturedKeys[1]).toBe(key1);
          expect(audit.snapshots.join("\n")).not.toContain(key1);

          await React.act(async () => {
            resolveAttempt2?.(
              new Response(JSON.stringify(writeResponse), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            );
            await Promise.resolve();
          });
          await flushDom();
          await flushDom();

          expect(savedCount).toBe(1);
          audit.expectCleanAndTransitioned([key1]);
          expect(client.getMutationCache().getAll()).toHaveLength(0);
          await mounted.unmount();
        } finally {
          audit.unsubscribe();
        }
      }
    });
  });

  test("regression (issue #44 S3): MemoryEditor ignores late save completion after Cancel and reopen without invoking onSaved", async () => {
    await withMountedDom(async (dom) => {
      const client = createAppQueryClient();
      const memoryId = "88888888-8888-4888-8888-888888888802";
      const detail: GetMemoryResponseDto = {
        latestSources: [],
        openConflict: null,
        record: {
          id: memoryId,
          workspaceId: WS_ID,
          scope: "workspace",
          conversationId: null,
          ownerParticipantId: null,
          kind: "fact",
          status: "active",
          origin: "direct",
          title: "Stale save guard",
          summary: "Check cancel reopen",
          body: "Ignore late save after cancel",
          tags: ["security"],
          knowledgeDomains: ["web"],
          currentVersion: 1,
          confirmedAt: "2026-12-20T00:00:00.000Z",
          confirmedByParticipantId: PART_ID,
          replacesMemoryId: null,
          supersededByMemoryId: null,
          terminalAt: null,
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      };
      const writeResponse: MemoryWriteResponseDto = {
        record: {
          id: memoryId,
          workspaceId: WS_ID,
          scope: "workspace",
          conversationId: null,
          ownerParticipantId: null,
          kind: "fact",
          status: "active",
          origin: "direct",
          title: "Stale save guard",
          summary: "Check cancel reopen",
          body: "Ignore late save after cancel",
          tags: ["security"],
          knowledgeDomains: ["web"],
          version: 2,
          authorParticipantId: PART_ID,
          confirmedAt: "2026-12-20T00:00:00.000Z",
          confirmedByParticipantId: PART_ID,
          replacesMemoryId: null,
          supersededByMemoryId: null,
          recordCreatedAt: "2026-12-20T00:00:00.000Z",
          versionCreatedAt: "2026-12-20T00:00:01.000Z",
        },
        replaced: null,
        replayed: false,
      };

      let resolveFirstSave: ((res: Response) => void) | null = null;
      let savedCount = 0;
      let setEditorOpenRef: ((open: boolean) => void) | null = null;

      dom.setFetch(async () => {
        return new Promise<Response>((resolve) => {
          resolveFirstSave = resolve;
        });
      });

      function S3Harness() {
        const [editorOpen, setEditorOpen] = React.useState(true);
        setEditorOpenRef = setEditorOpen;
        if (!editorOpen) {
          return React.createElement("div", null, "Editor closed");
        }
        return React.createElement(MemoryEditor, {
          detail,
          target: null,
          action: "update",
          onClose: () => setEditorOpen(false),
          onSaved: () => {
            savedCount += 1;
            setEditorOpen(false);
          },
          reload: async () => undefined,
          unavailable: false,
        });
      }

      const mounted = await dom.mount(
        wrapProviders(React.createElement(S3Harness), {
          queryClient: client,
          chrome: SAMPLE_CHROME,
        }),
      );

      await clickNode(findButtonByText(mounted.container, "Save update"));
      await flushDom();
      expect(resolveFirstSave).not.toBeNull();

      await clickNode(findButtonByText(mounted.container, "Cancel"));
      await flushDom();
      expect(mounted.container.textContent).toContain("Editor closed");

      await React.act(async () => {
        setEditorOpenRef?.(true);
        await Promise.resolve();
      });
      await flushDom();
      expect(findButtonByText(mounted.container, "Save update")).toBeDefined();

      await React.act(async () => {
        resolveFirstSave?.(
          new Response(JSON.stringify(writeResponse), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
        await Promise.resolve();
      });
      await flushDom();
      await flushDom();

      expect(savedCount).toBe(0);
      expect(findButtonByText(mounted.container, "Save update")).toBeDefined();
      expect(client.getMutationCache().getAll()).toHaveLength(0);
      await mounted.unmount();
    });
  });

  test("[control:mcp-consent-branding] [control:cimd-consent-ui] OAuthConsentClient shows Nech and Comonad Limited branding, gates third-party logos behind clicks with no-referrer and error fallback, flags mismatched hosts, and drops hostile client URIs", async () => {
    await withMountedDom(async (dom) => {
      const baseSummary = {
        clientId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        clientName: "Partner MCP",
        redirectUri: "https://app.partner.com/oauth/callback",
        resource: "https://api.nech.ai/mcp",
        codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        scopes: ["messages:read", "messages:send"] as const,
        logoUri: "https://cdn.partner.com/logo.png",
        clientUri: "https://app.partner.com",
        policyUri: "https://legal.partner.com/docs#privacy",
        tosUri: "https://app.partner.com/terms",
      };
      const rawParams = {
        client_id: baseSummary.clientId,
        redirect_uri: baseSummary.redirectUri,
        response_type: "code",
        code_challenge: baseSummary.codeChallenge,
        code_challenge_method: "S256",
        scope: "messages:read messages:send",
        resource: baseSummary.resource,
      };
      const workspaces = [
        {
          workspaceId: WS_ID,
          workspaceSlug: "acme",
          workspaceName: "Acme",
          role: "owner" as const,
          mcpConnections: [],
          earlier: { kind: "none" as const },
          sameApp: [],
          takenNames: [],
        },
      ];

      const readReferrerPolicy = (node: FakeDomNode | undefined): unknown =>
        node === undefined
          ? null
          : (node.getAttribute("referrerpolicy") ??
            node.getAttribute("referrerPolicy") ??
            Reflect.get(node, "referrerPolicy") ??
            null);

      const assertNechBranding = (root: FakeDomNode) => {
        const nechLogo = walkNodes(root).find(
          (node) =>
            node.tagName === "IMG" &&
            node.getAttribute("src") === "/icon-128.png",
        );
        expect(nechLogo).toBeDefined();
        expect(nechLogo?.getAttribute("alt")).toBe("Nech logo");
        expect(root.textContent).toContain("Nech");
        expect(root.textContent).toContain("Comonad Limited");
        const nechLink = walkNodes(root).find(
          (node) =>
            node.tagName === "A" &&
            node.getAttribute("href") === "https://nech.ai",
        );
        expect(nechLink?.getAttribute("rel")).toBe("noopener noreferrer");
        expect(readReferrerPolicy(nechLink)).toBe("no-referrer");
      };

      const ssrHtml = renderToStaticMarkup(
        React.createElement(OAuthConsentClient, {
          state: { kind: "signed_out", summary: baseSummary, rawParams },
        }),
      );
      expect(ssrHtml).toContain('src="/icon-128.png"');
      expect(ssrHtml).toContain("Comonad Limited");
      expect(ssrHtml.toLowerCase()).toContain('referrerpolicy="no-referrer"');
      expect(ssrHtml).not.toContain('src="https://cdn.partner.com/logo.png"');

      const invalidMounted = await dom.mount(
        wrapProviders(
          React.createElement(OAuthConsentClient, {
            state: {
              kind: "invalid",
              nextStep: "sign_in_again",
              title: "Invalid authorization request",
              message: "Unknown client",
            },
          }),
        ),
      );
      assertNechBranding(invalidMounted.container);
      await invalidMounted.unmount();

      for (const state of [
        { kind: "signed_out" as const, summary: baseSummary, rawParams },
        {
          kind: "ready" as const,
          source: "inline" as const,
          summary: baseSummary,
          rawParams,
          workspaces,
        },
        {
          kind: "ready" as const,
          source: "cookie" as const,
          requestFingerprint: "fp-resume-check",
          summary: baseSummary,
          workspaces,
        },
      ]) {
        const mounted = await dom.mount(
          wrapProviders(React.createElement(OAuthConsentClient, { state })),
        );
        assertNechBranding(mounted.container);
        expect(mounted.container.textContent).toContain(
          "Client-declared details",
        );
        expect(mounted.container.textContent).toContain("not verified by Nech");
        expect(mounted.container.textContent).toContain(
          "Logo host (cdn.partner.com) differs from redirect URI host (app.partner.com).",
        );
        expect(mounted.container.textContent).toContain(
          "Host differs from redirect URI (app.partner.com).",
        );

        const initialClientLogo = walkNodes(mounted.container).find(
          (node) =>
            node.tagName === "IMG" &&
            node.getAttribute("src") === "https://cdn.partner.com/logo.png",
        );
        expect(initialClientLogo).toBeUndefined();

        const links = walkNodes(mounted.container).filter(
          (node) =>
            node.tagName === "A" &&
            node.getAttribute("href") !== "https://nech.ai",
        );
        expect(links.map((node) => node.getAttribute("href"))).toEqual([
          "https://app.partner.com",
          "https://legal.partner.com/docs#privacy",
          "https://app.partner.com/terms",
        ]);
        for (const link of links) {
          expect(link.getAttribute("rel")).toBe("noopener noreferrer");
          expect(readReferrerPolicy(link)).toBe("no-referrer");
          expect(link.getAttribute("target")).toBe("_blank");
        }

        const previewBtn = findButtonByText(
          mounted.container,
          "Preview client logo (cdn.partner.com)",
        );
        expect(previewBtn).toBeDefined();
        await clickNode(previewBtn);
        await flushDom();

        const loadedLogo = walkNodes(mounted.container).find(
          (node) =>
            node.tagName === "IMG" &&
            node.getAttribute("src") === "https://cdn.partner.com/logo.png",
        );
        expect(loadedLogo).toBeDefined();
        expect(readReferrerPolicy(loadedLogo)).toBe("no-referrer");
        expect(loadedLogo?.getAttribute("alt")).toBe("Partner MCP logo");

        await React.act(async () => {
          loadedLogo?.dispatchEvent(new FakeDomEvent("error"));
          await Promise.resolve();
        });
        await flushDom();

        const afterErrorLogo = walkNodes(mounted.container).find(
          (node) =>
            node.tagName === "IMG" &&
            node.getAttribute("src") === "https://cdn.partner.com/logo.png",
        );
        expect(afterErrorLogo).toBeUndefined();
        expect(mounted.container.textContent).toContain(
          "Client logo could not be loaded from cdn.partner.com.",
        );
        await mounted.unmount();
      }

      const hostileMounted = await dom.mount(
        wrapProviders(
          React.createElement(OAuthConsentClient, {
            state: {
              kind: "ready",
              source: "inline",
              rawParams,
              workspaces,
              summary: {
                ...baseSummary,
                logoUri: "javascript:alert(1)",
                clientUri: "http://evil.com/phish",
                policyUri: "https://127.0.0.1/ssrf",
                tosUri: "https://service.local/tos",
              },
            },
          }),
        ),
      );
      assertNechBranding(hostileMounted.container);
      expect(hostileMounted.container.textContent).not.toContain(
        "Client-declared details",
      );
      const allImgs = walkNodes(hostileMounted.container).filter(
        (node) => node.tagName === "IMG",
      );
      expect(allImgs.map((node) => node.getAttribute("src"))).toEqual([
        "/icon-128.png",
      ]);
      const allAnchors = walkNodes(hostileMounted.container).filter(
        (node) => node.tagName === "A",
      );
      expect(allAnchors.map((node) => node.getAttribute("href"))).toEqual([
        "https://nech.ai",
      ]);
      await hostileMounted.unmount();

      const longLogoHost = `${"a".repeat(63)}.cdn.partner.com`;
      const longRedirectHost = `${"b".repeat(63)}.app.partner.com`;
      const longPolicyHost = `${"c".repeat(63)}.legal.partner.com`;
      const longHostMounted = await dom.mount(
        wrapProviders(
          React.createElement(OAuthConsentClient, {
            state: {
              kind: "ready",
              source: "inline",
              rawParams,
              workspaces,
              summary: {
                ...baseSummary,
                redirectUri: `https://${longRedirectHost}/oauth/callback`,
                logoUri: `https://${longLogoHost}/logo.png`,
                clientUri: undefined,
                policyUri: `https://${longPolicyHost}/privacy`,
                tosUri: undefined,
              },
            },
          }),
        ),
      );
      const longPreviewBtn = findButtonByText(
        longHostMounted.container,
        `Preview client logo (${longLogoHost})`,
      );
      expect(longPreviewBtn).toBeDefined();
      if (longPreviewBtn === undefined) {
        throw new Error("expected long-host preview button");
      }
      const longBtnClasses = (longPreviewBtn.getAttribute("class") ?? "")
        .split(/\s+/)
        .filter(Boolean);
      expect(longBtnClasses).toContain("h-auto");
      expect(longBtnClasses).toContain("max-w-full");
      expect(longBtnClasses).toContain("whitespace-normal");
      expect(longBtnClasses).not.toContain("h-8");
      const longBtnHostSpan = walkNodes(longPreviewBtn).find(
        (node) => node.tagName === "SPAN" && node.textContent === longLogoHost,
      );
      expect(longBtnHostSpan?.getAttribute("class") ?? "").toContain(
        "break-all",
      );

      const warningParagraphs = walkNodes(longHostMounted.container).filter(
        (node) =>
          node.tagName === "P" &&
          (node.getAttribute("class") ?? "").includes("text-warning"),
      );
      expect(warningParagraphs).toHaveLength(2);
      for (const warning of warningParagraphs) {
        expect(warning.getAttribute("class") ?? "").toContain("break-words");
        const breakAllHosts = walkNodes(warning)
          .filter(
            (node) =>
              node.tagName === "SPAN" &&
              (node.getAttribute("class") ?? "").includes("break-all"),
          )
          .map((node) => node.textContent);
        expect(breakAllHosts).toContain(longRedirectHost);
      }

      await clickNode(longPreviewBtn);
      await flushDom();
      const longLogoImg = walkNodes(longHostMounted.container).find(
        (node) =>
          node.tagName === "IMG" &&
          node.getAttribute("src") === `https://${longLogoHost}/logo.png`,
      );
      expect(longLogoImg).toBeDefined();
      await React.act(async () => {
        longLogoImg?.dispatchEvent(new FakeDomEvent("error"));
        await Promise.resolve();
      });
      await flushDom();
      const longErrorParagraph = walkNodes(longHostMounted.container).find(
        (node) =>
          node.tagName === "P" &&
          node.textContent.includes(
            `Client logo could not be loaded from ${longLogoHost}.`,
          ),
      );
      expect(longErrorParagraph).toBeDefined();
      if (longErrorParagraph === undefined) {
        throw new Error("expected long-host error paragraph");
      }
      expect(longErrorParagraph.getAttribute("class") ?? "").toContain(
        "break-words",
      );
      const longErrorHostSpan = walkNodes(longErrorParagraph).find(
        (node) => node.tagName === "SPAN" && node.textContent === longLogoHost,
      );
      expect(longErrorHostSpan?.getAttribute("class") ?? "").toContain(
        "break-all",
      );
      await longHostMounted.unmount();

      dom.setFetch(async () =>
        Response.json(
          {
            valid: true,
            clientId: baseSummary.clientId,
            clientName: baseSummary.clientName,
            redirectUri: baseSummary.redirectUri,
            resource: baseSummary.resource,
            codeChallenge: baseSummary.codeChallenge,
            scopes: ["messages:read"],
            logoUri: "https://cdn.partner.com/logo.png",
            clientUri: "javascript:alert(1)",
            policyUri: "https://legal.partner.com/docs#privacy",
            tosUri: "http://insecure.partner.com/tos",
          },
          { status: 200 },
        ),
      );
      const parsedValid = await validateOAuthAuthorize(rawParams);
      expect(parsedValid.ok).toBe(true);
      if (parsedValid.ok && parsedValid.data.valid) {
        expect(parsedValid.data.logoUri).toBe(
          "https://cdn.partner.com/logo.png",
        );
        expect(parsedValid.data.clientUri).toBeUndefined();
        expect(parsedValid.data.policyUri).toBe(
          "https://legal.partner.com/docs#privacy",
        );
        expect(parsedValid.data.tosUri).toBeUndefined();
      }

      dom.setFetch(async () =>
        Response.json(
          {
            valid: true,
            clientId: baseSummary.clientId,
            clientName: baseSummary.clientName,
            redirectUri: baseSummary.redirectUri,
            resource: baseSummary.resource,
            codeChallenge: baseSummary.codeChallenge,
            scopes: ["messages:read"],
            logoUri: 123,
          },
          { status: 200 },
        ),
      );
      const parsedBadType = await validateOAuthAuthorize(rawParams);
      expect(parsedBadType.ok).toBe(false);

      const cimdBareSummary = {
        clientId: "https://agent.partner.com/oauth/client.json",
        clientIdKind: "cimd" as const,
        clientIdHost: "agent.partner.com",
        clientName: "Partner CIMD Agent",
        redirectUri: "https://callback.other-partner.com/oauth/cb",
        resource: "https://api.nech.ai/mcp",
        codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        scopes: ["messages:read" as const],
      };
      const cimdRawParams = {
        client_id: cimdBareSummary.clientId,
        redirect_uri: cimdBareSummary.redirectUri,
        response_type: "code",
        code_challenge: cimdBareSummary.codeChallenge,
        code_challenge_method: "S256",
        scope: "messages:read",
        resource: cimdBareSummary.resource,
      };
      for (const state of [
        {
          kind: "signed_out" as const,
          summary: cimdBareSummary,
          rawParams: cimdRawParams,
        },
        {
          kind: "ready" as const,
          source: "inline" as const,
          summary: cimdBareSummary,
          rawParams: cimdRawParams,
          workspaces,
        },
        {
          kind: "ready" as const,
          source: "cookie" as const,
          requestFingerprint: "fp-cimd-check",
          summary: cimdBareSummary,
          workspaces,
        },
      ]) {
        const cimdMounted = await dom.mount(
          wrapProviders(React.createElement(OAuthConsentClient, { state })),
        );
        expect(cimdMounted.container.textContent).toContain(
          "Client metadata host",
        );
        const hostEl = walkNodes(cimdMounted.container).find(
          (node) => node.getAttribute("data-testid") === "cimd-metadata-host",
        );
        expect(hostEl?.textContent).toBe("agent.partner.com");
        expect(hostEl?.getAttribute("class") ?? "").toContain("break-all");
        const mismatchEl = walkNodes(cimdMounted.container).find(
          (node) =>
            node.getAttribute("data-testid") === "cimd-redirect-host-mismatch",
        );
        expect(mismatchEl?.textContent).toContain(
          "Redirect URI host (callback.other-partner.com) differs from client metadata host (agent.partner.com).",
        );
        await cimdMounted.unmount();
      }

      for (const cleanRedirect of [
        "https://agent.partner.com/oauth/cb",
        "http://127.0.0.1:49152/callback",
        "cursor://anysphere.cursor-mcp/oauth/callback",
      ]) {
        const cleanMounted = await dom.mount(
          wrapProviders(
            React.createElement(OAuthConsentClient, {
              state: {
                kind: "ready",
                source: "inline",
                summary: { ...cimdBareSummary, redirectUri: cleanRedirect },
                rawParams: { ...cimdRawParams, redirect_uri: cleanRedirect },
                workspaces,
              },
            }),
          ),
        );
        const hostEl = walkNodes(cleanMounted.container).find(
          (node) => node.getAttribute("data-testid") === "cimd-metadata-host",
        );
        expect(hostEl?.textContent).toBe("agent.partner.com");
        const mismatchEl = walkNodes(cleanMounted.container).find(
          (node) =>
            node.getAttribute("data-testid") === "cimd-redirect-host-mismatch",
        );
        expect(mismatchEl).toBeUndefined();
        await cleanMounted.unmount();
      }

      const longCimdHost = `${"d".repeat(63)}.cimd.partner.com`;
      const longCimdMounted = await dom.mount(
        wrapProviders(
          React.createElement(OAuthConsentClient, {
            state: {
              kind: "ready",
              source: "inline",
              summary: {
                ...cimdBareSummary,
                clientId: `https://${longCimdHost}/oauth/client.json`,
                clientIdHost: longCimdHost,
                redirectUri: `https://${longRedirectHost}/cb`,
                logoUri: `https://${longLogoHost}/logo.png`,
              },
              rawParams: {
                ...cimdRawParams,
                client_id: `https://${longCimdHost}/oauth/client.json`,
                redirect_uri: `https://${longRedirectHost}/cb`,
              },
              workspaces,
            },
          }),
        ),
      );
      const longCimdHostEl = walkNodes(longCimdMounted.container).find(
        (node) => node.getAttribute("data-testid") === "cimd-metadata-host",
      );
      expect(longCimdHostEl?.textContent).toBe(longCimdHost);
      expect(longCimdHostEl?.getAttribute("class") ?? "").toContain(
        "break-all",
      );
      const longCimdMismatchEl = walkNodes(longCimdMounted.container).find(
        (node) =>
          node.getAttribute("data-testid") === "cimd-redirect-host-mismatch",
      );
      expect(longCimdMismatchEl?.getAttribute("class") ?? "").toContain(
        "break-words",
      );
      const initialCimdLogo = walkNodes(longCimdMounted.container).find(
        (node) =>
          node.tagName === "IMG" &&
          node.getAttribute("src") === `https://${longLogoHost}/logo.png`,
      );
      expect(initialCimdLogo).toBeUndefined();
      await longCimdMounted.unmount();

      dom.setFetch(async () =>
        Response.json(
          {
            valid: true,
            clientId: cimdBareSummary.clientId,
            clientIdKind: "cimd",
            clientIdHost: "agent.partner.com",
            clientName: cimdBareSummary.clientName,
            redirectUri: cimdBareSummary.redirectUri,
            resource: cimdBareSummary.resource,
            codeChallenge: cimdBareSummary.codeChallenge,
            scopes: ["messages:read"],
          },
          { status: 200 },
        ),
      );
      const parsedCimdValid = await validateOAuthAuthorize(cimdRawParams);
      expect(parsedCimdValid.ok).toBe(true);
      if (parsedCimdValid.ok && parsedCimdValid.data.valid) {
        expect(parsedCimdValid.data.clientIdKind).toBe("cimd");
        expect(parsedCimdValid.data.clientIdHost).toBe("agent.partner.com");
      }
    });
  });

  test("[control:b18-allow-page-choice] the Allow page sends the AI that it shows, and the person can add a new one", async () => {
    await withMountedDom(async (dom) => {
      const decisions: unknown[] = [];
      dom.setFetch(async (_input, init) => {
        if (typeof init?.body !== "string") {
          return Response.json({}, { status: 404 });
        }
        decisions.push(JSON.parse(init.body));
        return Response.json({
          redirectTo: "http://127.0.0.1:4321/cb?code=ok",
        });
      });
      const state = {
        ...ALLOW_PAGE_STATE,
        workspaces: [
          {
            ...ALLOW_PAGE_WORKSPACE,
            takenNames: ["Claude Code"],
            mcpConnections: [CLAUDE_CODE_CONNECTION],
            earlier: {
              kind: "same_client" as const,
              approval: CLAUDE_CODE_APPROVAL,
            },
          },
        ],
      };

      const reuse = await dom.mount(
        wrapProviders(React.createElement(OAuthConsentClient, { state })),
      );
      expect(radioState(reuse.container)).toEqual([
        ["Continue as Claude Code", "true"],
        ["Add as a new AI", "false"],
      ]);
      await clickNode(findButtonByText(reuse.container, "Allow"));
      await flushDom();
      await clickNode(findButtonByText(reuse.container, "Allow"));
      await flushDom();
      await reuse.unmount();
      expect(dom.assignedUrls).toEqual(["http://127.0.0.1:4321/cb?code=ok"]);

      const fresh = await dom.mount(
        wrapProviders(React.createElement(OAuthConsentClient, { state })),
      );
      await clickNode(findButtonByText(fresh.container, "Add as a new AI"));
      await clickNode(findButtonByText(fresh.container, "Allow"));
      await flushDom();
      await fresh.unmount();

      expect(decisions).toEqual([
        {
          decision: "approve",
          source: "cookie",
          requestFingerprint: "fp-allow-page",
          workspaceId: WS_ID,
          scopes: ["messages:read", "messages:send"],
          target: { mode: "existing", connectionId: CONN_ID },
        },
        {
          decision: "approve",
          source: "cookie",
          requestFingerprint: "fp-allow-page",
          workspaceId: WS_ID,
          scopes: ["messages:read", "messages:send"],
          target: {
            mode: "create",
            displayName: "Claude Code 2",
            participantKind: "agent",
            provider: "claude-code",
          },
        },
      ]);
    });
  });

  test("[control:b18-allow-page-limit] a full Workspace shows the agent limit and opens the list of existing AI, and another quota does not", async () => {
    await withMountedDom(async (dom) => {
      const refusals = [
        "workspace active agents quota exceeded (11 of 10)",
        "workspace is read-only until billing is restored",
      ];
      const shown: { readonly text: string; readonly opened: boolean }[] = [];
      for (const message of refusals) {
        dom.setFetch(async (_input, init) =>
          typeof init?.body === "string"
            ? Response.json(
                { error: { code: "QUOTA_EXCEEDED", message } },
                { status: 402 },
              )
            : Response.json({}, { status: 404 }),
        );
        const mounted = await dom.mount(
          wrapProviders(
            React.createElement(OAuthConsentClient, {
              state: {
                ...ALLOW_PAGE_STATE,
                workspaces: [
                  {
                    ...ALLOW_PAGE_WORKSPACE,
                    mcpConnections: [
                      { ...CLAUDE_CODE_CONNECTION, provider: "codex" },
                    ],
                  },
                ],
              },
            }),
          ),
        );
        expect(mounted.container.textContent).not.toContain("Use this AI");
        await clickNode(findButtonByText(mounted.container, "Allow"));
        await flushDom();
        shown.push({
          text:
            walkNodes(mounted.container).find(
              (node) => node.getAttribute("role") === "alert",
            )?.textContent ?? "",
          opened: mounted.container.textContent.includes("Use this AI"),
        });
        await mounted.unmount();
      }
      expect(shown).toEqual([
        {
          text:
            AI_SETUP_FAILURES.agent_limit.title +
            AI_SETUP_FAILURES.agent_limit.nextStep,
          opened: true,
        },
        {
          text: "Nech did not finishworkspace is read-only until billing is restored",
          opened: false,
        },
      ]);
      expect(dom.assignedUrls).toEqual([]);
    });
  });

  const mountAllowPage = (
    dom: Parameters<Parameters<typeof withMountedDom>[0]>[0],
    workspaces: readonly (typeof SAME_APP_WORKSPACE)[],
  ) =>
    dom.mount(
      wrapProviders(
        React.createElement(OAuthConsentClient, {
          state: { ...ALLOW_PAGE_STATE, workspaces },
        }),
      ),
    );

  test("[control:names-must-answer] Allow with no answer to the question sends nothing and says what is missing", async () => {
    await withMountedDom(async (dom) => {
      const sent: string[] = [];
      dom.setFetch(async (_input, init) => {
        if (typeof init?.body === "string") sent.push(init.body);
        return Response.json({}, { status: 404 });
      });
      const mounted = await mountAllowPage(dom, [SAME_APP_WORKSPACE]);
      await clickNode(findButtonByText(mounted.container, "Allow"));
      await flushDom();
      expect(mounted.container.textContent).toContain(
        "Say if this is the Claude Code that you already have.",
      );
      expect(sent).toEqual([]);
      await mounted.unmount();
    });
  });

  test("[control:names-yes] Yes gives the access to the AI that the person selected", async () => {
    await withMountedDom(async (dom) => {
      const sent: unknown[] = [];
      dom.setFetch(async (_input, init) => {
        if (typeof init?.body === "string") sent.push(JSON.parse(init.body));
        return Response.json({}, { status: 404 });
      });
      const mounted = await mountAllowPage(dom, [SAME_APP_WORKSPACE]);
      const yes = walkNodes(mounted.container).find(
        (node) =>
          node.getAttribute("role") === "radio" &&
          node.textContent.includes("Yes, it is Claude Code"),
      );
      if (yes === undefined) throw new Error("expected the answer Yes");
      await clickNode(yes);
      await clickNode(findButtonByText(mounted.container, "Allow"));
      await flushDom();
      expect(sent).toEqual([
        expect.objectContaining({
          target: {
            mode: "existing",
            connectionId: CLAUDE_CODE_CONNECTION.connectionId,
          },
        }),
      ]);
      await mounted.unmount();
    });
  });
});

const ALLOW_PAGE_WORKSPACE = {
  workspaceId: WS_ID,
  workspaceSlug: "acme",
  workspaceName: "Acme",
  role: "member" as const,
  mcpConnections: [],
  earlier: { kind: "none" as const },
  sameApp: [],
  takenNames: [],
};

const ALLOW_PAGE_STATE = {
  kind: "ready" as const,
  source: "cookie" as const,
  requestFingerprint: "fp-allow-page",
  summary: {
    clientId: "client-allow-page",
    clientIdKind: "dcr" as const,
    clientName: "Claude Code",
    redirectUri: "http://127.0.0.1:4321/cb",
    resource: "https://api.nech.dev/mcp",
    codeChallenge: "challenge-1234567890123456789012345678901234567890123",
    scopes: ["messages:read" as const, "messages:send" as const],
  },
};

const CLAUDE_CODE_CONNECTION: ConnectionSummaryDto = {
  ...SAMPLE_CONN,
  participantDisplayName: "Claude Code",
  transport: "mcp",
  provider: "claude-code",
  destinationUrl: null,
};

const SAME_APP_WORKSPACE = {
  ...ALLOW_PAGE_WORKSPACE,
  mcpConnections: [CLAUDE_CODE_CONNECTION],
  sameApp: [
    {
      connectionId: CLAUDE_CODE_CONNECTION.connectionId,
      participantId: CLAUDE_CODE_CONNECTION.participantId,
      name: CLAUDE_CODE_CONNECTION.participantDisplayName,
      provider: CLAUDE_CODE_CONNECTION.provider,
      note: "",
    },
  ],
};

const CLAUDE_CODE_APPROVAL: ClientApproval = {
  connectionId: CONN_ID,
  participantId: PART_ID,
  participantDisplayName: "Claude Code",
  provider: "claude-code",
  clientIdUri: null,
  clientName: "Claude Code",
  redirectUri: "http://127.0.0.1:51000/cb",
  scopes: ["messages:read", "messages:send"],
  approvedAt: "2026-12-23T10:00:00.000Z",
  signedInAt: "2026-12-23T10:00:05.000Z",
  codeExpiresAt: "2026-12-23T10:01:00.000Z",
};

function radioState(
  root: FakeDomNode,
): readonly (readonly [string, string | null])[] {
  return walkNodes(root)
    .filter((node) => node.getAttribute("role") === "radio")
    .map((node) => [node.textContent, node.getAttribute("aria-checked")]);
}

interface DomEventRecord {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  defaultPrevented: boolean;
  target: FakeDomNode | null;
  currentTarget: FakeDomNode | null;
  preventDefault(): void;
  stopPropagation(): void;
}

class FakeDomEvent implements DomEventRecord {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  defaultPrevented = false;
  target: FakeDomNode | null = null;
  currentTarget: FakeDomNode | null = null;
  constructor(
    type: string,
    init?: { readonly bubbles?: boolean; readonly cancelable?: boolean },
  ) {
    this.type = type;
    this.bubbles = Boolean(init?.bubbles);
    this.cancelable = Boolean(init?.cancelable);
  }
  preventDefault(): void {
    this.defaultPrevented = true;
  }
  stopPropagation(): void {}
  composedPath(): FakeDomNode[] {
    const path: FakeDomNode[] = [];
    let cursor = this.target;
    while (cursor !== null) {
      path.push(cursor);
      cursor = cursor.parentNode;
    }
    return path;
  }
}

class FakeDomNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly tagName: string;
  ownerDocument: FakeDomDocument | null;
  parentNode: FakeDomNode | null = null;
  readonly childNodes: FakeDomNode[] = [];
  readonly attrs = new Map<string, string>();
  readonly listeners = new Map<
    string,
    Set<{
      readonly fn: (event: DomEventRecord) => void;
      readonly capture: boolean;
    }>
  >();
  readonly style: Record<string, unknown> = {
    setProperty(name: string, value: string): void {
      this[name] = value;
    },
    removeProperty(name: string): string {
      const prev = typeof this[name] === "string" ? this[name] : "";
      delete this[name];
      return prev;
    },
    getPropertyValue(name: string): string {
      return typeof this[name] === "string" ? this[name] : "";
    },
  };
  nodeValue = "";
  private _value = "";
  checked = false;
  disabled = false;
  constructor(
    nodeType: number,
    nodeName: string,
    ownerDocument: FakeDomDocument | null,
  ) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.tagName = nodeName;
    this.ownerDocument = ownerDocument;
  }
  scrollIntoView(): void {}
  get value(): string {
    return this._value;
  }
  set value(next: string) {
    this._value = String(next);
  }
  get type(): string {
    return this.attrs.get("type") ?? (this.tagName === "INPUT" ? "text" : "");
  }
  set type(v: string) {
    this.attrs.set("type", String(v));
  }
  get id(): string {
    return this.attrs.get("id") ?? "";
  }
  set id(v: string) {
    this.attrs.set("id", v);
  }
  get name(): string {
    return this.attrs.get("name") ?? "";
  }
  set name(v: string) {
    this.attrs.set("name", v);
  }
  get firstChild(): FakeDomNode | null {
    return this.childNodes[0] ?? null;
  }
  get children(): FakeDomNode[] {
    return this.childNodes.filter((child) => child.nodeType === 1);
  }
  get lastChild(): FakeDomNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): FakeDomNode | null {
    if (this.parentNode === null) return null;
    const index = this.parentNode.childNodes.indexOf(this);
    return index >= 0 ? (this.parentNode.childNodes[index + 1] ?? null) : null;
  }
  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue;
    return this.childNodes.map((child) => child.textContent).join("");
  }
  set textContent(next: string) {
    if (this.nodeType === 3) {
      this.nodeValue = String(next);
      return;
    }
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
    if (next !== "" && this.ownerDocument !== null) {
      this.appendChild(this.ownerDocument.createTextNode(String(next)));
    }
  }
  appendChild(child: FakeDomNode): FakeDomNode {
    if (child.parentNode !== null) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child: FakeDomNode, ref: FakeDomNode | null): FakeDomNode {
    if (ref === null) return this.appendChild(child);
    if (child.parentNode !== null) child.parentNode.removeChild(child);
    const index = this.childNodes.indexOf(ref);
    child.parentNode = this;
    if (index < 0) this.childNodes.push(child);
    else this.childNodes.splice(index, 0, child);
    return child;
  }
  removeChild(child: FakeDomNode): FakeDomNode {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  setAttribute(key: string, value: string): void {
    this.attrs.set(key, String(value));
    if (key === "value") this.value = String(value);
  }
  getAttribute(key: string): string | null {
    return this.attrs.get(key) ?? null;
  }
  removeAttribute(key: string): void {
    this.attrs.delete(key);
  }
  hasAttribute(key: string): boolean {
    return this.attrs.has(key);
  }
  toggleAttribute(key: string, force?: boolean): boolean {
    const next = force === undefined ? !this.attrs.has(key) : force;
    if (next) this.attrs.set(key, "");
    else this.attrs.delete(key);
    return next;
  }
  addEventListener(
    type: string,
    fn: (event: DomEventRecord) => void,
    options?: boolean | { readonly capture?: boolean },
  ): void {
    const capture =
      typeof options === "boolean" ? options : Boolean(options?.capture);
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add({ fn, capture });
  }
  removeEventListener(
    type: string,
    fn: (event: DomEventRecord) => void,
    options?: boolean | { readonly capture?: boolean },
  ): void {
    const capture =
      typeof options === "boolean" ? options : Boolean(options?.capture);
    const set = this.listeners.get(type);
    if (set === undefined) return;
    for (const entry of set) {
      if (entry.fn === fn && entry.capture === capture) {
        set.delete(entry);
      }
    }
  }
  dispatchEvent(event: DomEventRecord): boolean {
    if (event.target === null) event.target = this;
    const chain: FakeDomNode[] = [this];
    for (
      let parent: FakeDomNode | null = this.parentNode;
      parent !== null;
      parent = parent.parentNode
    ) {
      chain.push(parent);
    }
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const node = chain[i];
      if (node === undefined) continue;
      event.currentTarget = node;
      const handlers = node.listeners.get(event.type);
      if (handlers !== undefined) {
        for (const entry of handlers) {
          if (entry.capture) entry.fn.call(node, event);
        }
      }
    }
    for (let i = 0; i < chain.length; i += 1) {
      const node = chain[i];
      if (node === undefined) continue;
      if (i > 0 && !event.bubbles) break;
      event.currentTarget = node;
      const handlers = node.listeners.get(event.type);
      if (handlers !== undefined) {
        for (const entry of handlers) {
          if (!entry.capture) entry.fn.call(node, event);
        }
      }
    }
    return !event.defaultPrevented;
  }
  contains(other: FakeDomNode | null): boolean {
    let current = other;
    while (current !== null) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }
  focus(): void {}
  blur(): void {}
  matches(_selector: string): boolean {
    return false;
  }
  closest(_selector: string): FakeDomNode | null {
    return null;
  }
  querySelector(_selector: string): FakeDomNode | null {
    return null;
  }
  querySelectorAll(_selector: string): FakeDomNode[] {
    return [];
  }
  getRootNode(): FakeDomNode {
    return this.ownerDocument ?? this;
  }
  compareDocumentPosition(_other: FakeDomNode): number {
    return 0;
  }
  getBoundingClientRect(): {
    readonly top: number;
    readonly left: number;
    readonly right: number;
    readonly bottom: number;
    readonly width: number;
    readonly height: number;
  } {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
}

class FakeDomIFrame extends FakeDomNode {}
class FakeDomButton extends FakeDomNode {}
class FakeDomInput extends FakeDomNode {}
class FakeDomSelect extends FakeDomNode {}
class FakeDomTextArea extends FakeDomNode {}
class FakeDomForm extends FakeDomNode {}
class FakeDomMeter extends FakeDomNode {}
class FakeDomOutput extends FakeDomNode {}
class FakeDomProgress extends FakeDomNode {}
class FakeDomLabel extends FakeDomNode {}
class FakeDomObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): readonly unknown[] {
    return [];
  }
}

class FakeDomDocument extends FakeDomNode {
  readonly oninput = null;
  readonly onchange = null;
  readonly documentElement: FakeDomNode;
  readonly body: FakeDomNode;
  defaultView: Record<string, unknown> | null = null;
  activeElement: FakeDomNode | null = null;
  visibilityState = "visible";
  constructor() {
    super(9, "#document", null);
    this.ownerDocument = this;
    this.documentElement = new FakeDomNode(1, "HTML", this);
    this.body = new FakeDomNode(1, "BODY", this);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
  }
  createElement(tag: string): FakeDomNode {
    return new FakeDomNode(1, tag.toUpperCase(), this);
  }
  createElementNS(_ns: string, tag: string): FakeDomNode {
    return new FakeDomNode(1, tag.toUpperCase(), this);
  }
  createTextNode(text: string): FakeDomNode {
    const node = new FakeDomNode(3, "#text", this);
    node.nodeValue = String(text);
    return node;
  }
  createComment(text: string): FakeDomNode {
    const node = new FakeDomNode(8, "#comment", this);
    node.nodeValue = String(text);
    return node;
  }
  getElementById(id: string): FakeDomNode | null {
    return findById(this, id) ?? null;
  }
}

class FakeFormData {
  private readonly values = new Map<string, string>();
  constructor(form?: unknown) {
    if (form instanceof FakeDomNode) {
      for (const node of walkNodes(form)) {
        if (
          node.tagName === "INPUT" ||
          node.tagName === "TEXTAREA" ||
          node.tagName === "SELECT"
        ) {
          const fieldName = node.getAttribute("name");
          if (fieldName !== null && fieldName !== "") {
            this.values.set(fieldName, node.value);
          }
        }
      }
    }
  }
  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }
}

function walkNodes(root: FakeDomNode): FakeDomNode[] {
  const result: FakeDomNode[] = [root];
  for (const child of root.childNodes) {
    result.push(...walkNodes(child));
  }
  return result;
}

function findById(root: FakeDomNode, id: string): FakeDomNode | undefined {
  return walkNodes(root).find((node) => node.getAttribute("id") === id);
}

function findFirstByTag(
  root: FakeDomNode,
  tag: string,
): FakeDomNode | undefined {
  return walkNodes(root).find((node) => node.tagName === tag);
}

function findButtonByText(
  root: FakeDomNode,
  text: string,
): FakeDomNode | undefined {
  return walkNodes(root).find(
    (node) => node.tagName === "BUTTON" && node.textContent.includes(text),
  );
}

async function flushDom(): Promise<void> {
  await React.act(async () => {
    await new Promise((resolveDone) => setTimeout(resolveDone, 15));
  });
}

async function clickNode(node: FakeDomNode | undefined): Promise<void> {
  if (node === undefined) return;
  await React.act(async () => {
    node.dispatchEvent(
      new FakeDomEvent("click", { bubbles: true, cancelable: true }),
    );
  });
}

async function submitNode(node: FakeDomNode | undefined): Promise<void> {
  if (node === undefined) return;
  await React.act(async () => {
    node.dispatchEvent(
      new FakeDomEvent("submit", { bubbles: true, cancelable: true }),
    );
  });
}

async function setInputValue(
  node: FakeDomNode | undefined,
  value: string,
): Promise<void> {
  if (node === undefined) return;
  const protoSetter = Object.getOwnPropertyDescriptor(
    FakeDomNode.prototype,
    "value",
  )?.set;
  await React.act(async () => {
    if (protoSetter !== undefined) {
      protoSetter.call(node, value);
    } else {
      node.value = value;
    }
    node.dispatchEvent(
      new FakeDomEvent("input", { bubbles: true, cancelable: true }),
    );
    node.dispatchEvent(
      new FakeDomEvent("change", { bubbles: true, cancelable: true }),
    );
  });
}

function attachMutationCacheAudit(client: QueryClient): {
  readonly snapshots: readonly string[];
  readonly statuses: readonly string[];
  readonly eventTypes: readonly string[];
  readonly expectCleanAndTransitioned: (
    forbiddenValues: readonly string[],
    requiredStatuses?: readonly string[],
  ) => void;
  readonly unsubscribe: () => void;
} {
  const snapshots: string[] = [];
  const statuses: string[] = [];
  const eventTypes: string[] = [];
  const unsubscribe = client.getMutationCache().subscribe((event) => {
    eventTypes.push(event.type);
    if (event.mutation === undefined) return;
    const state = event.mutation.state;
    statuses.push(state.status);
    snapshots.push(
      JSON.stringify({
        type: event.type,
        status: state.status,
        variables: state.variables,
        data: state.data,
        error: state.error instanceof Error ? state.error.message : state.error,
      }),
    );
  });
  return {
    snapshots,
    statuses,
    eventTypes,
    expectCleanAndTransitioned: (
      forbiddenValues,
      requiredStatuses = ["pending", "success"],
    ) => {
      expect(eventTypes).toContain("added");
      expect(eventTypes).toContain("updated");
      expect(eventTypes).toContain("removed");
      for (const status of requiredStatuses) {
        expect(statuses).toContain(status);
        expect(
          snapshots.some(
            (snap) =>
              snap.includes('"type":"updated"') &&
              snap.includes(`"status":"${status}"`),
          ),
        ).toBe(true);
      }
      const joined = snapshots.join("\n");
      for (const forbidden of forbiddenValues) {
        expect(joined).not.toContain(forbidden);
      }
    },
    unsubscribe,
  };
}

function wrapProviders(
  node: React.ReactElement,
  options?: {
    readonly queryClient?: QueryClient;
    readonly searchParams?: string;
    readonly chrome?: WorkspaceChromeValue;
  },
): React.ReactElement {
  const client = options?.queryClient ?? createAppQueryClient();
  const wrapped =
    options?.chrome !== undefined
      ? React.createElement(
          WorkspaceChromeProvider,
          { value: options.chrome },
          node,
        )
      : node;
  const queryTree = React.createElement(
    QueryClientProvider,
    { client },
    React.createElement(
      ChatMemoryProvider,
      null,
      React.createElement(DecisionStoresProvider, null, wrapped),
    ),
  );
  const nuqsProps =
    options?.searchParams !== undefined
      ? { searchParams: options.searchParams, children: queryTree }
      : { children: queryTree };
  return React.createElement(
    AppRouterContext.Provider,
    { value: TEST_ROUTER },
    React.createElement(NuqsTestingAdapter, nuqsProps),
  );
}

async function withMountedDom(
  run: (dom: {
    readonly assignedUrls: readonly string[];
    readonly setFetch: (
      handler: (
        input: string | URL | Request,
        init?: RequestInit,
      ) => Promise<Response>,
    ) => void;
    readonly setPathname: (pathname: string) => void;
    readonly mount: (element: React.ReactElement) => Promise<{
      readonly container: FakeDomNode;
      readonly rerender: (next: React.ReactElement) => Promise<void>;
      readonly unmount: () => Promise<void>;
    }>;
  }) => Promise<void>,
): Promise<void> {
  const doc = new FakeDomDocument();
  const assignedUrls: string[] = [];
  const locationObj = {
    origin: "https://app.nech.dev",
    pathname: "/w/team",
    href: "https://app.nech.dev/w/team",
    search: "",
    hash: "",
    assign: (url: string) => {
      assignedUrls.push(url);
    },
  };
  const win: Record<string, unknown> = {
    document: doc,
    location: locationObj,
    navigator: { userAgent: "bun-test" },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    HTMLElement: FakeDomNode,
    HTMLIFrameElement: FakeDomIFrame,
    HTMLButtonElement: FakeDomButton,
    HTMLInputElement: FakeDomInput,
    HTMLSelectElement: FakeDomSelect,
    HTMLTextAreaElement: FakeDomTextArea,
    HTMLFormElement: FakeDomForm,
    HTMLMeterElement: FakeDomMeter,
    HTMLOutputElement: FakeDomOutput,
    HTMLProgressElement: FakeDomProgress,
    HTMLLabelElement: FakeDomLabel,
    SVGElement: FakeDomNode,
    Element: FakeDomNode,
    Node: FakeDomNode,
    Event: FakeDomEvent,
    MouseEvent: FakeDomEvent,
    CustomEvent: FakeDomEvent,
    MutationObserver: FakeDomObserver,
    ResizeObserver: FakeDomObserver,
    requestAnimationFrame: (cb: (ts: number) => void) => {
      cb(0);
      return 0;
    },
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ fontSize: "16px" }),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
  doc.defaultView = win;

  const keys = [
    "window",
    "document",
    "location",
    "navigator",
    "HTMLElement",
    "HTMLIFrameElement",
    "HTMLButtonElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "HTMLTextAreaElement",
    "HTMLFormElement",
    "HTMLMeterElement",
    "HTMLOutputElement",
    "HTMLProgressElement",
    "HTMLLabelElement",
    "SVGElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "CustomEvent",
    "MutationObserver",
    "ResizeObserver",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "getComputedStyle",
    "FormData",
    "IS_REACT_ACT_ENVIRONMENT",
  ] as const;
  const saved = new Map<
    string,
    { readonly existed: boolean; readonly val: unknown }
  >();
  for (const key of keys) {
    saved.set(key, {
      existed: key in globalThis,
      val: Reflect.get(globalThis, key),
    });
  }
  const originalFetch = globalThis.fetch;

  Reflect.set(globalThis, "window", win);
  Reflect.set(globalThis, "document", doc);
  Reflect.set(globalThis, "location", locationObj);
  Reflect.set(globalThis, "navigator", win.navigator);
  Reflect.set(globalThis, "HTMLElement", FakeDomNode);
  Reflect.set(globalThis, "HTMLIFrameElement", FakeDomIFrame);
  Reflect.set(globalThis, "HTMLButtonElement", FakeDomButton);
  Reflect.set(globalThis, "HTMLInputElement", FakeDomInput);
  Reflect.set(globalThis, "HTMLSelectElement", FakeDomSelect);
  Reflect.set(globalThis, "HTMLTextAreaElement", FakeDomTextArea);
  Reflect.set(globalThis, "HTMLFormElement", FakeDomForm);
  Reflect.set(globalThis, "HTMLMeterElement", FakeDomMeter);
  Reflect.set(globalThis, "HTMLOutputElement", FakeDomOutput);
  Reflect.set(globalThis, "HTMLProgressElement", FakeDomProgress);
  Reflect.set(globalThis, "HTMLLabelElement", FakeDomLabel);
  Reflect.set(globalThis, "SVGElement", FakeDomNode);
  Reflect.set(globalThis, "Element", FakeDomNode);
  Reflect.set(globalThis, "Node", FakeDomNode);
  Reflect.set(globalThis, "Event", FakeDomEvent);
  Reflect.set(globalThis, "MouseEvent", FakeDomEvent);
  Reflect.set(globalThis, "CustomEvent", FakeDomEvent);
  Reflect.set(globalThis, "MutationObserver", FakeDomObserver);
  Reflect.set(globalThis, "ResizeObserver", FakeDomObserver);
  Reflect.set(globalThis, "requestAnimationFrame", win.requestAnimationFrame);
  Reflect.set(globalThis, "cancelAnimationFrame", win.cancelAnimationFrame);
  Reflect.set(globalThis, "getComputedStyle", win.getComputedStyle);
  Reflect.set(globalThis, "FormData", FakeFormData);
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

  const { createRoot } = await import("react-dom/client");

  const activeUnmounts = new Set<() => Promise<void>>();
  try {
    await run({
      assignedUrls,
      setFetch: (handler) => {
        const mocked: typeof fetch = Object.assign(handler, {
          preconnect: originalFetch.preconnect,
        });
        globalThis.fetch = mocked;
      },
      setPathname: (pathname) => {
        locationObj.pathname = pathname;
      },
      mount: async (element) => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const containerNode = doc.body.lastChild;
        if (containerNode === null) {
          throw new Error("Container node missing");
        }
        const root = createRoot(host);
        let unmounted = false;
        const doUnmount = async () => {
          if (unmounted) return;
          unmounted = true;
          activeUnmounts.delete(doUnmount);
          await React.act(async () => {
            root.unmount();
          });
          if (containerNode.parentNode !== null) {
            containerNode.parentNode.removeChild(containerNode);
          }
        };
        activeUnmounts.add(doUnmount);
        await React.act(async () => {
          root.render(element);
        });
        return {
          container: containerNode,
          rerender: async (next) => {
            await React.act(async () => {
              root.render(next);
            });
          },
          unmount: doUnmount,
        };
      },
    });
  } finally {
    const toUnmount = Array.from(activeUnmounts);
    for (const doUnmount of toUnmount) {
      try {
        await doUnmount();
      } catch {
        void 0;
      }
    }
    await new Promise((resolveDone) => setTimeout(resolveDone, 10));
    globalThis.fetch = originalFetch;
    for (const key of keys) {
      const entry = saved.get(key);
      if (entry === undefined || !entry.existed) {
        Reflect.deleteProperty(globalThis, key);
      } else {
        Reflect.set(globalThis, key, entry.val);
      }
    }
  }
}
