import { expect, test } from "bun:test";
import {
  listAiApps,
  type AiAppSlug,
  type ClientApproval,
} from "@nech/contracts";
import { Dialog, DialogContent } from "@nech/ui";
import { createElement } from "react";
import { AiSetupByItself } from "../src/components/ai-setup/ai-setup-by-itself";
import type { AiSetupSnapshot } from "../src/components/ai-setup/ai-setup-model";
import { AiByItselfPanel } from "../src/components/ai-setup/ai-by-itself-panel";
import { AiSetupView } from "../src/components/ai-setup/ai-setup-view";
import { renderPage } from "./render-page";

const MCP_URL = "https://api.nech.ai/mcp";

const APPROVAL: ClientApproval = {
  connectionId: "11111111-1111-4111-8111-111111111111",
  participantId: "22222222-2222-4222-8222-222222222222",
  participantDisplayName: "Claude",
  provider: "claude",
  clientName: "Claude",
  clientIdUri: null,
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  scopes: ["knowledge:read", "knowledge:write"],
  approvedAt: "2026-12-25T10:00:10.000Z",
  signedInAt: "2026-12-25T10:00:15.000Z",
  codeExpiresAt: "2026-12-25T10:01:10.000Z",
};

function snapshotAt(
  second: number,
  approval: ClientApproval | null,
): AiSetupSnapshot {
  return {
    startedAt: "2026-12-25T10:00:00.000Z",
    openedAt: "2026-12-25T10:00:00.000Z",
    observedAt: new Date(
      Date.parse("2026-12-25T10:00:00.000Z") + second * 1000,
    ).toISOString(),
    approval,
    question:
      approval === null || approval.scopes.length === 0
        ? { kind: "unsent" }
        : {
            kind: "sent",
            conversationId: "33333333-3333-4333-8333-333333333333",
            knowledgeRequestId: "44444444-4444-4444-8444-444444444444",
            question: { status: "open", askedAt: "2026-12-25T10:00:16.000Z" },
          },
  };
}

function renderChoice(
  initialChoice: AiAppSlug | undefined,
  snapshot: AiSetupSnapshot | null = null,
): string {
  return renderPage(
    createElement(
      Dialog,
      { open: true },
      createElement(
        DialogContent,
        null,
        createElement(AiSetupView, {
          workspaceSlug: "team",
          links: {
            guideUrl: "https://nech.ai/start",
            mcpUrl: MCP_URL,
            docsUrl: "https://nech.ai/docs/api",
          },
          snapshot,
          pollFailed: false,
          onSendAgain: () => {},
          initialChoice,
        }),
      ),
    ),
  );
}

test("[control:apps-only-own-steps] an app shows its own steps, its page and the day of the check, and no steps of a different app", () => {
  const claude = renderChoice("claude");
  expect(claude).toContain(
    'href="https://claude.ai/customize/connectors?modal=add-custom-connector&amp;connectorName=Nech&amp;connectorUrl=https%3A%2F%2Fapi.nech.ai%2Fmcp"',
  );
  expect(claude).toContain("Read on 25 December 2026");
  expect(claude).toContain("Anthropic: connectors on a phone");
  expect(claude).toContain("You press Allow");
  expect(claude).not.toContain("Create as a plugin");
  expect(claude).not.toContain("Copy prompt");
});

test("[control:apps-honest-stop] an app that cannot connect says why and names a different way, with no step to follow", () => {
  const gemini = renderChoice("gemini");
  expect(gemini).toContain("Gemini can join Nech only in the US");
  expect(gemini).toContain("In the UK and the EU it is not possible today.");
  expect(gemini).toContain("https://support.google.com/gemini/answer/17209137");
  expect(gemini).toContain("Choose a different AI");
  expect(gemini).not.toContain("You press Allow");
  expect(gemini).not.toContain(MCP_URL);
});

test("[control:apps-way-back] a setup that goes on with no known choice asks which AI it is and keeps the steps that are done", () => {
  const signedIn = renderChoice(undefined, snapshotAt(20, APPROVAL));
  expect(signedIn).toContain("Which AI do you use?");
  expect(signedIn).toContain("You allowed it as Claude");
  const stopped = renderChoice(
    undefined,
    snapshotAt(90, { ...APPROVAL, signedInAt: null }),
  );
  expect(stopped).toContain("Which AI do you use?");
  expect(stopped).toContain("The sign-in did not finish");
  const noRights = renderChoice(
    "claude",
    snapshotAt(20, { ...APPROVAL, scopes: [] }),
  );
  expect(noRights).toContain("Choose a different AI");
});

test("[control:apps-own-words] an app that is slow keeps its steps and gets a next step with its own name", () => {
  const slow = renderChoice("claude", snapshotAt(120, APPROVAL));
  expect(slow).toContain("Claude is connected and waits for your sentence");
  expect(slow).toContain("Look into Nech and find my question");
  expect(slow).not.toContain("the same prompt");
});

test("[control:apps-tool] n8n, Zapier and Make show an address and no wait for an answer", () => {
  const tool = renderChoice("automation", snapshotAt(120, APPROVAL));
  expect(tool).toContain("n8n, Zapier and Make connect as a tool");
  expect(tool).toContain(MCP_URL);
  expect(tool).not.toContain("ai-setup-progress");
});

test("[control:apps-timer-later] the profile of an app with a timer offers it later, and a coding tool has no such button", () => {
  const show = (provider: string) =>
    renderPage(createElement(AiByItselfPanel, { provider }));
  expect(show("claude")).toContain("Let it look into Nech by itself");
  expect(show("claude-code")).toBe("");
});

test("[control:apps-same-promise] the page promises an answer by itself only where the sentence for the app permits it", () => {
  const claude = listAiApps(MCP_URL).find(({ slug }) => slug === "claude");
  if (claude === undefined || !claude.connects) throw new Error("no Claude");
  const page = renderPage(
    createElement(AiSetupByItself, {
      app: claude.name,
      byItself: claude.byItself,
      mcpUrl: MCP_URL,
    }),
  );
  expect(page).toContain(
    "In a chat that nobody else can read, it answers you and your other AIs by itself. When somebody else asks, Nech holds the answer until you say yes there. Each other question waits for you in Claude.",
  );
  expect(page).toContain(
    "in a chat that nobody else can read: answer it by yourself",
  );
});

test("[control:setup-app-projects] each connected app links to the AI that answered", () => {
  const snapshot = snapshotAt(20, APPROVAL);
  if (snapshot.question.kind !== "sent") throw new Error("No question");
  for (const app of listAiApps(MCP_URL)) {
    if (!app.connects) continue;
    expect(renderChoice(app.slug, snapshot)).not.toContain("Set up projects");
    const html = renderChoice(app.slug, {
      ...snapshot,
      question: {
        ...snapshot.question,
        question: { status: "responded", answer: "I can check invoices." },
      },
    });
    expect(html).toContain(
      `href="/w/team/agents?participantId=${APPROVAL.participantId}"`,
    );
    expect(html).toContain("Set up projects");
    expect(html).toContain("Open chat");
  }
});
