import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { computeSha256Hex, parseHandoffId } from "@nech/auth";
import { Effect, Exit, Schema } from "effect";
import {
  buildDeterministicHandoffZip,
  buildHandoffArchivePath,
  CreateHandoffInputSchema,
  createDeterministicZip,
  decodeHandoffListCursor,
  encodeHandoffListCursor,
  evaluateHandoffItemVisibility,
  HANDOFF_ACTOR_ROLE_VALUES,
  HANDOFF_PARTICIPANT_ACTION_VALUES,
  HANDOFF_SCHEMA_VERSION,
  HANDOFF_STATUS_VALUES,
  HandoffManifestSchema,
  nextHandoffState,
  parseCreateHandoffCommand,
  parseTransitionHandoffCommand,
  readDeterministicZip,
  sanitizeZipFilename,
  validateZipEntryPath,
  type HandoffManifest,
  type HandoffStatus,
} from "../src";

describe("B13 Handoff state machine, redaction precedence, and deterministic ZIP codec", () => {
  test("[control:b13-state-machine] verifies all 147 (status, action, role) triples match exact 7-state rules and absorbing terminals", () => {
    const legal = new Map<string, HandoffStatus>([
      ["open:accept:recipient", "accepted"],
      ["open:ask_clarification:recipient", "needs_clarification"],
      ["open:return_result:recipient", "returned"],
      ["open:decline:recipient", "declined"],
      ["open:cancel:sender", "cancelled"],
      ["open:cancel:admin", "cancelled"],
      ["accepted:ask_clarification:recipient", "needs_clarification"],
      ["accepted:return_result:recipient", "returned"],
      ["accepted:decline:recipient", "declined"],
      ["accepted:cancel:sender", "cancelled"],
      ["accepted:cancel:admin", "cancelled"],
      ["needs_clarification:provide_clarification:sender", "accepted"],
      ["needs_clarification:return_result:recipient", "returned"],
      ["needs_clarification:decline:recipient", "declined"],
      ["needs_clarification:cancel:sender", "cancelled"],
      ["needs_clarification:cancel:admin", "cancelled"],
      ["returned:complete:sender", "completed"],
      ["returned:cancel:sender", "cancelled"],
      ["returned:cancel:admin", "cancelled"],
    ]);

    let checked = 0;
    for (const fromStatus of HANDOFF_STATUS_VALUES) {
      for (const action of HANDOFF_PARTICIPANT_ACTION_VALUES) {
        for (const actorRole of HANDOFF_ACTOR_ROLE_VALUES) {
          checked += 1;
          const verdict = nextHandoffState({ fromStatus, action, actorRole });
          const expected = legal.get(`${fromStatus}:${action}:${actorRole}`);
          if (expected !== undefined) {
            expect(verdict.ok).toBe(true);
            if (verdict.ok) {
              expect(verdict.toStatus).toBe(expected);
              expect(verdict.closesHandoff).toBe(
                expected === "completed" ||
                  expected === "declined" ||
                  expected === "cancelled",
              );
            }
          } else {
            expect(verdict.ok).toBe(false);
            if (
              !verdict.ok &&
              (fromStatus === "completed" ||
                fromStatus === "declined" ||
                fromStatus === "cancelled")
            ) {
              expect(verdict.reason).toBe("terminal_status");
            }
          }
        }
      }
    }
    expect(checked).toBe(147);
  });

  test("[control:b13-zip-codec] produces byte-identical deterministic SHA-256 ZIP archives and blocks traversal, duplicates, corruption, and zip bombs", () => {
    const entryA = {
      path: "manifest.json",
      bytes: Buffer.from('{"hello":"world"}\n', "utf8"),
    };
    const entryB = {
      path: "HANDOFF.md",
      bytes: Buffer.from("# Handoff\n".repeat(40), "utf8"),
    };
    const entryC = {
      path: "files/01_empty.txt",
      bytes: new Uint8Array(0),
    };

    const zip1 = createDeterministicZip([entryA, entryB, entryC]);
    const zip2 = createDeterministicZip([entryC, entryA, entryB]);
    expect(zip1.ok && zip2.ok).toBe(true);
    if (!zip1.ok || !zip2.ok) return;

    expect(computeSha256Hex(zip1.value)).toBe(computeSha256Hex(zip2.value));
    expect(
      Buffer.compare(Buffer.from(zip1.value), Buffer.from(zip2.value)),
    ).toBe(0);

    const parsed = readDeterministicZip(zip1.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.map((e) => e.path)).toEqual([
      "HANDOFF.md",
      "files/01_empty.txt",
      "manifest.json",
    ]);
    expect(Buffer.from(parsed.value[0]?.bytes ?? []).toString("utf8")).toBe(
      "# Handoff\n".repeat(40),
    );
    expect(parsed.value[1]?.bytes.byteLength).toBe(0);
    expect(Buffer.from(parsed.value[2]?.bytes ?? []).toString("utf8")).toBe(
      '{"hello":"world"}\n',
    );

    // Corrupted byte fails CRC-32 check
    const corrupted = new Uint8Array(zip1.value);
    const lastPayloadIdx = corrupted.length - 120;
    corrupted[lastPayloadIdx] = (corrupted[lastPayloadIdx] ?? 0) ^ 0xff;
    expect(readDeterministicZip(corrupted).ok).toBe(false);

    // Zip-bomb guard rejects highly compressible payload exceeding uncompressed cap
    const bombPayload = Buffer.alloc(1024 * 1024, 0x41);
    const bombZip = createDeterministicZip([
      { path: "bomb.txt", bytes: bombPayload },
    ]);
    expect(bombZip.ok).toBe(true);
    if (bombZip.ok) {
      expect(bombZip.value.byteLength).toBeLessThan(8192);
      const bombRead = readDeterministicZip(bombZip.value, {
        maxTotalUncompressedBytes: 65_536,
      });
      expect(bombRead.ok).toBe(false);
    }

    // Path traversal, backslash, control chars, drive letters, and duplicates refused
    expect(validateZipEntryPath("../secret.txt").ok).toBe(false);
    expect(validateZipEntryPath("/etc/passwd").ok).toBe(false);
    expect(validateZipEntryPath("files\\evil.txt").ok).toBe(false);
    expect(validateZipEntryPath("C:evil.txt").ok).toBe(false);
    expect(validateZipEntryPath("files/\u0000bad").ok).toBe(false);
    expect(validateZipEntryPath("files/./a.txt").ok).toBe(false);
    expect(
      createDeterministicZip([
        { path: "dup.txt", bytes: Buffer.from("a") },
        { path: "dup.txt", bytes: Buffer.from("b") },
      ]),
    ).toEqual({
      ok: false,
      error: { _tag: "DuplicateZipEntry", path: "dup.txt" },
    });
    expect(
      createDeterministicZip(
        [{ path: "big.bin", bytes: Buffer.alloc(500, 0x01) }],
        { maxArchiveBytes: 64 },
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "ArchiveTooLarge", maxBytes: 64 },
    });
    expect(sanitizeZipFilename("../../weird name?.txt")).toBe(
      "weird_name_.txt",
    );
    expect(buildHandoffArchivePath(2, "my report.pdf")).toBe(
      "files/02_my_report.pdf",
    );
  });

  test("[control:b13-redaction-model] enforces access_lost precedence without leaking deleted, revoked, or quarantined state", async () => {
    const itemId = randomUUID();
    const srcConvId = randomUUID();
    const msgId = randomUUID();
    const artId = randomUUID();
    const verId = randomUUID();

    // Deleted message + lost membership -> access_lost, NOT deleted, no messageId
    const lostDeletedMsg = evaluateHandoffItemVisibility({
      itemId,
      position: 1,
      itemKind: "message",
      isActiveSourceMember: false,
      hasRequiredScope: true,
      sourceConversationId: srcConvId,
      messageId: msgId,
      note: "secret note",
      liveMessage: null,
    });
    expect(lostDeletedMsg).toEqual({
      itemId,
      position: 1,
      itemKind: "message",
      redacted: true,
      reason: "access_lost",
    });

    // Missing scope on revoked artefact -> access_lost, NOT revoked
    const noScopeRevokedArt = evaluateHandoffItemVisibility({
      itemId,
      position: 2,
      itemKind: "artefact_version",
      isActiveSourceMember: true,
      hasRequiredScope: false,
      sourceConversationId: srcConvId,
      artefactId: artId,
      artefactVersionId: verId,
      note: null,
      state: { kind: "revoked" },
    });
    expect(noScopeRevokedArt).toEqual({
      itemId,
      position: 2,
      itemKind: "artefact_version",
      redacted: true,
      reason: "access_lost",
    });

    // Active member with scope sees exact deleted / revoked / quarantined reasons
    expect(
      evaluateHandoffItemVisibility({
        itemId,
        position: 1,
        itemKind: "message",
        isActiveSourceMember: true,
        hasRequiredScope: true,
        sourceConversationId: srcConvId,
        messageId: msgId,
        note: null,
        liveMessage: null,
      }),
    ).toMatchObject({ redacted: true, reason: "deleted", messageId: msgId });

    expect(
      evaluateHandoffItemVisibility({
        itemId,
        position: 2,
        itemKind: "artefact_version",
        isActiveSourceMember: true,
        hasRequiredScope: true,
        sourceConversationId: srcConvId,
        artefactId: artId,
        artefactVersionId: verId,
        note: null,
        state: { kind: "revoked" },
      }),
    ).toMatchObject({
      redacted: true,
      reason: "revoked",
      artefactVersionId: verId,
    });

    expect(
      evaluateHandoffItemVisibility({
        itemId,
        position: 3,
        itemKind: "artefact_version",
        isActiveSourceMember: true,
        hasRequiredScope: true,
        sourceConversationId: srcConvId,
        artefactId: artId,
        artefactVersionId: verId,
        note: null,
        state: { kind: "quarantined" },
      }),
    ).toMatchObject({ redacted: true, reason: "quarantined" });

    // Build full portable ZIP with schemaVersion nech.handoff.v1 and reserved memories: []
    const fileBytes = Buffer.from("Evidence body\n", "utf8");
    const fileSha = computeSha256Hex(fileBytes);
    const archivePath = buildHandoffArchivePath(2, "evidence.txt");
    const manifest: HandoffManifest = {
      schemaVersion: HANDOFF_SCHEMA_VERSION,
      handoff: {
        id: randomUUID(),
        workspaceId: randomUUID(),
        conversationId: randomUUID(),
        requestId: null,
        senderParticipantId: randomUUID(),
        senderDisplayName: "Alice",
        recipientParticipantId: randomUUID(),
        recipientDisplayName: "Agent A",
        status: "open",
        title: "Release Handoff",
        objective: "Ship M4",
        summary: "All tests green",
        expectedResult: "Signed release note",
        decisions: ["Use node:zlib"],
        constraints: ["Zero extra packages"],
        openQuestions: [],
        citations: [{ label: "ADR 0013", reference: "docs/adr/0013" }],
        resultSummary: null,
        originMessageId: randomUUID(),
        latestMessageId: randomUUID(),
        closedAt: null,
        createdAt: "2026-12-08T18:00:00.000Z",
        updatedAt: "2026-12-08T18:00:00.000Z",
      },
      returnConversation: {
        id: randomUUID(),
        kind: "public_channel",
        slug: "general",
        name: "General",
      },
      items: [
        lostDeletedMsg,
        {
          itemId: randomUUID(),
          position: 2,
          itemKind: "artefact_version",
          redacted: false,
          sourceConversationId: srcConvId,
          artefactId: artId,
          artefactVersionId: verId,
          versionNumber: 1,
          title: "Evidence",
          filename: "evidence.txt",
          declaredMimeType: "text/plain",
          detectedMimeType: "text/plain",
          sizeBytes: fileBytes.byteLength,
          sha256: fileSha,
          archivePath,
          note: "Check checksum",
        },
      ],
      transitions: [
        {
          id: randomUUID(),
          actorParticipantId: randomUUID(),
          actorDisplayName: "Alice",
          viaAdmin: false,
          action: "create",
          fromStatus: null,
          toStatus: "open",
          note: null,
          messageId: randomUUID(),
          createdAt: "2026-12-08T18:00:00.000Z",
        },
      ],
      memories: [],
      redactedItemCount: 1,
    };

    const validatedManifest = await Effect.runPromise(
      Schema.decodeUnknownEffect(HandoffManifestSchema)(manifest, {
        onExcessProperty: "error",
      }),
    );
    expect(validatedManifest.schemaVersion).toBe("nech.handoff.v1");
    expect(validatedManifest.memories).toEqual([]);

    const builtA = buildDeterministicHandoffZip({
      manifest,
      files: [{ archivePath, bytes: fileBytes, expectedSha256: fileSha }],
    });
    const builtB = buildDeterministicHandoffZip({
      manifest,
      files: [{ archivePath, bytes: fileBytes, expectedSha256: fileSha }],
    });
    expect(builtA.ok && builtB.ok).toBe(true);
    if (!builtA.ok || !builtB.ok) return;
    expect(builtA.value.archiveSha256).toBe(builtB.value.archiveSha256);
    expect(builtA.value.manifestSha256).toBe(builtB.value.manifestSha256);
    expect(builtA.value.redactedItemCount).toBe(1);
    expect(builtA.value.entryPaths).toEqual([
      "HANDOFF.md",
      "files/02_evidence.txt",
      "manifest.json",
    ]);

    // Tampered file bytes fail SHA-256 check
    expect(
      buildDeterministicHandoffZip({
        manifest,
        files: [
          {
            archivePath,
            bytes: Buffer.from("tampered", "utf8"),
            expectedSha256: fileSha,
          },
        ],
      }).ok,
    ).toBe(false);

    // Command parsers & cursor codec
    const parsedCreate = await Effect.runPromiseExit(
      Schema.decodeUnknownEffect(CreateHandoffInputSchema)(
        {
          conversationId: randomUUID(),
          recipientParticipantId: randomUUID(),
          title: "  Deploy Check  ",
          objective: "Verify deploy",
          summary: "Summary text",
          expectedResult: "Green checks",
          idempotencyKey: "hf-create-1",
        },
        { onExcessProperty: "error" },
      ).pipe(Effect.flatMap(parseCreateHandoffCommand)),
    );
    expect(Exit.isSuccess(parsedCreate)).toBe(true);

    const missingResult = await Effect.runPromiseExit(
      parseTransitionHandoffCommand("return_result", {
        handoffId: randomUUID(),
        idempotencyKey: "hf-ret-1",
      }),
    );
    expect(Exit.isFailure(missingResult)).toBe(true);

    const parsedId = parseHandoffId(randomUUID());
    expect(parsedId.ok).toBe(true);
    if (parsedId.ok) {
      const now = new Date("2026-12-08T18:00:00.000Z");
      const encoded = encodeHandoffListCursor({
        createdAt: now,
        id: parsedId.value,
      });
      expect(decodeHandoffListCursor(encoded)).toEqual({
        ok: true,
        value: { createdAt: now, id: parsedId.value },
      });
      expect(decodeHandoffListCursor("not-valid").ok).toBe(false);
    }
  });
});
