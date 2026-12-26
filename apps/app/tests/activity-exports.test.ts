import { expect, spyOn, test } from "bun:test";
import type {
  GetRetentionResponseDto,
  ListWorkspaceExportsResponseDto,
} from "@nech/contracts/schemas";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { createElement, type ReactElement } from "react";
import ActivityPage from "../src/app/w/[workspaceSlug]/activity/page";
import { ActivityClient } from "../src/components/activity-client";
import * as api from "../src/lib/api-client";
import * as shell from "../src/lib/workspace-shell";
import { renderPage } from "./render-page";

const VIEWER = "11111111-1111-4111-8111-111111111111";
const OTHER_OWNER = "22222222-2222-4222-8222-222222222222";

const RETENTION: GetRetentionResponseDto = {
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

const READY: ListWorkspaceExportsResponseDto["exports"][number] = {
  exportId: "33333333-3333-4333-8333-333333333333",
  requestedByParticipantId: VIEWER,
  status: "ready",
  createdAt: "2026-12-24T10:00:00.000Z",
  completedAt: "2026-12-24T10:01:00.000Z",
  expiresAt: "2026-12-31T10:01:00.000Z",
  errorCode: null,
  sha256: "b".repeat(64),
  binaryBytes: 0,
  sizeBytes: 128,
  binariesTruncated: false,
};

const VIEW: shell.WorkspaceShellView = {
  workspace: {
    id: "44444444-4444-4444-8444-444444444444",
    slug: "acme",
    name: "Acme",
  },
  viewer: {
    participantId: VIEWER,
    handle: "alice",
    kind: "human",
    role: "owner",
    displayName: "Alice",
    canManageWorkspace: true,
    canCreateChannel: true,
    canCreateDm: true,
    canSend: true,
    profileRevision: 0,
    capabilities: [],
    knowledgeDomains: [],
    description: null,
  },
  memberships: [],
  channels: [],
  activeChannel: null,
  activeConversation: null,
  directMessages: [],
  participants: [],
  discoverableChannels: [],
  messages: [],
  nextBeforeSequence: null,
};

function exportsTab(page: ReactElement) {
  const html = renderPage(createElement(NuqsTestingAdapter, null, page));
  return html
    .slice(html.indexOf('role="tabpanel"'))
    .replace(/^[^>]*>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function ownerTab(exports: ListWorkspaceExportsResponseDto["exports"]) {
  return exportsTab(
    createElement(ActivityClient, {
      workspaceSlug: "acme",
      workspaceName: "Acme",
      viewerParticipantId: VIEWER,
      retention: RETENTION,
      initialExports: { exports },
      initialTab: "exports",
      auditQuery: "",
    }),
  );
}

async function openActivity(
  viewerRole: "owner" | "admin",
  exports: api.ApiCallResult<ListWorkspaceExportsResponseDto>,
) {
  const chrome = spyOn(shell, "loadWorkspaceChrome").mockResolvedValue({
    kind: "ok",
    accessToken: "token",
    view: VIEW,
    viewerRole,
  });
  const retention = spyOn(api, "getRetention").mockResolvedValue({
    ok: true,
    status: 200,
    data: RETENTION,
  });
  const list = spyOn(api, "listExports").mockResolvedValue(exports);
  try {
    const page = await ActivityPage({
      params: Promise.resolve({ workspaceSlug: "acme" }),
      searchParams: Promise.resolve({ tab: "exports" }),
    });
    return { exports: exportsTab(page), reads: list.mock.calls.length };
  } finally {
    chrome.mockRestore();
    retention.mockRestore();
    list.mockRestore();
  }
}

test("[control:export-admin-text] the page of an admin says who can export, and does not ask for the exports", async () => {
  expect(
    await openActivity("admin", {
      ok: true,
      status: 200,
      data: { exports: [] },
    }),
  ).toEqual({
    exports:
      "Only an owner of the Workspace can export it. An export has the private Conversations of each person.",
    reads: 0,
  });
});

test("[control:export-list-failed] the page of an owner stays open when the list of exports is refused or not available", async () => {
  for (const failure of [
    { ok: false, status: 403, code: "FORBIDDEN", message: "refused" },
    { ok: false, status: 503, code: "INTERNAL_ERROR", message: "down" },
  ] as const) {
    expect(await openActivity("owner", failure)).toEqual({
      exports: "Create export Refresh exports Loading the exports.",
      reads: 1,
    });
  }
});

test("[control:export-owner-buttons] an owner makes an export and downloads only the own one", () => {
  expect(ownerTab([])).toBe("Create export Refresh exports");
  expect(ownerTab([READY])).toEndWith("Download ZIP");
  expect(
    ownerTab([{ ...READY, requestedByParticipantId: OTHER_OWNER }]),
  ).toEndWith(
    "Only the owner of the Workspace who made this export can download it.",
  );
});
