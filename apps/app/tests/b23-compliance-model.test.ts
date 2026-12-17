import { expect, test } from "bun:test";
import {
  HEAD,
  POST,
  PUT,
  PATCH,
  DELETE,
} from "../src/app/api/workspaces/[workspaceSlug]/compliance/exports/[exportId]/download/route";
import {
  detailFields,
  parseAuditPage,
  parseDeletion,
  parseExports,
  retentionBound,
} from "../src/lib/compliance-model";
import { createLatestRequestGuard } from "../src/lib/list-sync";

test("[control:b23-web-activity] validates cursor, detail fields, bounds, deletion dates and export methods", () => {
  const id = crypto.randomUUID(),
    occurredAt = "2026-12-01T12:00:00Z";
  const event = {
    auditEventId: id,
    occurredAt,
    eventType: "test",
    entityId: id,
    entityType: "message",
    actorKind: "human",
    actorParticipantId: id,
    metadata: { reason: "other" },
  };
  const page = { events: [event], nextCursor: { id, occurredAt } };
  expect(parseAuditPage(page)).toEqual(page);
  expect(parseAuditPage({ ...page, nextCursor: { id } })).toBeUndefined();
  expect(detailFields(event)).toContainEqual({
    key: "metadata",
    value: '{"reason":"other"}',
  });
  expect(retentionBound({ min: 7, max: 90 })).toEqual({ min: 7, max: 90 });
  expect(retentionBound({ min: 90, max: 7 })).toBeUndefined();
  expect(
    parseDeletion({ deletionDueAt: "tomorrow", deletionScheduledAt: null }),
  ).toBeUndefined();
  expect(parseExports({ exports: [{}] })).toBeUndefined();
  const guard = createLatestRequestGuard();
  const stale = guard.begin();
  const latest = guard.begin();
  expect(stale.isLatest()).toBe(false);
  expect(latest.isLatest()).toBe(true);
  for (const method of [HEAD, POST, PUT, PATCH, DELETE]) {
    const response = method();
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
  }
});

import { NextRequest } from "next/server";
import {
  complianceContext,
  exportDownloadResponse,
} from "../src/lib/compliance-route";
test("compliance routes refuse cross-origin mutations, malformed ids, and ambiguous filters", async () => {
  const url = "http://localhost/api/workspaces/team/compliance/audit";
  const requests = [
    {
      request: new NextRequest(url, {
        method: "POST",
        headers: { origin: "https://other.example" },
      }),
      ids: [],
      status: 403,
    },
    { request: new NextRequest(url), ids: ["invalid"], status: 400 },
    {
      request: new NextRequest(url + "?limit=1&limit=2"),
      ids: [],
      status: 400,
    },
    {
      request: new NextRequest(url + "?afterId=" + crypto.randomUUID()),
      ids: [],
      status: 400,
    },
    {
      request: new NextRequest(url + "?unexpected=value"),
      ids: [],
      status: 400,
    },
  ];
  for (const { request, ids, status } of requests) {
    const result = await complianceContext(request, "team", "audit", ids);
    expect(result.ok).toBe(false);
    if (result.ok) throw Error("Expected rejection");
    expect(result.response.status).toBe(status);
    expect(result.response.headers.get("cache-control")).toContain("no-store");
  }
});

test("export proxy streams bytes with private download headers", async () => {
  const digest = "a".repeat(64),
    name = 'attachment; filename="workspace.zip"';
  const stream = new Response(new Uint8Array([80, 75])).body;
  const response = await exportDownloadResponse({
    body: stream,
    contentLength: "2",
    contentType: "application/zip",
    contentDisposition: name,
    sha256: digest,
    versionNumber: null,
  });
  expect(response.body).toBe(stream);
  expect(Object.fromEntries(response.headers)).toEqual({
    "content-type": "application/zip",
    "content-disposition": name,
    "x-nech-sha256": digest,
    "accept-ranges": "none",
    "cache-control": "no-store, private",
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": "same-origin",
  });
});
