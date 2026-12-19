import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
  GetApprovalResponseDto,
  ListDeliveriesResponseDto,
} from "@nech/contracts";
import type {
  GetBillingResponseDto,
  GetRetentionResponseDto,
  ListAuditEventsResponseDto,
  ListBillingPlansResponseDto,
  ListWorkspaceExportsResponseDto,
} from "@nech/contracts/schemas";
import {
  InfiniteQueryObserver,
  MutationObserver,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActivityClient } from "../src/components/activity-client";
import { fetchAuditEventsPage } from "../src/components/activity/activity-api";
import { AdaptersClient } from "../src/components/adapters-client";
import { ApprovalCard, ApprovalContent } from "../src/components/approval-card";
import { ApprovalsClient } from "../src/components/approvals-client";
import { fetchApprovalDetailRaw } from "../src/components/approvals/approvals-api";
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
  openBillingSession,
} from "../src/components/billing/billing-api";
import { ChannelAuditPanel } from "../src/components/channel-audit-panel";
import { ConnectRedeemClient } from "../src/components/connect-redeem-client";
import { ConnectionsAdminClient } from "../src/components/connections-admin-client";
import { fetchDeliveriesPage } from "../src/components/connections/connections-api";
import {
  canRotateCredential,
  credentialStatusLabel,
  evaluateSecretMintLock,
  isAdminConnectionsTab,
  memberCredentialStatus,
} from "../src/components/connections/connections-view-model";
import { ContactsClient } from "../src/components/contacts-client";
import { CreateWorkspaceForm } from "../src/components/create-workspace-form";
import { GovernanceClient } from "../src/components/governance-client";
import {
  evaluateGovernanceEditGuard,
  isGovernanceScope,
} from "../src/components/governance/governance-view-model";
import { HeldWakesPanel } from "../src/components/held-wakes-panel";
import { InviteAcceptView } from "../src/components/invite-accept-view";
import { LoginForm } from "../src/components/login-form";
import { MemberConnectionsClient } from "../src/components/member-connections-client";
import { OAuthConsentClient } from "../src/components/oauth-consent-client";
import { buildOAuthDecisionPayload } from "../src/components/oauth/oauth-consent-types";
import { OnboardingView } from "../src/components/onboarding-view";
import { createAppQueryClient } from "../src/components/providers";
import {
  WorkspaceChromeProvider,
  type WorkspaceChromeValue,
} from "../src/components/workspace-chrome";
import type { ConnectPageManifest } from "../src/lib/contacts-model";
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
    wrapped,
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
        initialConnections: [SAMPLE_CONN],
      }),
      { queryClient: erroredClient },
    );
    expect(adminHtml).toContain("Connections and Deliveries");
    expect(adminHtml).toContain("Admin Webhook Bot");
    expect(adminHtml).toContain("Credentials failed");
    expect(adminHtml).not.toContain("nech_pat_...abcd");

    const memberHtml = renderWithProviders(
      React.createElement(MemberConnectionsClient, {
        workspaceSlug: "team",
        initialConnections: [
          { ...SAMPLE_CONN, transport: "mcp", participantDisplayName: "Scout" },
        ],
      }),
    );
    expect(memberHtml).toContain("My Agent Connections");
    expect(memberHtml).toContain("Scout");
    expect(memberHtml).not.toContain("Issue PAT credential");

    const heldHtml = renderWithProviders(
      React.createElement(HeldWakesPanel, { workspaceSlug: "team" }),
      { chrome: SAMPLE_CHROME },
    );
    expect(heldHtml).toContain("Held wakes");
    expect(heldHtml).toContain("Refresh held wakes");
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
      error: "Select an active workspace.",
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
      error: "Select at least one permission scope.",
    });

    const denyPayload = buildOAuthDecisionPayload({
      decision: "deny",
      source: "cookie",
      requestFingerprint: "fp-5",
      workspaceCount: 0,
      selectedWorkspaceId: "",
      activeRole: null,
      selectedScopes: [],
      targetMode: "create",
      selectedConnectionId: "",
      displayName: "",
      participantKind: "agent",
      provider: "chatgpt",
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
          title: "Invalid authorization request",
          message: "Malformed PKCE parameter.",
        },
      }),
    );
    expect(invalidHtml).toContain("Authorization blocked");
  });

  test("[control:b06-governance-approvals-model] enforces governance edit and conflict locks and renders Governance, Contacts, Approvals, Adapters, and Activity", () => {
    expect(
      evaluateGovernanceEditGuard({
        state: { kind: "viewing", serverVersion: 1 },
        busy: false,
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
          baseVersion: 1,
          rules: {},
          quiet: { kind: "none" },
        },
        busy: false,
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
          baseVersion: 1,
          serverVersion: 2,
          rules: {},
          quiet: { kind: "none" },
        },
        busy: false,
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
      }),
      { chrome: SAMPLE_CHROME, searchParams: "?scope=request" },
    );
    expect(govHtml).toContain("Governance");
    expect(govHtml).toContain("Edit policy");
    expect(govHtml).not.toContain("Load request");

    const contactsHtml = renderWithProviders(
      React.createElement(ContactsClient, {
        view: SAMPLE_SHELL_VIEW,
        initialContacts: { contacts: [] },
        initialInvitations: { invitations: [] },
        initialLimits: null,
      }),
      { chrome: SAMPLE_CHROME },
    );
    expect(contactsHtml).toContain("Contacts");
    expect(contactsHtml).toContain("Connect limits");

    const approvalsHtml = renderWithProviders(
      React.createElement(ApprovalsClient, {
        workspaceSlug: "team",
        query: "tab=awaiting",
        viewer: PART_ID,
        items: [],
        channels: SAMPLE_SHELL_VIEW.channels,
      }),
      { chrome: SAMPLE_CHROME },
    );
    expect(approvalsHtml).toContain("Approvals");
    expect(approvalsHtml).toContain("Awaiting my decision");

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
        viewer: PART_ID,
        note: "",
        setNote: () => {},
        notice: "",
        busy: false,
        submit: () => {},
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
      safeReturnPath: "/onboarding",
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
      safeReturnPath: "/onboarding",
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
    expect(strippedConnect.safeReturnPath).toBe("/onboarding");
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
      React.createElement(ConnectRedeemClient, { manifest }),
    );
    expect(connectHtml).toContain("Connect an agent");
    expect(connectHtml).toContain("Alice Owner");
  });

  test("[control:b06-module-size] every refactored B06 top-level and domain module stays at or below 400 lines", () => {
    const topLevelFiles = [
      "connections-admin-client.tsx",
      "member-connections-client.tsx",
      "held-wakes-panel.tsx",
      "oauth-consent-client.tsx",
      "contacts-client.tsx",
      "governance-client.tsx",
      "adapters-client.tsx",
      "activity-client.tsx",
      "channel-audit-panel.tsx",
      "approvals-client.tsx",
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

  test("regression: createAppQueryClient sets gcTime 0 and networkMode always for mutations and hydrates duplicate ApprovalCard observers cleanly", async () => {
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

    const originalFetch = globalThis.fetch;
    let fetchCount = 0;
    const mockedFetch: typeof fetch = Object.assign(
      async () => {
        fetchCount += 1;
        return new Response(JSON.stringify(approvalFixture), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      { preconnect: originalFetch.preconnect },
    );
    globalThis.fetch = mockedFetch;
    try {
      const key = [
        "approval-detail",
        "team",
        "00000000-0000-4000-8000-0000000000aa",
      ] as const;
      const obsA = new QueryObserver(client, {
        queryKey: key,
        gcTime: 0,
        queryFn: ({ signal }) =>
          fetchApprovalDetailRaw(
            "team",
            "00000000-0000-4000-8000-0000000000aa",
            signal,
          ),
      });
      const obsB = new QueryObserver(client, {
        queryKey: key,
        gcTime: 0,
        queryFn: ({ signal }) =>
          fetchApprovalDetailRaw(
            "team",
            "00000000-0000-4000-8000-0000000000aa",
            signal,
          ),
      });
      const unsubA = obsA.subscribe(() => {});
      const unsubB = obsB.subscribe(() => {});
      await new Promise((resolveDone) => setTimeout(resolveDone, 10));
      expect(fetchCount).toBe(1);
      expect(obsA.getCurrentResult().data?.status).toBe(200);
      expect(obsB.getCurrentResult().data?.status).toBe(200);
      expect(obsA.getCurrentResult().data?.approval?.approvalId).toBe(
        approvalFixture.approvalId,
      );
      expect(obsB.getCurrentResult().data?.approval?.approvalId).toBe(
        approvalFixture.approvalId,
      );
      unsubA();
      unsubB();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("regression: per-mount initialData keys prevent stale cache reuse across immediate remounts while prefix invalidation still matches", async () => {
    const client = createAppQueryClient();
    const visit1 = new QueryObserver<readonly string[]>(client, {
      queryKey: ["admin-connections", "team", "mount-1"],
      initialData: ["conn-a"],
      staleTime: Infinity,
      gcTime: 0,
      queryFn: async () => ["conn-refetched"],
    });
    const unsub1 = visit1.subscribe(() => {});
    expect(visit1.getCurrentResult().data).toEqual(["conn-a"]);
    unsub1();

    const visit2 = new QueryObserver<readonly string[]>(client, {
      queryKey: ["admin-connections", "team", "mount-2"],
      initialData: ["conn-a", "conn-b"],
      staleTime: Infinity,
      gcTime: 0,
      queryFn: async () => ["conn-refetched"],
    });
    const unsub2 = visit2.subscribe(() => {});
    expect(visit2.getCurrentResult().data).toEqual(["conn-a", "conn-b"]);
    await client.invalidateQueries({
      queryKey: ["admin-connections", "team"],
    });
    expect(visit2.getCurrentResult().data).toEqual(["conn-refetched"]);
    unsub2();
  });

  test("regression: failed fetchNextPage keeps loaded deliveries and audit rows visible alongside the error", async () => {
    const client = createAppQueryClient();
    const originalFetch = globalThis.fetch;
    let deliveryCalls = 0;
    let auditCalls = 0;
    const mockedFetch: typeof fetch = Object.assign(
      async (input: string | URL | Request) => {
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
      },
      { preconnect: originalFetch.preconnect },
    );
    globalThis.fetch = mockedFetch;
    try {
      const deliveriesObs = new InfiniteQueryObserver<
        ListDeliveriesResponseDto,
        Error,
        { readonly pages: readonly ListDeliveriesResponseDto[] },
        readonly string[],
        string | undefined
      >(client, {
        queryKey: ["admin-deliveries", "team", "dead_letter", "all"],
        gcTime: 0,
        initialPageParam: undefined,
        queryFn: ({ pageParam, signal }) =>
          fetchDeliveriesPage(
            "team",
            {
              status: "dead_letter",
              connectionId: "all",
              ...(pageParam !== undefined
                ? { beforeDeliveryId: pageParam }
                : {}),
            },
            signal,
          ),
        getNextPageParam: (last) =>
          last.hasMore && last.nextBeforeDeliveryId !== null
            ? last.nextBeforeDeliveryId
            : undefined,
      });
      const unsubDel = deliveriesObs.subscribe(() => {});
      await deliveriesObs.refetch();
      await deliveriesObs.fetchNextPage();
      const delState = deliveriesObs.getCurrentResult();
      expect(delState.isError).toBe(true);
      expect(delState.isFetchNextPageError).toBe(true);
      expect(delState.data?.pages.flatMap((page) => page.items)).toHaveLength(
        1,
      );
      expect(delState.hasNextPage).toBe(true);
      unsubDel();

      type AuditCursor = { readonly id: string; readonly occurredAt: string };
      const auditObs = new InfiniteQueryObserver<
        ListAuditEventsResponseDto,
        Error,
        { readonly pages: readonly ListAuditEventsResponseDto[] },
        readonly string[],
        AuditCursor | undefined
      >(client, {
        queryKey: ["compliance-audit", "team", "limit=20"],
        gcTime: 0,
        initialPageParam: undefined,
        queryFn: ({ pageParam, signal }) =>
          fetchAuditEventsPage("team", "limit=20", pageParam, signal),
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      });
      const unsubAud = auditObs.subscribe(() => {});
      await auditObs.refetch();
      await auditObs.fetchNextPage();
      const audState = auditObs.getCurrentResult();
      expect(audState.isError).toBe(true);
      expect(audState.isFetchNextPageError).toBe(true);
      expect(audState.data?.pages.flatMap((page) => page.events)).toHaveLength(
        1,
      );
      expect(audState.hasNextPage).toBe(true);
      unsubAud();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("regression: MutationCache stores zero raw secrets and offline billing returns network error immediately", async () => {
    const client = createAppQueryClient();
    const enqueued: string[] = [];
    let pendingSecret: string | null = "nech_secret_token_once";
    const secretMutation = new MutationObserver(client, {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async () => {
        const consumed = pendingSecret;
        pendingSecret = null;
        if (consumed !== null) enqueued.push(consumed);
        return { ok: true as const, status: "active" as const };
      },
    });
    const unsubSecret = secretMutation.subscribe(() => {});
    await secretMutation.mutate();
    const serialized = JSON.stringify(
      client
        .getMutationCache()
        .getAll()
        .map((entry) => entry.state),
    );
    expect(enqueued).toEqual(["nech_secret_token_once"]);
    expect(serialized).not.toContain("nech_secret_token_once");
    secretMutation.reset();
    unsubSecret();

    const originalFetch = globalThis.fetch;
    const failingFetch: typeof fetch = Object.assign(
      async () => {
        throw new TypeError("offline");
      },
      { preconnect: originalFetch.preconnect },
    );
    globalThis.fetch = failingFetch;
    try {
      const bareClient = new QueryClient();
      const billingObs = new MutationObserver(bareClient, {
        gcTime: 0,
        networkMode: "always",
        mutationFn: () =>
          openBillingSession({
            workspaceSlug: "team",
            action: "portal",
            payload: {},
            idempotencyKey: "00000000-0000-4000-8000-0000000000f1",
            origin: "https://app.nech.dev",
          }),
      });
      const unsubBilling = billingObs.subscribe(() => {});
      const result = await billingObs.mutate();
      expect(result).toEqual({
        kind: "error",
        message: "Cannot reach billing. Check your connection and try again.",
      });
      unsubBilling();
    } finally {
      globalThis.fetch = originalFetch;
    }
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
});
