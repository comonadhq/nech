import { expect, test } from "bun:test";
import { STILL_READING } from "./still-reading";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalContent } from "../src/components/approval-card";
import { MessageFeed } from "../src/components/message-feed";
import {
  WorkspaceChromeProvider,
  type WorkspaceChromeValue,
} from "../src/components/workspace-chrome";
import {
  parseConversationMessage,
  type WorkspaceShellView,
} from "../src/lib/workspace-shell-model";
import { describeApprovalText } from "../src/lib/approval-text";
import { NOTHING_SHOWN } from "../src/lib/decision-guard";
import * as model from "../src/lib/approvals-model";
import { renderPage } from "./render-page";
const approvalId = crypto.randomUUID();
const dto = {
  approvalId,
  conversationId: crypto.randomUUID(),
  action: "publish",
  parametersSha256: "digest",
  reason: "reason",
  consequences: "visible",
  expiresAt: "later",
  requesterParticipantId: "author",
  requiredApproverParticipantId: "reviewer",
  artefactSha256: null,
  artefactVersionId: null,
  requestId: null,
  handoffId: null,
  createdAt: "now",
  consumedAt: null,
  terminalAt: null,
  decidedAt: null,
  parameters: {},
};
const message = {
  id: crypto.randomUUID(),
  conversationId: dto.conversationId,
  senderParticipantId: crypto.randomUUID(),
  senderDisplayName: "Bob",
  senderHandle: "bob",
  status: "live",
  sequence: "2",
  postedAt: "2026-12-07T07:00:00.000Z",
  threadRootMessageId: null,
  broadcastToChannel: false,
  replyCount: 0,
  latestReplyAt: null,
  latestReply: null,
  revisionCount: 0,
  editedAt: null,
  deletedAt: null,
  requestId: null,
  causationId: null,
  blocks: [{ type: "text", text: "Review" }],
  mentions: [],
};
test("[control:b21-web-approval-model] only current visible approvals expose controls", () => {
  const cards = model.statuses.map((status) =>
    model.toApprovalCard({ ...dto, status }, 1),
  );
  for (const card of cards) {
    const open =
      card.status === "pending" || card.status === "clarification_requested";
    for (const viewer of ["reviewer", "author", "other"]) {
      const approve = viewer === "reviewer" && open;
      expect(model.approvalControls(card, viewer)).toEqual({
        approve,
        decline: approve,
        requestClarification: approve && card.status === "pending",
        cancel: viewer === "author" && open,
      });
    }
  }
  expect(
    model.approvalsForTab(cards, "awaiting", "reviewer").map((c) => c.status),
  ).toEqual(["pending", "clarification_requested"]);
  expect(model.approvalsForTab(cards, "requested", "author")).toEqual(cards);
  expect(model.approvalsForTab(cards, "all", "other")).toEqual(cards);
  const card = model.toApprovalCard({ ...dto, status: "pending" }, 1);
  const loaded = model.applyApprovalSnapshot(undefined, card);
  const newer = model.applyApprovalSnapshot(loaded, {
    ...card,
    loadedSeq: 3,
    status: "approved",
  });
  expect(model.applyApprovalSnapshot(newer, card)).toBe(newer);
  expect(
    model.applyApprovalReadFailure(newer, {
      loadedSeq: 2,
      reason: "forbidden",
    }),
  ).toBe(newer);
  const calls: string[] = [];
  for (const kind of ["approval_request", "approval_response"]) {
    expect(
      parseConversationMessage({ ...message, kind, correlationId: approvalId }),
    ).toMatchObject({ kind, approvalId });
    for (const raw of [
      { ...message, kind },
      { ...message, kind, correlationId: null },
      {
        ...message,
        kind: "message",
        status: "deleted",
        blocks: [],
        deletedAt: message.postedAt,
        correlationId: null,
      },
    ]) {
      const parsed = parseConversationMessage(raw);
      expect(parsed?.approvalId).toBeNull();
      if (parsed?.approvalId) calls.push("get");
    }
    for (const viewer of ["reviewer", "author"])
      for (const source of ["feed", "drawer"]) {
        const render = (view: model.ApprovalCardView) =>
          renderToStaticMarkup(
            createElement(ApprovalContent, {
              view,
              text:
                view.kind === "loaded"
                  ? describeApprovalText(view.card)
                  : undefined,
              viewer,
              nameOf: (id) => id,
              nowMs: 0,
              workspaceSlug: "acme",
              place: "page",
              talk: null,
              threadHref: null,
              guard: NOTHING_SHOWN,
              draft: model.createDecisionDraft(approvalId),
              hasReadFailed: false,
              isClosed: false,
              isReadOnly: false,
              requesterPlace: "here",
              canAsk: true,
              onOpenText: () => {},
              onMoveText: () => {},
              setNote: () => {},
              decide: (decision) => calls.push(source + decision),
              sendAgain: () => {},
              cancel: () => {},
              load: () => calls.push("get"),
            }),
          );
        expect(render(loaded)).toContain(
          viewer === "author" ? "Cancel" : "Approve",
        );
        for (const [status, code] of [
          [403, "FORBIDDEN"],
          [404, "NOT_FOUND"],
          [409, "APPROVAL_UNAVAILABLE"],
        ] as const) {
          const failure = model.classifyDecisionResponse(status, {
            error: { code },
          });
          if (failure.kind !== "forbidden" && failure.kind !== "unavailable")
            throw Error("Expected access loss");
          const gone = model.applyApprovalReadFailure(loaded, {
            loadedSeq: 2,
            reason: failure.kind,
          });
          expect(gone).toEqual({
            kind: "unavailable",
            loadedSeq: 2,
            reason: failure.kind,
          });
          expect(model.applyApprovalSnapshot(gone, card)).toBe(gone);
          expect(model.approvalViewControls(gone, viewer)).toEqual({
            approve: false,
            decline: false,
            cancel: false,
            requestClarification: false,
          });
          expect(render(gone)).toBe(
            "<p>This Approval is no longer available.</p>",
          );
        }
      }
  }
  expect(calls).toEqual([]);
});
test("[control:b05-removed-is-not-approved] an Approval with removed content shows no Approve button, and it can still be declined", () => {
  const removed = "[redacted]";
  const card = model.toApprovalCard(
    { ...dto, status: "pending", reason: removed, consequences: removed },
    1,
  );
  const html = renderToStaticMarkup(
    createElement(ApprovalContent, {
      view: { kind: "loaded", card },
      text: describeApprovalText(card),
      viewer: "reviewer",
      nameOf: (id) => id,
      nowMs: 0,
      workspaceSlug: "acme",
      place: "page",
      talk: null,
      threadHref: null,
      guard: NOTHING_SHOWN,
      draft: model.createDecisionDraft(approvalId),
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
  expect(html).toContain("The content of this Approval was removed.");
  expect(html).toContain('data-decision="decline"');
  expect(html).not.toContain('data-decision="approve"');
  expect(html).not.toContain("You approve exactly this");
});
test("[control:b21-web-decision-key] ambiguous retries retain every signature until settlement", () => {
  const a = { approvalId, decision: "approve", note: null } as const;
  const first = model.resolveDecisionKey(
    { approvalId, keys: new Map() },
    a,
    "first",
  );
  const second = model.resolveDecisionKey(
    first,
    { ...a, decision: "decline" },
    "second",
  );
  expect(model.resolveDecisionKey(second, a, "third")).toBe(second);
  expect(second.keys.get(model.decisionSignature(a))).toBe("first");
  for (const status of [null, 408, 429, 500, 503]) {
    const result = model.classifyDecisionResponse(status, null);
    expect(result).toEqual({ kind: "ambiguous", status });
    expect(model.settleDecisionKeys(second, result)).toBe(second);
  }
  for (const [status, body, kind] of [
    [
      200,
      { approvalId, messageId: "m", status: "approved", replayed: true },
      "applied",
    ],
    [409, { code: "APPROVAL_STALE" }, "stale"],
    [403, {}, "forbidden"],
    [404, {}, "unavailable"],
    [400, {}, "invalid"],
    [409, { code: "IDEMPOTENCY_CONFLICT" }, "invalid"],
  ] as const) {
    const result = model.classifyDecisionResponse(status, body);
    expect(result.kind).toBe(kind);
    expect(model.settleDecisionKeys(second, result).keys.size).toBe(0);
  }
});

test("approval_response renders decision note blocks alongside the Approval Card", () => {
  const responseMessage = parseConversationMessage({
    ...message,
    kind: "approval_response",
    correlationId: approvalId,
    blocks: [{ type: "text", text: "Attach staging SHA-256 before deploy." }],
  });
  if (!responseMessage) throw Error("Expected parsed approval_response");
  const view: WorkspaceShellView = {
    workspace: { id: crypto.randomUUID(), slug: "acme", name: "Acme" },
    viewer: {
      participantId: crypto.randomUUID(),
      kind: "human",
      role: "member",
      displayName: "Ada",
      handle: "ada",
      description: null,
      capabilities: [],
      knowledgeDomains: [],
      profileRevision: 1,
      canSend: true,
      canCreateChannel: true,
      canCreateDm: true,
      canManageWorkspace: false,
    },
    channels: [],
    discoverableChannels: [],
    directMessages: [],
    participants: [],
    activeChannel: null,
    activeConversation: null,
    memberships: [],
    messages: [responseMessage],
    nextBeforeSequence: null,
  };
  const chrome: WorkspaceChromeValue = {
    status: "ready",
    workspaceSlug: "acme",
    viewer: view.viewer,
    workspace: view.workspace,
    sidebar: view,
    viewerRole: "member",
    realtimeStatus: "connected",
    refreshSidebar: async () => {},
    listeners: new Set(),
  };
  const html = renderPage(
    createElement(
      WorkspaceChromeProvider,
      { value: chrome },
      createElement(MessageFeed, {
        reading: STILL_READING,
        workspaceSlug: "acme",
        view,
        activeLabel: "#general",
        members: [],
        onOpenThread: () => {},
        onOpenRevisions: () => {},
        onMutated: async () => {},
      }),
    ),
  );
  expect(html).toContain("Attach staging SHA-256 before deploy.");
  expect(html).toContain("Loading approval");
});

test("collectPaginatedApprovals drains subsequent pages before tab filtering and preserves residual cursors", async () => {
  const pageOne = Array.from({ length: 50 }, () => ({
    ...dto,
    approvalId: crypto.randomUUID(),
    status: "pending" as const,
    requiredApproverParticipantId: "other-approver",
  }));
  const awaitingId = crypto.randomUUID();
  const pageTwo = [
    {
      ...dto,
      approvalId: awaitingId,
      status: "pending" as const,
      requiredApproverParticipantId: "reviewer",
    },
  ];
  const cursors: (string | undefined)[] = [];
  const drained = await model.collectPaginatedApprovals(async (cursor) => {
    cursors.push(cursor);
    if (cursor === undefined)
      return { ok: true, data: { items: pageOne, nextCursor: "cursor-2" } };
    return { ok: true, data: { items: pageTwo, nextCursor: null } };
  });
  expect(cursors).toEqual([undefined, "cursor-2"]);
  if (!drained.ok) throw Error("Expected paginated approvals");
  expect(drained.nextCursor).toBeNull();
  const cards = drained.items.map((row) => model.toApprovalCard(row, 0));
  expect(
    model
      .approvalsForTab(cards, "awaiting", "reviewer")
      .map((c) => c.approvalId),
  ).toEqual([awaitingId]);

  const capped = await model.collectPaginatedApprovals(
    async (cursor) => ({
      ok: true,
      data: {
        items: [{ ...dto, approvalId: crypto.randomUUID(), status: "pending" }],
        nextCursor: cursor === undefined ? "c2" : "c3",
      },
    }),
    1,
  );
  if (!capped.ok) throw Error("Expected capped page");
  expect(capped.nextCursor).toBe("c2");

  const merged = model.mergeApprovalCards(
    [
      model.toApprovalCard(
        { ...dto, approvalId: awaitingId, status: "pending" },
        1,
      ),
    ],
    [
      model.toApprovalCard(
        { ...dto, approvalId: awaitingId, status: "approved" },
        2,
      ),
      model.toApprovalCard(
        { ...dto, approvalId: crypto.randomUUID(), status: "pending" },
        1,
      ),
    ],
  );
  expect(merged).toHaveLength(2);
  expect(merged[0]?.status).toBe("approved");
});
