import { describe, expect, test } from "bun:test";
import { AI_SETUP_FAILURES, type ConnectionSummaryDto } from "@nech/contracts";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { OAuthConsentClient } from "../src/components/oauth-consent-client";
import { serializeActiveWorkspaceCookie } from "../src/lib/active-workspace";
import { ALL_PARTICIPANT_SCOPES } from "../src/lib/connections-model";
import { DEFAULT_WEB_ORIGIN } from "../src/lib/env";
import {
  buildOAuthDenyDescription,
  describeAccessDestination,
  listExistingAis,
  suggestAiName,
  summarizeOAuthRights,
  type OAuthWorkspaceOption,
} from "../src/lib/oauth-consent-model";
import { handleOAuthDecisionPost } from "../src/lib/oauth-decision-route";
import {
  loadOAuthWorkspaces,
  type LoadOAuthWorkspacesDeps,
} from "../src/lib/oauth-workspaces";
import { renderPage } from "./render-page";
import {
  FIRST,
  SECOND,
  THIRD,
  CONNECTION,
  PERSON,
  AI,
  CLIENT,
  SUMMARY,
  APPROVAL,
  LISTED,
  backend,
  load,
  workspace,
  renderAllowPage,
  textOf,
  SAME_APP,
  checkedRadios,
} from "./allow-page-support";

describe("the AI that the Allow page offers first", () => {
  test("[control:b18-allow-earlier-read] a failed read is unknown and never counts as no earlier AI", async () => {
    const loaded = await load(
      backend({ [FIRST]: "refused", [SECOND]: [], [THIRD]: [APPROVAL] }),
      {
        activeWorkspaceCookie: serializeActiveWorkspaceCookie([
          { workspaceId: FIRST },
        ]),
      },
    );
    expect(loaded.map((option) => option.earlier)).toEqual([
      { kind: "unknown" },
      { kind: "none" },
      { kind: "same_client", approval: APPROVAL },
    ]);
    const withoutConnections = await load(
      backend({ [FIRST]: [], [SECOND]: [APPROVAL] }, "refused"),
    );
    expect(withoutConnections.map((option) => option.earlier.kind)).toEqual([
      "same_client",
      "unknown",
    ]);
  });

  test("[control:b18-allow-spoofed-name] a copied name with an https destination gets no earlier AI", async () => {
    const [option] = await load(backend({ [FIRST]: [APPROVAL] }), {
      client: { ...CLIENT, redirectUri: "https://evil.example/cb" },
    });
    expect(option?.earlier).toEqual({ kind: "none" });
  });

  test("[control:b18-allow-cimd-client] a client metadata URL matches only as the id of a CIMD client", async () => {
    const clientIdUri = "https://agent.example/client.json";
    const approvals = {
      [FIRST]: [
        { ...APPROVAL, clientIdUri, redirectUri: "https://agent.example/cb" },
      ],
    };
    const client = {
      ...CLIENT,
      clientId: clientIdUri,
      clientName: "Renamed",
    };
    const read = async (clientIdKind: "cimd" | "dcr") => {
      const loaded = await loadOAuthWorkspaces(
        {
          accessToken: "token",
          client: { ...client, clientIdKind },
          activeWorkspaceCookie: undefined,
        },
        backend(approvals),
      );
      return loaded?.[0]?.earlier.kind;
    };
    expect([await read("cimd"), await read("dcr")]).toEqual([
      "same_client",
      "none",
    ]);
  });

  test("[control:b18-allow-workspace-order] the last active Workspace comes first, then one with an earlier AI, then the first", async () => {
    const matched = backend({ [FIRST]: [], [SECOND]: [APPROVAL], [THIRD]: [] });
    const ids = async (
      deps: LoadOAuthWorkspacesDeps,
      activeWorkspaceIds: readonly string[],
    ) =>
      (
        await load(deps, {
          activeWorkspaceCookie: serializeActiveWorkspaceCookie(
            activeWorkspaceIds.map((workspaceId) => ({
              workspaceId,
              conversationId: null,
            })),
          ),
        })
      ).map((option) => option.workspaceId);
    expect(await ids(matched, [PERSON, THIRD])).toEqual([THIRD, FIRST, SECOND]);
    expect(await ids(matched, [])).toEqual([SECOND, FIRST, THIRD]);
    expect(await ids(backend({ [FIRST]: [], [SECOND]: [] }), [])).toEqual([
      FIRST,
      SECOND,
    ]);
  });

  test("[control:allow-page-permitted-only] the list has the own AI of the person, and a service only for an owner or admin", async () => {
    const connection = (
      name: string,
      participantKind: ConnectionSummaryDto["participantKind"],
      ownerParticipantId: string | null,
    ): ConnectionSummaryDto => ({
      ...LISTED,
      connectionId: crypto.randomUUID(),
      participantDisplayName: name,
      participantKind,
      ownerParticipantId,
    });
    const connections = [
      connection("Own AI", "agent", PERSON),
      connection("AI of another person", "agent", SECOND),
      connection("AI with no owner", "agent", null),
      connection("Service of another person", "service", SECOND),
      connection("Service with no owner", "service", null),
      connection("Guest", "external_contact", null),
    ];
    const offered = async (role: OAuthWorkspaceOption["role"]) => {
      const [option] = await load({
        ...backend({ [FIRST]: [] }),
        listWorkspaces: async () => ({
          ok: true,
          status: 200,
          data: {
            workspaces: [
              {
                workspaceId: FIRST,
                workspaceSlug: "acme",
                workspaceName: "Acme",
                participantId: PERSON,
                role,
              },
            ],
          },
        }),
        listConnections: async () => ({
          ok: true,
          status: 200,
          data: { connections },
        }),
      });
      if (option === undefined) throw new Error("expected a Workspace");
      return listExistingAis(option).map((ai) => ai.name);
    };
    const managed = [
      "Own AI",
      "Service of another person",
      "Service with no owner",
    ];
    expect({
      owner: await offered("owner"),
      admin: await offered("admin"),
      member: await offered("member"),
    }).toEqual({ owner: managed, admin: managed, member: ["Own AI"] });
  });

  test("the matched AI is in the list when the connection list does not have it", () => {
    const earlier = { kind: "same_client" as const, approval: APPROVAL };
    const matched = {
      connectionId: CONNECTION,
      participantId: AI,
      name: "Claude Code",
      provider: "claude-code",
    };
    expect(listExistingAis({ mcpConnections: [], earlier })).toEqual([matched]);
    expect(listExistingAis({ mcpConnections: [LISTED], earlier })).toEqual([
      matched,
    ]);
  });
});

