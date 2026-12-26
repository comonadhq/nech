import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Effect, Exit, Schema } from "effect";
import {
  parseArtefactId,
  parseArtefactVersionId,
  parseConversationId,
  parseKnowledgeRequestId,
  parseMessageId,
  parseParticipantId,
} from "@nech/auth";
import {
  AnswerKnowledgeInputSchema,
  decodeKnowledgeListCursor,
  encodeKnowledgeListCursor,
  isKnowledgeOverdue,
  isKnowledgeTerminal,
  isValidKnowledgeSourceUrl,
  KNOWLEDGE_ACTOR_ROLE_VALUES,
  KNOWLEDGE_STATUS_VALUES,
  KNOWLEDGE_TRANSITION_ACTION_VALUES,
  KNOWLEDGE_WITHHELD_OUTCOMES,
  MAX_KNOWLEDGE_AS_OF_FUTURE_SKEW_MS,
  MAX_KNOWLEDGE_TTL_SECONDS,
  MIN_KNOWLEDGE_TTL_SECONDS,
  nextKnowledgeState,
  parseAnswerKnowledgeCommand,
  parseAskKnowledgeCommand,
  parseCancelKnowledgeRequestCommand,
  parseGetKnowledgeRequestQuery,
  parseListKnowledgeRequestsQuery,
  redactKnowledgeSources,
} from "../src";

