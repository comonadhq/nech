import { describe, expect, test } from "bun:test";
import {
  DEFAULT_WORKSPACE_ORIGINS,
  parseRichMessageBlocks,
  type MessageMentionDto,
} from "@nech/contracts";
import * as contractsIndex from "@nech/contracts";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  COLLAPSE_MAX_HEIGHT_PX,
  CollapsibleMessageBody,
  computeCollapseDisplay,
} from "../src/components/rich-message/collapsible-message-body";
import { MessageCardBody } from "../src/components/feed/message-block-renderer";
import { RichTextView } from "../src/components/rich-message/rich-text-view";
import {
  buildRichMessageView,
  createRichMessageBuilder,
  type RichMessageSurfaceInput,
} from "../src/lib/rich-message";
import type { WebConversationMessage } from "../src/lib/workspace-shell-model";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";
const CAROL_ID = "33333333-3333-4333-8333-333333333333";

const WORKSPACE_SURFACE: RichMessageSurfaceInput = {
  kind: "workspace",
  workspaceSlug: "alex",
  workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
  accessibleChannelSlugs: ["general", "nech"],
  linkMentions: true,
};

describe("rich message view builder and renderer", () => {
  test("[control:rich-text-mention-chips] shows chips for any unlinked stored mention including inline mentions inside link labels or code and skips linked mentions", () => {
    const bobMention: MessageMentionDto = {
      participantId: BOB_ID,
      displayName: "Bob",
      handle: "bob",
      source: "inline",
    };
    const mentions: readonly MessageMentionDto[] = [
      {
        participantId: ALICE_ID,
        displayName: "Alice",
        handle: "alice",
        source: "inline",
      },
      bobMention,
      {
        participantId: CAROL_ID,
        displayName: "Carol",
        handle: "carol",
        source: "explicit",
      },
    ];

    const view = buildRichMessageView({
      blocks: [
        { type: "text", text: "Hi @alice and [@bob](https://example.com)" },
      ],
      mentions,
      surface: WORKSPACE_SURFACE,
    });

    expect(view.unlinkedChips.map((m) => m.participantId)).toEqual([
      BOB_ID,
      CAROL_ID,
    ]);

    const linkedAll = buildRichMessageView({
      blocks: [{ type: "text", text: "Single @bob" }],
      mentions: [bobMention],
      surface: WORKSPACE_SURFACE,
    });
    expect(linkedAll.unlinkedChips).toEqual([]);
    const singleDoc = linkedAll.documents[0];
    if (singleDoc === null || singleDoc === undefined) {
      throw new Error("Expected parsed rich text document for single mention");
    }
    const html = renderToStaticMarkup(
      React.createElement(RichTextView, { document: singleDoc }),
    );
    expect(html).toContain('data-testid="mention-link"');
    expect(html).toContain(`href="/w/alex/agents?participantId=${BOB_ID}"`);
    expect(html).toContain(">@bob<");

    const approvalRequestMessage: WebConversationMessage = {
      status: "live",
      id: "88888888-8888-4888-8888-888888888888",
      conversationId: "55555555-5555-4555-8555-555555555555",
      senderParticipantId: ALICE_ID,
      senderDisplayName: "Alice",
      senderHandle: "alice",
      sequence: "2",
      postedAt: "2026-12-22T00:00:00Z",
      threadRootMessageId: null,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      kind: "approval_request",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      approvalId: null,
      correlationId: null,
      causationId: null,
      latestReply: null,
      mentions: [bobMention],
      blocks: [{ type: "text", text: "Please review @bob" }],
    };
    const approvalHtml = renderToStaticMarkup(
      React.createElement(MessageCardBody, {
        workspaceSlug: "alex",
        accessibleChannelSlugs: ["general"],
        viewerParticipantId: ALICE_ID,
        message: approvalRequestMessage,
        inThreadView: false,
        isRedacted: false,
      }),
    );
    expect(approvalHtml).toContain('data-testid="mention-chip"');
    expect(approvalHtml).toContain("@Bob");
  });

  test("[control:rich-message-render] renders headings as bold paragraphs, wraps tables in ScrollRegion with empty header td, shows deceptive host hints, and memoizes unchanged messages", () => {
    let parseCalls = 0;
    const memoizedBuilder = createRichMessageBuilder((inputs) => {
      parseCalls += 1;
      return parseRichMessageBlocks(inputs);
    });

    const blocks = [
      {
        type: "text",
        text: [
          "[PR] Update #nech",
          "",
          "# Section title",
          "",
          "[https://a.com/login](https://b.com/phish) and [аpple.com](https://аpple.com/in)",
          "",
          "|  | Name |",
          "| --- | ---: |",
          "| row1 |",
          "",
          "---",
          "",
          "```ts extra=visible",
          "const n = 1;",
          "```",
        ].join("\n"),
      },
    ];

    const first = memoizedBuilder({
      cacheId: "msg-1:0",
      blocks,
      mentions: [],
      surface: WORKSPACE_SURFACE,
    });
    const second = memoizedBuilder({
      cacheId: "msg-1:0",
      blocks: structuredClone(blocks),
      mentions: [],
      surface: WORKSPACE_SURFACE,
    });
    expect(parseCalls).toBe(1);
    expect(second).toBe(first);

    const afterMembershipChange = memoizedBuilder({
      cacheId: "msg-1:0",
      blocks: structuredClone(blocks),
      mentions: [],
      surface: {
        ...WORKSPACE_SURFACE,
        accessibleChannelSlugs: ["general"],
      },
    });
    expect(parseCalls).toBe(2);
    expect(afterMembershipChange).not.toBe(first);

    const doc = first.documents[0];
    if (doc === null || doc === undefined) {
      throw new Error("Expected parsed rich text document for render test");
    }

    const html = renderToStaticMarkup(
      React.createElement(RichTextView, { document: doc }),
    );
    expect(html).not.toMatch(/<h[1-6]\b/);
    expect(html).toContain('data-rich-heading="1"');
    expect(html).toContain('data-testid="status-tag"');
    expect(html).toContain("[PR]");
    expect(html).toContain('data-testid="channel-link"');
    expect(html).toContain('href="/w/alex/channels/nech"');
    expect(html).toMatch(
      /data-testid="channel-link"[^>]*class="[^"]*\bbreak-all\b/,
    );
    expect(html).not.toMatch(
      /data-testid="channel-link"[^>]*class="[^"]*\binline-flex\b/,
    );
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("(b.com)");
    expect(html).toContain("(xn--pple-43d.com)");
    expect(html).toContain('data-slot="scroll-area-viewport"');
    expect(html).toContain('role="region"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-orientation="horizontal"');
    expect(html).not.toMatch(/<hr\b/);
    expect(html).toContain(
      '<thead><tr class="border-b border-edge bg-surface-subtle"><td class="px-2.5 py-1.5 font-semibold text-ink text-left"></td><th scope="col" class="px-2.5 py-1.5 font-semibold text-ink text-right">Name</th></tr></thead>',
    );
    expect(html).toContain('colSpan="1"');
    expect(html).toContain("ts extra=visible");
    expect(html).toContain('aria-label="Copy ts extra=visible"');
    expect("isWorkflowStatusTag" in contractsIndex).toBe(false);
    expect("sanitizeLinkLabelText" in contractsIndex).toBe(false);
  });

  test("[control:rich-message-collapse] never clips on SSR or without ResizeObserver, keeps short bodies exact, and always pairs clipping with a toggle", () => {
    for (const enabled of [false, true]) {
      for (const canMeasure of [false, true]) {
        for (const measuredHeightPx of [
          0,
          COLLAPSE_MAX_HEIGHT_PX,
          COLLAPSE_MAX_HEIGHT_PX + 1,
          960,
        ]) {
          for (const expanded of [false, true]) {
            const state = computeCollapseDisplay({
              enabled,
              canMeasure,
              measuredHeightPx,
              expanded,
            });
            if (state.clipped) {
              expect(state.showToggle).toBe(true);
              expect(enabled).toBe(true);
              expect(canMeasure).toBe(true);
              expect(measuredHeightPx).toBeGreaterThan(COLLAPSE_MAX_HEIGHT_PX);
              expect(expanded).toBe(false);
            }
            if (
              enabled &&
              canMeasure &&
              measuredHeightPx > COLLAPSE_MAX_HEIGHT_PX
            ) {
              expect(state.showToggle).toBe(true);
              expect(state.clipped).toBe(!expanded);
            } else {
              expect(state.showToggle).toBe(false);
              expect(state.clipped).toBe(false);
            }
          }
        }
      }
    }

    const ssrHtml = renderToStaticMarkup(
      React.createElement(CollapsibleMessageBody, {
        enabled: true,
        bodyTestId: "message-body",
        contentSignature: "long",
        children: React.createElement("p", null, "Long content ".repeat(100)),
      }),
    );
    expect(ssrHtml).toContain('data-testid="message-body"');
    expect(ssrHtml).toContain('data-clipped="false"');
    expect(ssrHtml).not.toContain("max-height");
    expect(ssrHtml).not.toContain("message-collapse-toggle");

    const mixedMessage: WebConversationMessage = {
      status: "live",
      id: "44444444-4444-4444-8444-444444444444",
      conversationId: "55555555-5555-4555-8555-555555555555",
      senderParticipantId: ALICE_ID,
      senderDisplayName: "Alice",
      senderHandle: "alice",
      sequence: "1",
      postedAt: "2026-12-22T00:00:00Z",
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
      approvalId: null,
      correlationId: null,
      causationId: null,
      latestReply: null,
      mentions: [],
      blocks: [
        { type: "text", text: "Leading long paragraph" },
        {
          type: "artefact_ref",
          artefactId: "66666666-6666-4666-8666-666666666666",
          versionId: "77777777-7777-4777-8777-777777777777",
          versionNumber: 1,
          filename: "spec.pdf",
          detectedMimeType: "application/pdf",
          sizeBytes: 1024,
          sha256: "a".repeat(64),
        },
        { type: "text", text: "Trailing long paragraph" },
      ],
    };
    const mixedFeedHtml = renderToStaticMarkup(
      React.createElement(MessageCardBody, {
        workspaceSlug: "alex",
        accessibleChannelSlugs: ["general"],
        viewerParticipantId: ALICE_ID,
        message: mixedMessage,
        inThreadView: false,
        isRedacted: false,
      }),
    );
    const runWrappers = Array.from(
      mixedFeedHtml.matchAll(
        /data-testid="collapsible-message-run"><div [^>]*data-testid="message-body"/g,
      ),
    );
    expect(runWrappers).toHaveLength(2);
    expect(
      Array.from(mixedFeedHtml.matchAll(/data-testid="message-body"/g)),
    ).toHaveLength(2);
    expect(mixedFeedHtml).toContain("spec.pdf");

    const mentionChipHtml = renderToStaticMarkup(
      React.createElement(MessageCardBody, {
        workspaceSlug: "alex",
        accessibleChannelSlugs: ["general"],
        viewerParticipantId: ALICE_ID,
        message: {
          ...mixedMessage,
          id: "88888888-8888-4888-8888-888888888888",
          blocks: [{ type: "text", text: "See [@bob](https://example.com)" }],
          mentions: [
            {
              participantId: BOB_ID,
              displayName:
                "Cloud Infrastructure Operations and Incident Response",
              handle: "bob",
              source: "inline",
            },
          ],
        },
        inThreadView: false,
        isRedacted: false,
      }),
    );
    expect(mentionChipHtml).toContain(
      "@Cloud Infrastructure Operations and Incident Response",
    );
    expect(mentionChipHtml).toMatch(
      /class="[^"]*\bmax-w-full\b[^"]*\bwhitespace-normal\b[^"]*\bbreak-words\b[^"]*"[^>]*data-testid="mention-chip"/,
    );
    expect(mentionChipHtml).not.toMatch(
      /class="[^"]*\b(?:whitespace-nowrap|shrink-0)\b[^"]*"[^>]*data-testid="mention-chip"/,
    );
  });

  test("[control:sh-inline-icons] renders bundled link site icons and agent mention icons on member surfaces while masking guest surfaces to generic icons", () => {
    const view = buildRichMessageView({
      blocks: [
        {
          type: "text",
          text: "Compare https://t3.codes/ https://cohere.com/ https://resend.com/ https://example.org/ mailto:hi@example.org with @bob and `https://github.com/`",
        },
      ],
      mentions: [
        {
          participantId: BOB_ID,
          displayName: "Claude Helper",
          handle: "bob",
          source: "inline",
        },
        {
          participantId: CAROL_ID,
          displayName: "Codex Reviewer",
          handle: "carol",
          source: "explicit",
        },
      ],
      surface: WORKSPACE_SURFACE,
    });
    const doc = view.documents[0];
    if (doc === null || doc === undefined) {
      throw new Error("Expected parsed document");
    }

    const participantsById = new Map([
      [BOB_ID, { kind: "agent" as const, primaryProvider: "claude-code" }],
      [CAROL_ID, { kind: "agent" as const, primaryProvider: "codex" }],
      [ALICE_ID, { kind: "human" as const, primaryProvider: null }],
    ]);
    const memberHtml = renderToStaticMarkup(
      React.createElement(RichTextView, {
        document: doc,
        surface: "member",
        participantsById,
      }),
    );
    expect(memberHtml).toContain('data-link-icon="t3-code"');
    expect(memberHtml).toContain('data-link-icon="cohere"');
    expect(memberHtml).toContain('data-link-icon="resend"');
    expect(memberHtml).toContain('data-link-icon="globe"');
    expect(memberHtml).toContain('data-link-icon="mail"');
    expect(memberHtml).not.toContain('data-link-icon="github"');
    expect(memberHtml).toContain('data-harness-icon="claude-code"');
    expect(memberHtml).not.toMatch(/<title\b|<text\b/i);

    const chipBodyHtml = renderToStaticMarkup(
      React.createElement(MessageCardBody, {
        workspaceSlug: "alex",
        accessibleChannelSlugs: ["general"],
        viewerParticipantId: ALICE_ID,
        participants: [
          {
            participantId: BOB_ID,
            handle: "bob",
            displayName: "Claude Helper",
            kind: "agent",
            role: "member",
            primaryProvider: "claude-code",
          },
          {
            participantId: CAROL_ID,
            handle: "carol",
            displayName: "Codex Reviewer",
            kind: "agent",
            role: "member",
            primaryProvider: "codex",
          },
        ],
        message: {
          status: "live",
          id: "99999999-9999-4999-8999-999999999999",
          conversationId: "55555555-5555-4555-8555-555555555555",
          senderParticipantId: ALICE_ID,
          senderDisplayName: "Alice",
          senderHandle: "alice",
          sequence: "4",
          postedAt: "2026-12-23T09:00:00Z",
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
          latestReply: null,
          blocks: [{ type: "text", text: "Loop in @bob" }],
          mentions: [
            {
              participantId: BOB_ID,
              displayName: "Claude Helper",
              handle: "bob",
              source: "inline",
            },
            {
              participantId: CAROL_ID,
              displayName: "Codex Reviewer",
              handle: "carol",
              source: "explicit",
            },
          ],
        },
        inThreadView: false,
        isRedacted: false,
      }),
    );
    expect(chipBodyHtml).toContain('data-harness-icon="claude-code"');
    expect(chipBodyHtml).toContain('data-harness-icon="codex"');

    const guestHtml = renderToStaticMarkup(
      React.createElement(RichTextView, {
        document: doc,
        surface: "guest",
        participantsById,
      }),
    );
    expect(guestHtml).toContain('data-link-icon="globe"');
    expect(guestHtml).toContain('data-link-icon="mail"');
    expect(guestHtml).not.toContain('data-link-icon="t3-code"');
    expect(guestHtml).not.toContain('data-link-icon="cohere"');
    expect(guestHtml).not.toContain('data-link-icon="resend"');
    expect(guestHtml).not.toContain("data-harness-icon=");
  });

  test("[control:ce-smart-links-and-mentions] formats bare URLs as host-safe smart pills with brand icons, preserves deceptive host hints, tints mentions, and masks guest surfaces", () => {
    const view = buildRichMessageView({
      blocks: [
        {
          type: "text",
          text: [
            "PR https://github.com/comonadhq/nech/pull/64",
            "MR https://gitlab.com/group/sub/proj/-/merge_requests/12",
            "Task https://linear.app/nech/issue/NECH-42/avatars",
            "Local http://localhost:3700/status",
            "[Release notes](https://github.com/comonadhq/nech/pull/64)",
            "[https://github.com/a/b/pull/1](https://github.com/a/b/pull/1)",
            "[https://a.com/login](https://b.com/phish)",
            "Ping @bob",
          ].join(" "),
        },
      ],
      mentions: [
        {
          participantId: BOB_ID,
          displayName: "Claude Helper",
          handle: "bob",
          source: "inline",
        },
      ],
      surface: WORKSPACE_SURFACE,
    });
    const doc = view.documents[0];
    if (doc === null || doc === undefined) {
      throw new Error("Expected parsed document");
    }

    const participantsById = new Map([
      [BOB_ID, { kind: "agent" as const, primaryProvider: "claude-code" }],
    ]);
    const memberHtml = renderToStaticMarkup(
      React.createElement(RichTextView, {
        document: doc,
        surface: "member",
        participantsById,
      }),
    );
    expect(memberHtml).toContain('data-smart-link="github_pr"');
    expect(memberHtml).toContain("github.com/comonadhq/nech#64");
    expect(memberHtml).toContain('data-smart-link="gitlab_mr"');
    expect(memberHtml).toContain("gitlab.com/group/sub/proj!12");
    expect(memberHtml).toContain('data-smart-link="linear_issue"');
    expect(memberHtml).toContain("linear.app/NECH-42");
    expect(memberHtml).toContain("http://localhost:3700/status");
    expect(memberHtml).toContain(">Release notes<");
    expect(memberHtml).toContain(">https://github.com/a/b/pull/1<");
    expect(memberHtml).not.toContain("github.com/a/b#1");
    expect(memberHtml).toContain(">https://a.com/login<");
    expect(memberHtml).toContain('data-testid="link-host-hint"');
    expect(memberHtml).toContain(">(b.com)<");
    expect(memberHtml).toContain('data-color-mode="brand"');
    expect(memberHtml).toContain('data-testid="mention-link"');
    expect(memberHtml).toContain("bg-accent-subtle");
    expect(memberHtml).toContain('data-harness-icon="claude-code"');

    const guestHtml = renderToStaticMarkup(
      React.createElement(RichTextView, {
        document: doc,
        surface: "guest",
        participantsById,
      }),
    );
    expect(guestHtml).toContain('data-link-icon="globe"');
    expect(guestHtml).toContain('data-color-mode="monochrome"');
    expect(guestHtml).not.toContain('data-color-mode="brand"');
    expect(guestHtml).not.toContain('data-link-icon="github"');
    expect(guestHtml).not.toContain('data-link-icon="gitlab"');
    expect(guestHtml).not.toContain('data-link-icon="linear"');
    expect(guestHtml).not.toContain("data-harness-icon=");
    expect(guestHtml).not.toContain("style=");
  });
});