describe("the text of the Allow page", () => {
  test("[control:b18-allow-name] the filled-in name is the catalog name with the next free number", () => {
    const loopback = "http://127.0.0.1:1/cb";
    const claude = { clientName: "claude code (nech)", redirectUri: loopback };
    const custom = { clientName: "Build Robot", redirectUri: loopback };
    expect([
      suggestAiName(claude, []),
      suggestAiName(claude, ["Codex", " claude code "]),
      suggestAiName(claude, ["Claude Code", "Claude Code 2"]),
      suggestAiName(claude, ["Claude Code", "Claude Code 3"]),
      suggestAiName(custom, []),
      suggestAiName({ ...custom, clientName: "R".repeat(120) }, [
        "R".repeat(120),
      ]),
    ]).toEqual([
      "Claude Code",
      "Claude Code 2",
      "Claude Code 3",
      "Claude Code 2",
      "Build Robot",
      `${"R".repeat(118)} 2`,
    ]);
  });

  test("[control:b18-allow-destination] only a loopback address counts as this device", () => {
    expect(
      [
        "http://127.0.0.1:4321/cb",
        "http://[::1]:4321/cb",
        "http://localhost/cb",
        "https://localhost/cb",
        "https://claude.ai/api/mcp/auth_callback",
        "https://claude.ai@evil.example:8443/cb",
        "http://127.0.0.1.evil.example/cb",
        "cursor://anysphere.cursor-mcp/oauth/callback",
        "not an address",
      ].map(describeAccessDestination),
    ).toEqual([
      "This device",
      "This device",
      "This device",
      "localhost",
      "claude.ai",
      "evil.example:8443",
      "127.0.0.1.evil.example",
      "The Cursor app on this device",
      "not an address",
    ]);
  });

  test("[control:b18-allow-rights] the rights line names each selected right", () => {
    expect(summarizeOAuthRights([])).toBe("No right is selected.");
    expect(
      summarizeOAuthRights(["messages:read", "messages:send", "memory:read"]),
    ).toBe("It can read messages and memories. It can change messages.");
    const all = summarizeOAuthRights(ALL_PARTICIPANT_SCOPES);
    for (const scope of ALL_PARTICIPANT_SCOPES) {
      expect(all).not.toBe(
        summarizeOAuthRights(
          ALL_PARTICIPANT_SCOPES.filter((candidate) => candidate !== scope),
        ),
      );
    }
    expect(all).toContain(
      "It can create Share Links for people outside this Workspace.",
    );
  });

  test("[control:b18-allow-visible] the closed page shows the client, the Workspace, the AI and the destination", () => {
    const text = textOf(renderAllowPage([workspace()]));
    for (const visible of [
      "Allow Claude Code to join Acme?",
      "Client that asks Claude Code The client gave this name. Nech did not verify it.",
      "Workspace Acme",
      "Access goes to This device",
      "AI in Nech Claude Code New AI",
      "Rights It can read messages and memories. It can change messages.",
      "Change details",
      "Allow Deny",
    ]) {
      expect(text).toContain(visible);
    }
    expect(text).not.toContain(CLIENT.redirectUri);
    expect(text).not.toContain("messages:read");
    expect(text).not.toContain("Nech cannot look for");
  });

  test("[control:b18-allow-reuse-visible] an earlier AI is selected by name, and a new one stays a choice", () => {
    const html = renderAllowPage([
      workspace({ earlier: { kind: "same_client", approval: APPROVAL } }),
    ]);
    expect(checkedRadios(html)).toEqual([true, false]);
    expect(textOf(html)).toContain("Continue as Claude Code Add as a new AI");
  });

  test("[control:b18-allow-unknown-visible] a failed read says so, and then asks about an AI of the same app or adds a new one", () => {
    const failed = { kind: "unknown" as const };
    const alone = renderAllowPage([workspace({ earlier: failed })]);
    expect(alone).not.toContain('role="radio"');
    expect(textOf(alone)).toContain(
      "Nech cannot look for an AI that you connected before. If you press Allow now, Nech adds a new AI.",
    );
    expect(textOf(alone)).toContain("AI in Nech Claude Code New AI");
    const known = renderAllowPage([
      workspace({ sameApp: [SAME_APP], earlier: failed }),
    ]);
    expect(textOf(known)).toContain("Is this the same one?");
    expect(textOf(known)).not.toContain("Nech adds a new AI.");
  });

  test("[control:b18-allow-warnings-visible] warnings stay outside the closed details", () => {
    const text = textOf(
      renderAllowPage([workspace()], {
        redirectUri: "https://evil.example/cb",
        clientUri: "https://claude.ai",
        scopes: ["messages:read", "invitations:write"],
      }),
    );
    expect(text).toContain("Access goes to evil.example");
    expect(text).toContain("Host differs from redirect URI ( evil.example ).");
    expect(text).toContain(
      "The client also asks to create Share Links for people outside. That right is off.",
    );
    expect(text).toContain("Rights It can read messages.");
  });

  test("[control:b18-allow-workspace-select] a select shows only when there is more than one Workspace", () => {
    const one = renderAllowPage([workspace()]);
    const two = renderAllowPage([
      workspace(),
      workspace({ workspaceId: SECOND, workspaceSlug: "beta" }),
    ]);
    expect([one, two].map((html) => html.includes('role="combobox"'))).toEqual([
      false,
      true,
    ]);
  });

  test("[control:b18-allow-no-workspace] a person with no Workspace can create one or press Deny", () => {
    const html = renderAllowPage([]);
    const text = textOf(html);
    expect(text).toContain(
      `${AI_SETUP_FAILURES.workspace_missing.title} ${AI_SETUP_FAILURES.workspace_missing.nextStep}`,
    );
    expect(html).toContain('href="/onboarding"');
    expect(html).toContain("<span>Deny</span>");
    expect(html).not.toContain("<span>Allow</span>");
  });
});

