import {
  type ClientApproval,
  type ConnectionSummaryDto,
} from "@nech/contracts";
import { createElement } from "react";
import { OAuthConsentClient } from "../src/components/oauth-consent-client";
import { type OAuthWorkspaceOption } from "../src/lib/oauth-consent-model";
import {
  loadOAuthWorkspaces,
  type LoadOAuthWorkspacesDeps,
} from "../src/lib/oauth-workspaces";
import { renderPage } from "./render-page";

export const FIRST = "11111111-1111-4111-8111-111111111111";
export const SECOND = "22222222-2222-4222-8222-222222222222";
export const THIRD = "33333333-3333-4333-8333-333333333333";
export const CONNECTION = "44444444-4444-4444-8444-444444444444";
export const PERSON = "55555555-5555-4555-8555-555555555555";
export const AI = "66666666-6666-4666-8666-666666666666";
export const NOW = "2026-12-24T10:00:00.000Z";

export const CLIENT = {
  clientId: "77777777-7777-4777-8777-777777777777",
  clientIdKind: "dcr" as const,
  clientName: "Claude Code",
  redirectUri: "http://127.0.0.1:4321/cb",
};

export const SUMMARY = {
  ...CLIENT,
  resource: "https://api.nech.dev/mcp",
  codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  scopes: ["messages:read", "messages:send", "memory:read"] as const,
};

export const APPROVAL: ClientApproval = {
  connectionId: CONNECTION,
  participantId: AI,
  participantDisplayName: "Claude Code",
  provider: "claude-code",
  clientIdUri: null,
  clientName: "Claude Code",
  redirectUri: "http://127.0.0.1:51000/cb",
  scopes: ["messages:read"],
  approvedAt: "2026-12-23T10:00:00.000Z",
  signedInAt: null,
  codeExpiresAt: "2026-12-23T10:01:00.000Z",
};

export const LISTED: ConnectionSummaryDto = {
  connectionId: CONNECTION,
  workspaceId: FIRST,
  participantId: AI,
  participantDisplayName: "Claude Code",
  participantKind: "agent",
  ownerParticipantId: PERSON,
  transport: "mcp",
  provider: "claude-code",
  status: "active",
  destinationUrl: null,
  activeInboundSecretCount: 0,
  activeOutboundSecretCount: 0,
  createdAt: NOW,
  updatedAt: NOW,
  revokedAt: null,
  revokeReason: null,
};

export const REFUSED = {
  ok: false,
  status: 503,
  code: "STORAGE_UNAVAILABLE",
  message: "storage temporarily unavailable",
} as const;

export function backend(
  approvals: Readonly<Record<string, readonly ClientApproval[] | "refused">>,
  connections:
    "listed" | "refused" | readonly ConnectionSummaryDto[] = "listed",
  lastMessages: ReadonlyMap<string, string | null> | null = null,
): LoadOAuthWorkspacesDeps {
  return {
    readLastMessages: async () => lastMessages,
    listWorkspaces: async () => ({
      ok: true,
      status: 200,
      data: {
        workspaces: Object.keys(approvals).map((workspaceId, index) => ({
          workspaceId,
          workspaceSlug: `team-${index}`,
          workspaceName: `Team ${index}`,
          participantId: PERSON,
          role: "member",
        })),
      },
    }),
    listConnections: async () =>
      connections === "refused"
        ? REFUSED
        : {
            ok: true,
            status: 200,
            data: { connections: connections === "listed" ? [] : connections },
          },
    listConnectionApprovals: async (_token, workspaceId) => {
      const found = approvals[workspaceId];
      return found === undefined || found === "refused"
        ? REFUSED
        : {
            ok: true,
            status: 200,
            data: { approvals: found, observedAt: NOW },
          };
    },
  };
}

export async function load(
  deps: LoadOAuthWorkspacesDeps,
  options: {
    readonly client?: typeof CLIENT;
    readonly activeWorkspaceCookie?: string;
  } = {},
): Promise<readonly OAuthWorkspaceOption[]> {
  const loaded = await loadOAuthWorkspaces(
    {
      accessToken: "token",
      client: options.client ?? CLIENT,
      activeWorkspaceCookie: options.activeWorkspaceCookie,
    },
    deps,
  );
  if (loaded === null) throw new Error("expected Workspaces");
  return loaded;
}

export function workspace(
  overrides: Partial<OAuthWorkspaceOption> = {},
): OAuthWorkspaceOption {
  return {
    workspaceId: FIRST,
    workspaceSlug: "acme",
    workspaceName: "Acme",
    role: "member",
    mcpConnections: [],
    earlier: { kind: "none" },
    sameApp: [],
    takenNames: [],
    ...overrides,
  };
}

export function renderAllowPage(
  workspaces: readonly OAuthWorkspaceOption[],
  summary: Partial<Parameters<typeof allowState>[1]> = {},
): string {
  return renderPage(
    createElement(OAuthConsentClient, {
      state: allowState(workspaces, { ...SUMMARY, ...summary }),
    }),
  );
}

export function allowState(
  workspaces: readonly OAuthWorkspaceOption[],
  summary: Omit<typeof SUMMARY, "clientName" | "redirectUri" | "scopes"> & {
    readonly clientName: string;
    readonly redirectUri: string;
    readonly scopes: readonly ClientApproval["scopes"][number][];
    readonly clientUri?: string;
  },
) {
  return {
    kind: "ready" as const,
    source: "cookie" as const,
    requestFingerprint: "fp",
    summary,
    workspaces,
  };
}

export function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const SAME_APP = {
  connectionId: CONNECTION,
  participantId: AI,
  name: "Claude Code",
  provider: "claude-code",
  note: "",
};

export function checkedRadios(html: string): readonly boolean[] {
  return [...html.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map(([tag]) =>
    tag.includes('aria-checked="true"'),
  );
}