describe("B14 Knowledge Requests & Responses domain rules", () => {
  test("[control:b14-knowledge-state-domain] enforces exact 3 open transitions and terminal absorption", () => {
    const allowed: string[] = [];
    for (const fromStatus of KNOWLEDGE_STATUS_VALUES) {
      for (const action of KNOWLEDGE_TRANSITION_ACTION_VALUES) {
        for (const actorRole of KNOWLEDGE_ACTOR_ROLE_VALUES) {
          const verdict = nextKnowledgeState({
            fromStatus,
            action,
            actorRole,
          });
          if (verdict.allowed) {
            expect(isKnowledgeTerminal(fromStatus)).toBe(false);
            allowed.push(
              `${fromStatus}:${action}:${actorRole}->${verdict.toStatus}:${String(verdict.messageKind)}`,
            );
          } else if (isKnowledgeTerminal(fromStatus)) {
            expect(
              verdict.errorCode === "invalid_transition" ||
                verdict.errorCode === "forbidden_actor",
            ).toBe(true);
          }
        }
      }
    }
    expect(allowed).toEqual([
      "open:answer:recipient->responded:knowledge_response",
      "open:cancel:requester->cancelled:knowledge_request",
      "open:expire:system->expired:null",
    ]);

    const now = new Date("2026-12-14T12:00:00.000Z");
    const past = new Date("2026-12-14T11:59:59.000Z");
    const future = new Date("2026-12-14T12:00:01.000Z");
    for (const status of KNOWLEDGE_STATUS_VALUES) {
      expect(isKnowledgeOverdue(status, past, now)).toBe(status === "open");
      expect(isKnowledgeOverdue(status, future, now)).toBe(false);
    }
  });

  test("[control:b14-redaction-precedence] enforces access_lost ahead of deleted, revoked, and quarantined with zero leaked identifiers", () => {
    const msgId = parseMessageId(randomUUID());
    const convId = parseConversationId(randomUUID());
    const senderId = parseParticipantId(randomUUID());
    const artId = parseArtefactId(randomUUID());
    const verId = parseArtefactVersionId(randomUUID());
    expect(msgId.ok && convId.ok && senderId.ok && artId.ok && verId.ok).toBe(
      true,
    );
    if (!msgId.ok || !convId.ok || !senderId.ok || !artId.ok || !verId.ok) {
      return;
    }

    const postedAt = new Date("2026-12-14T10:00:00.000Z");
    const views = redactKnowledgeSources([
      {
        kind: "message",
        index: 0,
        hasAccess: false,
        defect: "deleted",
        visible: {
          messageId: msgId.value,
          conversationId: convId.value,
          senderParticipantId: senderId.value,
          postedAt,
        },
      },
      {
        kind: "artefact_version",
        index: 1,
        hasAccess: false,
        defect: "revoked",
        visible: {
          artefactId: artId.value,
          artefactVersionId: verId.value,
          versionNumber: 1,
          conversationId: convId.value,
          filename: "secret.pdf",
          detectedMimeType: "application/pdf",
          sizeBytes: 128,
          sha256: "a".repeat(64),
        },
      },
      {
        kind: "artefact_version",
        index: 2,
        hasAccess: false,
        defect: "quarantined",
        visible: null,
      },
      {
        kind: "message",
        index: 3,
        hasAccess: true,
        defect: "deleted",
        visible: null,
      },
      {
        kind: "artefact_version",
        index: 4,
        hasAccess: true,
        defect: "quarantined",
        visible: null,
      },
      {
        kind: "message",
        index: 5,
        hasAccess: true,
        defect: null,
        visible: {
          messageId: msgId.value,
          conversationId: convId.value,
          senderParticipantId: senderId.value,
          postedAt,
        },
      },
      {
        kind: "artefact_version",
        index: 6,
        hasAccess: true,
        defect: null,
        visible: {
          artefactId: artId.value,
          artefactVersionId: verId.value,
          versionNumber: 2,
          conversationId: convId.value,
          filename: "public.txt",
          detectedMimeType: "text/plain",
          sizeBytes: 42,
          sha256: "b".repeat(64),
        },
      },
      {
        kind: "url",
        index: 7,
        url: "https://docs.example.com/spec",
      },
    ]);

    expect(views[0]).toEqual({
      index: 0,
      redacted: true,
      reason: "access_lost",
    });
    expect(views[1]).toEqual({
      index: 1,
      redacted: true,
      reason: "access_lost",
    });
    expect(views[2]).toEqual({
      index: 2,
      redacted: true,
      reason: "access_lost",
    });
    expect(views[3]).toEqual({ index: 3, redacted: true, reason: "deleted" });
    expect(views[4]).toEqual({
      index: 4,
      redacted: true,
      reason: "quarantined",
    });
    expect(views[5]).toEqual({
      index: 5,
      redacted: false,
      kind: "message",
      messageId: msgId.value,
      conversationId: convId.value,
      senderParticipantId: senderId.value,
      postedAt: postedAt.toISOString(),
    });
    expect(views[6]).toEqual({
      index: 6,
      redacted: false,
      kind: "artefact_version",
      artefactId: artId.value,
      artefactVersionId: verId.value,
      versionNumber: 2,
      conversationId: convId.value,
      filename: "public.txt",
      detectedMimeType: "text/plain",
      sizeBytes: 42,
      sha256: "b".repeat(64),
    });
    expect(views[7]).toEqual({
      index: 7,
      redacted: false,
      kind: "url",
      url: "https://docs.example.com/spec",
      verified: false,
    });
    for (const redactedIdx of [0, 1, 2]) {
      const entry = views[redactedIdx];
      expect(entry).toBeDefined();
      if (entry !== undefined) {
        expect(Object.keys(entry).sort()).toEqual([
          "index",
          "reason",
          "redacted",
        ]);
      }
    }
  });

  test("[control:b14-withheld-zero-content] rejects any content fields on withheld outcomes and validates URL sources", () => {
    const krId = randomUUID();
    for (const outcome of KNOWLEDGE_WITHHELD_OUTCOMES) {
      const clean = Schema.decodeUnknownExit(AnswerKnowledgeInputSchema)(
        {
          knowledgeRequestId: krId,
          outcome,
          idempotencyKey: `k-${outcome}`,
        },
        { onExcessProperty: "error" },
      );
      expect(Exit.isSuccess(clean)).toBe(true);

      for (const forbiddenExtra of [
        { answer: "leak" },
        { note: "leak note" },
        { sources: [{ kind: "url", url: "https://example.com/a" }] },
        { uncertainties: ["uncertain"] },
        { asOfAt: "2026-12-14T10:00:00.000Z" },
      ]) {
        const rejected = Schema.decodeUnknownExit(AnswerKnowledgeInputSchema)(
          {
            knowledgeRequestId: krId,
            outcome,
            idempotencyKey: `k-${outcome}-bad`,
            ...forbiddenExtra,
          },
          { onExcessProperty: "error" },
        );
        expect(Exit.isFailure(rejected)).toBe(true);
      }
    }

    expect(isValidKnowledgeSourceUrl("https://docs.example.com/a?x=1")).toBe(
      true,
    );
    for (const badUrl of [
      "http://example.com/a",
      "https://user:pass@example.com/a",
      "https://example.com/a\nb",
      "javascript:alert(1)",
      "https://",
    ]) {
      expect(isValidKnowledgeSourceUrl(badUrl)).toBe(false);
    }
  });

  test("validates microsecond knowledge list cursors and command parsers", () => {
    const krId = parseKnowledgeRequestId(randomUUID());
    const reqP = parseParticipantId(randomUUID());
    const recP = parseParticipantId(randomUUID());
    expect(krId.ok && reqP.ok && recP.ok).toBe(true);
    if (!krId.ok || !reqP.ok || !recP.ok) return;

    const ts = "2026-12-14T08:15:30.123456Z";
    const encoded = encodeKnowledgeListCursor({
      createdAt: ts,
      id: krId.value,
    });
    expect(decodeKnowledgeListCursor(encoded)).toEqual({
      ok: true,
      value: { createdAt: ts, id: krId.value },
    });
    expect(decodeKnowledgeListCursor("not-base64!").ok).toBe(false);
    expect(
      decodeKnowledgeListCursor(
        Buffer.from(
          JSON.stringify({ createdAt: "2026-02-30T00:00:00Z", id: krId.value }),
          "utf8",
        ).toString("base64url"),
      ).ok,
    ).toBe(false);

    const askCmd = Effect.runSync(
      parseAskKnowledgeCommand(
        {
          conversationId: randomUUID(),
          recipientParticipantId: recP.value,
          question: "  What is the deploy window?  ",
          purpose: "  Release prep  ",
          domains: ["Infra", "release", "infra"],
          expiresInSeconds: MIN_KNOWLEDGE_TTL_SECONDS,
          idempotencyKey: "ask-1",
        },
        reqP.value,
      ),
    );
    expect(askCmd.domains).toEqual(["infra", "release"]);
    expect(askCmd.sourcesRequested).toBe(true);
    expect(askCmd.followUpAllowed).toBe(true);
    expect(askCmd.persistencePreference).toBe("thread");

    const selfAsk = Effect.runSyncExit(
      parseAskKnowledgeCommand(
        {
          conversationId: randomUUID(),
          recipientParticipantId: reqP.value,
          question: "Self ask?",
          purpose: "Invalid",
          idempotencyKey: "ask-self",
        },
        reqP.value,
      ),
    );
    expect(Exit.isFailure(selfAsk)).toBe(true);

    const overTtl = Effect.runSyncExit(
      parseAskKnowledgeCommand({
        conversationId: randomUUID(),
        recipientParticipantId: recP.value,
        question: "Too long TTL",
        purpose: "Test",
        expiresInSeconds: MAX_KNOWLEDGE_TTL_SECONDS + 1,
        idempotencyKey: "ask-ttl",
      }),
    );
    expect(Exit.isFailure(overTtl)).toBe(true);

    const now = new Date("2026-12-14T12:00:00.000Z");
    const validAnswer = Effect.runSync(
      parseAnswerKnowledgeCommand(
        {
          knowledgeRequestId: krId.value,
          outcome: "answered",
          answer: "  Deploy window is 14:00 UTC.  ",
          note: "  Confirmed with SRE.  ",
          sources: [
            { kind: "message", messageId: randomUUID().toUpperCase() },
            { kind: "url", url: "https://status.example.com/window" },
          ],
          uncertainties: ["  Depends on freeze lift.  "],
          asOfAt: new Date(
            now.getTime() + MAX_KNOWLEDGE_AS_OF_FUTURE_SKEW_MS,
          ).toISOString(),
          idempotencyKey: "ans-1",
        },
        now,
      ),
    );
    expect(validAnswer.answer).toBe("Deploy window is 14:00 UTC.");
    expect(validAnswer.note).toBe("Confirmed with SRE.");
    expect(validAnswer.sources.length).toBe(2);
    expect(validAnswer.uncertainties).toEqual(["Depends on freeze lift."]);

    const futureSkewExceeded = Effect.runSyncExit(
      parseAnswerKnowledgeCommand(
        {
          knowledgeRequestId: krId.value,
          outcome: "partial",
          answer: "Too far ahead",
          asOfAt: new Date(
            now.getTime() + MAX_KNOWLEDGE_AS_OF_FUTURE_SKEW_MS + 1000,
          ).toISOString(),
          idempotencyKey: "ans-future",
        },
        now,
      ),
    );
    expect(Exit.isFailure(futureSkewExceeded)).toBe(true);

    const listQ = Effect.runSync(
      parseListKnowledgeRequestsQuery({
        role: "recipient",
        status: "open",
        cursor: encoded,
        limit: 25,
      }),
    );
    expect(listQ.role).toBe("recipient");
    expect(listQ.status).toBe("open");
    expect(listQ.limit).toBe(25);

    const getQ = Effect.runSync(
      parseGetKnowledgeRequestQuery({ knowledgeRequestId: krId.value }),
    );
    expect(getQ.knowledgeRequestId).toBe(krId.value);

    const cancelCmd = Effect.runSync(
      parseCancelKnowledgeRequestCommand({ knowledgeRequestId: krId.value }),
    );
    expect(cancelCmd.knowledgeRequestId).toBe(krId.value);
  });
});