describe("the words that the AI gets after Deny", () => {
  test("[control:b18-allow-stop-steps] a page that cannot continue gives one next step, which fits a short failure or a bad request", () => {
    const text = (nextStep: "sign_in_again" | "load_again") =>
      textOf(
        renderPage(
          createElement(OAuthConsentClient, {
            state: { kind: "invalid", nextStep, title: "Title", message: "M" },
          }),
        ),
      );
    expect(text("load_again")).toContain("load this page again");
    expect(text("load_again")).not.toContain("Start the sign-in again");
    expect(text("sign_in_again")).toContain("Start the sign-in again");
    expect(text("sign_in_again")).not.toContain("load this page again");
  });

  test("[control:b18-allow-deny-words] Deny sends the shared failure text in the characters that RFC 6749 permits", async () => {
    const response = await handleOAuthDecisionPost(
      new NextRequest(`${DEFAULT_WEB_ORIGIN}/api/oauth/decision`, {
        method: "POST",
        headers: {
          origin: DEFAULT_WEB_ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          decision: "deny",
          source: "inline",
          request: {
            client_id: CLIENT.clientId,
            redirect_uri: CLIENT.redirectUri,
            response_type: "code",
            code_challenge: SUMMARY.codeChallenge,
            code_challenge_method: "S256",
          },
        }),
      }),
      {
        getAccessToken: async () => ({
          authenticated: true,
          accessToken: "token",
          userId: PERSON,
          email: "owner@example.com",
        }),
        validateOAuthAuthorize: async () => ({
          ok: true,
          status: 200,
          data: { valid: true, ...SUMMARY, state: "s-1" },
        }),
        approveOAuthAuthorization: async () => {
          throw new Error("Deny must not approve");
        },
      },
    );
    const body: unknown = await response.json();
    const description = buildOAuthDenyDescription();
    expect(body).toEqual({
      ok: true,
      redirectTo: `${CLIENT.redirectUri}?${new URLSearchParams({
        error: "access_denied",
        error_description: description,
        state: "s-1",
      }).toString()}`,
    });
    expect(description).toBe(
      `${AI_SETUP_FAILURES.denied.title}. ${AI_SETUP_FAILURES.denied.nextStep}`,
    );
    expect(description).toMatch(/^[\x20\x21\x23-\x5b\x5d-\x7e]+$/);
  });
});
