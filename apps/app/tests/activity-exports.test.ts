import { expect, test } from "bun:test";
import type {
  GetRetentionResponseDto,
  ListWorkspaceExportsResponseDto,
} from "@nech/contracts/schemas";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { createElement } from "react";
import { ActivityClient } from "../src/components/activity-client";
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

function exportsTab(initialExports: ListWorkspaceExportsResponseDto | null) {
  const html = renderPage(
    createElement(
      NuqsTestingAdapter,
      null,
      createElement(ActivityClient, {
        workspaceSlug: "acme",
        viewerParticipantId: VIEWER,
        retention: { ...RETENTION, viewerIsOwner: initialExports !== null },
        initialExports,
        initialTab: "exports",
        auditQuery: "",
      }),
    ),
  );
  return html
    .slice(html.indexOf('role="tabpanel"'))
    .replace(/^[^>]*>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

test("[control:export-admin-text] a person who cannot export sees who can, and no buttons", () => {
  expect(exportsTab(null)).toBe(
    "Only an owner of the Workspace can export it. An export has the private Conversations of each person.",
  );
});

test("[control:export-owner-buttons] an owner makes an export and downloads only the own one", () => {
  expect(exportsTab({ exports: [] })).toBe("Create export Refresh exports");
  expect(exportsTab({ exports: [READY] })).toEndWith("Download ZIP");
  expect(
    exportsTab({
      exports: [{ ...READY, requestedByParticipantId: OTHER_OWNER }],
    }),
  ).toEndWith(
    "Only the owner of the Workspace who made this export can download it.",
  );
});
