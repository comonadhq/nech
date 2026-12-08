import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { computeSha256Hex, parseArtefactId } from "@nech/auth";
import { Effect, Exit } from "effect";
import {
  ARTEFACT_RETRY_BACKOFF_SECONDS,
  buildContentDispositionAttachment,
  createLocalMalwareScanner,
  decodeArtefactListCursor,
  decodeStrictBase64,
  detectMimeFromBytes,
  EICAR_STANDARD_TEST_STRING,
  encodeArtefactListCursor,
  extractBoundedUtf8Preview,
  isArtefactScanTerminal,
  isArtefactVersionDownloadable,
  isDeclaredMimeCompatible,
  isSafePreviewMimeType,
  LOCAL_MALWARE_SCANNER_ENGINE,
  MAX_ARTEFACT_JSON_PUBLISH_BYTES,
  nextArtefactScanState,
  parseAdminRevokeArtefactCommand,
  parseGetArtefactQuery,
  parseListArtefactsQuery,
  parsePublishArtefactCommand,
  parseRevokeArtefactCommand,
  validateArtefactFilename,
} from "../src/artefacts";

const PNG_HEADER = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF_HEADER = Buffer.from("GIF89a\x01\x00\x01\x00", "latin1");
const WEBP_HEADER = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1");
const PDF_HEADER = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "ascii");
const ZIP_HEADER = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
const GZIP_HEADER = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00]);
const ELF_HEADER = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]);
const MACHO_HEADER = new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00]);
const PE_HEADER = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

describe("B12 Artefact pure domain rules", () => {
  test("[control:b12-scan-machine] enforces claim, fencing CAS, retry backoff, attempt-5 exhaustion, and download eligibility", () => {
    const now = new Date("2026-12-08T12:00:00.000Z");
    const past = new Date("2026-12-08T11:59:00.000Z");
    const future = new Date("2026-12-08T12:05:00.000Z");

    expect(
      nextArtefactScanState({
        op: "claim",
        scanStatus: "pending",
        scanAttempt: 0,
        nextScanAt: past,
        leaseExpiresAt: null,
        now,
      }),
    ).toEqual({
      allowed: true,
      toStatus: "scanning",
      nextAttempt: 1,
      outcome: "claimed",
      retryDelaySeconds: null,
    });

    expect(
      nextArtefactScanState({
        op: "claim",
        scanStatus: "pending",
        scanAttempt: 1,
        nextScanAt: future,
        leaseExpiresAt: null,
        now,
      }),
    ).toEqual({ allowed: false, reason: "not_due" });

    expect(
      nextArtefactScanState({
        op: "claim",
        scanStatus: "scanning",
        scanAttempt: 1,
        nextScanAt: past,
        leaseExpiresAt: future,
        now,
      }),
    ).toEqual({ allowed: false, reason: "busy" });

    expect(
      nextArtefactScanState({
        op: "claim",
        scanStatus: "scanning",
        scanAttempt: 2,
        nextScanAt: past,
        leaseExpiresAt: past,
        now,
      }),
    ).toEqual({
      allowed: true,
      toStatus: "scanning",
      nextAttempt: 3,
      outcome: "claimed",
      retryDelaySeconds: null,
    });

    expect(
      nextArtefactScanState({
        op: "claim",
        scanStatus: "scanning",
        scanAttempt: 5,
        nextScanAt: past,
        leaseExpiresAt: past,
        now,
      }),
    ).toEqual({
      allowed: true,
      toStatus: "scan_failed",
      nextAttempt: 5,
      outcome: "exhausted",
      retryDelaySeconds: null,
    });

    for (const terminal of ["clean", "quarantined", "scan_failed"] as const) {
      expect(isArtefactScanTerminal(terminal)).toBe(true);
      expect(
        nextArtefactScanState({
          op: "claim",
          scanStatus: terminal,
          scanAttempt: 1,
          nextScanAt: past,
          leaseExpiresAt: null,
          now,
        }),
      ).toEqual({ allowed: false, reason: "already_terminal" });
    }

    const lease = randomUUID();
    const staleLease = randomUUID();

    expect(
      nextArtefactScanState({
        op: "complete",
        scanStatus: "scanning",
        scanAttempt: 1,
        activeLeaseToken: lease,
        presentedLeaseToken: staleLease,
        resultStatus: "clean",
      }),
    ).toEqual({ allowed: false, reason: "stale_lease" });

    expect(
      nextArtefactScanState({
        op: "complete",
        scanStatus: "clean",
        scanAttempt: 1,
        activeLeaseToken: null,
        presentedLeaseToken: lease,
        resultStatus: "quarantined",
      }),
    ).toEqual({ allowed: false, reason: "stale_lease" });

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect(
        nextArtefactScanState({
          op: "complete",
          scanStatus: "scanning",
          scanAttempt: attempt,
          activeLeaseToken: lease,
          presentedLeaseToken: lease,
          resultStatus: "retry",
        }),
      ).toEqual({
        allowed: true,
        toStatus: "pending",
        nextAttempt: attempt,
        outcome: "requeued",
        retryDelaySeconds: ARTEFACT_RETRY_BACKOFF_SECONDS[attempt - 1] ?? 600,
      });
    }

    expect(
      nextArtefactScanState({
        op: "complete",
        scanStatus: "scanning",
        scanAttempt: 5,
        activeLeaseToken: lease,
        presentedLeaseToken: lease,
        resultStatus: "retry",
      }),
    ).toEqual({
      allowed: true,
      toStatus: "scan_failed",
      nextAttempt: 5,
      outcome: "committed",
      retryDelaySeconds: null,
    });

    expect(
      nextArtefactScanState({
        op: "complete",
        scanStatus: "scanning",
        scanAttempt: 1,
        activeLeaseToken: lease,
        presentedLeaseToken: lease,
        resultStatus: "clean",
      }),
    ).toEqual({
      allowed: true,
      toStatus: "clean",
      nextAttempt: 1,
      outcome: "committed",
      retryDelaySeconds: null,
    });

    expect(
      isArtefactVersionDownloadable(null, {
        scanStatus: "clean",
        revokedAt: null,
      }),
    ).toEqual({ downloadable: true });
    expect(
      isArtefactVersionDownloadable(now, {
        scanStatus: "pending",
        revokedAt: null,
      }),
    ).toEqual({ downloadable: false, code: "ARTEFACT_REVOKED" });
    expect(
      isArtefactVersionDownloadable(null, {
        scanStatus: "clean",
        revokedAt: now,
      }),
    ).toEqual({ downloadable: false, code: "ARTEFACT_REVOKED" });
    expect(
      isArtefactVersionDownloadable(null, {
        scanStatus: "pending",
        revokedAt: null,
      }),
    ).toEqual({ downloadable: false, code: "ARTEFACT_NOT_READY" });
    expect(
      isArtefactVersionDownloadable(null, {
        scanStatus: "quarantined",
        revokedAt: null,
      }),
    ).toEqual({ downloadable: false, code: "ARTEFACT_QUARANTINED" });
    expect(
      isArtefactVersionDownloadable(null, {
        scanStatus: "scan_failed",
        revokedAt: null,
      }),
    ).toEqual({ downloadable: false, code: "ARTEFACT_SCAN_FAILED" });
  });

  test("[control:b12-mime-scanner] detects magic-byte MIME, rejects EICAR, executables, and spoofing, and restricts inline preview MIME", () => {
    const scanner = createLocalMalwareScanner();
    expect(scanner.engine).toBe(LOCAL_MALWARE_SCANNER_ENGINE);

    expect(detectMimeFromBytes(PNG_HEADER)).toBe("image/png");
    expect(detectMimeFromBytes(JPEG_HEADER)).toBe("image/jpeg");
    expect(detectMimeFromBytes(GIF_HEADER)).toBe("image/gif");
    expect(detectMimeFromBytes(WEBP_HEADER)).toBe("image/webp");
    expect(detectMimeFromBytes(PDF_HEADER)).toBe("application/pdf");
    expect(detectMimeFromBytes(ZIP_HEADER)).toBe("application/zip");
    expect(detectMimeFromBytes(GZIP_HEADER)).toBe("application/gzip");
    expect(detectMimeFromBytes(ELF_HEADER)).toBe("application/x-elf");
    expect(detectMimeFromBytes(MACHO_HEADER)).toBe("application/x-mach-binary");
    expect(detectMimeFromBytes(PE_HEADER)).toBe(
      "application/vnd.microsoft.portable-executable",
    );

    expect(
      detectMimeFromBytes(Buffer.from("MZ initials in plain text", "utf8")),
    ).toBe("text/plain");
    expect(
      detectMimeFromBytes(
        Buffer.from("# Heading\nBody", "utf8"),
        "text/markdown",
      ),
    ).toBe("text/markdown");
    expect(
      detectMimeFromBytes(Buffer.from("a,b\n1,2\n", "utf8"), "text/csv"),
    ).toBe("text/csv");
    expect(
      detectMimeFromBytes(
        Buffer.from('{"ok":true}', "utf8"),
        "application/json",
      ),
    ).toBe("application/json");
    expect(
      detectMimeFromBytes(
        Buffer.from("<!-- bypass --><script>alert(1)</script>", "utf8"),
        "text/plain",
      ),
    ).toBe("text/html");
    expect(
      detectMimeFromBytes(
        Buffer.from('<?xml version="1.0"?><svg onload="alert(1)"/>', "utf8"),
        "image/png",
      ),
    ).toBe("image/svg+xml");
    expect(
      detectMimeFromBytes(
        Buffer.from(
          '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"><svg onload="alert(1)"/>',
          "utf8",
        ),
        "text/plain",
      ),
    ).toBe("image/svg+xml");
    expect(
      detectMimeFromBytes(
        Buffer.from(
          `<!-- ${"x".repeat(5000)} --><script>alert(1)</script>`,
          "utf8",
        ),
        "text/plain",
      ),
    ).toBe("text/html");
    expect(
      detectMimeFromBytes(
        Buffer.from(
          `<?xml version="1.0"?><!-- ${"x".repeat(5000)} --><svg/>`,
          "utf8",
        ),
        "text/plain",
      ),
    ).toBe("image/svg+xml");
    expect(
      detectMimeFromBytes(
        Buffer.from(`<!-- unclosed comment ${"x".repeat(64)}`, "utf8"),
        "text/plain",
      ),
    ).toBe("text/html");

    const fatMacho64Be = Buffer.from([
      0xca, 0xfe, 0xba, 0xbf, 0x00, 0x00, 0x00, 0x01,
    ]);
    const fatMacho64Le = Buffer.from([
      0xbf, 0xba, 0xfe, 0xca, 0x01, 0x00, 0x00, 0x00,
    ]);
    expect(detectMimeFromBytes(fatMacho64Be)).toBe("application/x-mach-binary");
    expect(detectMimeFromBytes(fatMacho64Le)).toBe("application/x-mach-binary");
    expect(
      scanner.scan({
        bytes: fatMacho64Be,
        filename: "fat64",
        declaredMimeType: "application/octet-stream",
        detectedMimeType: "application/x-mach-binary",
      }).kind,
    ).toBe("quarantined");

    expect(
      scanner.scan({
        bytes: Buffer.from(EICAR_STANDARD_TEST_STRING, "ascii"),
        filename: "eicar.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
      }),
    ).toEqual({
      kind: "quarantined",
      engine: LOCAL_MALWARE_SCANNER_ENGINE,
      verdict: "MALWARE_EICAR_TEST_SIGNATURE",
    });

    expect(
      scanner.scan({
        bytes: PE_HEADER,
        filename: "stub.bin",
        declaredMimeType: "application/octet-stream",
        detectedMimeType: "application/vnd.microsoft.portable-executable",
      }).kind,
    ).toBe("quarantined");

    expect(
      scanner.scan({
        bytes: ELF_HEADER,
        filename: "tool",
        declaredMimeType: "application/octet-stream",
        detectedMimeType: "application/x-elf",
      }).kind,
    ).toBe("quarantined");

    expect(
      scanner.scan({
        bytes: MACHO_HEADER,
        filename: "bin",
        declaredMimeType: "application/octet-stream",
        detectedMimeType: "application/x-mach-binary",
      }).kind,
    ).toBe("quarantined");

    const spoofSvgAsPng = scanner.scan({
      bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>', "utf8"),
      filename: "avatar.png",
      declaredMimeType: "image/png",
      detectedMimeType: "image/svg+xml",
    });
    expect(spoofSvgAsPng.kind).toBe("quarantined");
    expect(spoofSvgAsPng.verdict).toContain("MIME_SPOOFING_DETECTED");

    const spoofPngAsText = scanner.scan({
      bytes: PNG_HEADER,
      filename: "fake.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "image/png",
    });
    expect(spoofPngAsText.kind).toBe("quarantined");

    const spoofInvalidJson = scanner.scan({
      bytes: Buffer.from("not json", "utf8"),
      filename: "bad.json",
      declaredMimeType: "application/json",
      detectedMimeType: "text/plain",
    });
    expect(spoofInvalidJson.kind).toBe("quarantined");

    expect(
      scanner.scan({
        bytes: PNG_HEADER,
        filename: "diagram.png",
        declaredMimeType: "image/png",
        detectedMimeType: "image/png",
      }),
    ).toEqual({
      kind: "clean",
      engine: LOCAL_MALWARE_SCANNER_ENGINE,
      verdict: "clean",
    });

    expect(
      isDeclaredMimeCompatible("application/octet-stream", "image/png"),
    ).toBe(true);
    expect(isDeclaredMimeCompatible("image/png", "image/svg+xml")).toBe(false);

    expect(isSafePreviewMimeType("text/plain")).toBe(true);
    expect(isSafePreviewMimeType("text/markdown")).toBe(true);
    expect(isSafePreviewMimeType("text/csv")).toBe(true);
    expect(isSafePreviewMimeType("application/json")).toBe(true);
    expect(isSafePreviewMimeType("text/html")).toBe(false);
    expect(isSafePreviewMimeType("image/svg+xml")).toBe(false);
    expect(isSafePreviewMimeType("application/xml")).toBe(false);
    expect(isSafePreviewMimeType("application/javascript")).toBe(false);
    expect(isSafePreviewMimeType("image/png")).toBe(false);
  });

  test("[control:b12-filename-and-encoding] sanitizes filenames, builds RFC 5987 headers, checks strict base64, bounded UTF-8 preview, and command parsers", () => {
    expect(validateArtefactFilename("report-2026.pdf")).toEqual({
      ok: true,
      value: "report-2026.pdf",
    });
    expect(validateArtefactFilename("../secret.txt").ok).toBe(false);
    expect(validateArtefactFilename("dir\\file.txt").ok).toBe(false);
    expect(validateArtefactFilename(".").ok).toBe(false);
    expect(validateArtefactFilename("..").ok).toBe(false);
    expect(validateArtefactFilename("bad\r\nX-Header: 1").ok).toBe(false);
    expect(validateArtefactFilename("trailing.txt\r\n").ok).toBe(false);
    expect(validateArtefactFilename("null\u0000byte.txt").ok).toBe(false);
    expect(validateArtefactFilename("gpj.\u202Eexe").ok).toBe(false);

    const disposition = buildContentDispositionAttachment('café "v1";.txt');
    expect(disposition.startsWith('attachment; filename="')).toBe(true);
    expect(disposition).toContain("filename*=UTF-8''");
    expect(disposition).not.toContain("\r");
    expect(disposition).not.toContain("\n");
    expect(disposition).toContain("%C3%A9");

    const okBase64 = decodeStrictBase64(
      Buffer.from("hello").toString("base64"),
      1024,
    );
    expect(okBase64.ok).toBe(true);
    expect(decodeStrictBase64("aGVsbG8", 1024).ok).toBe(false);

    const blankMimeExit = Effect.runSyncExit(
      parsePublishArtefactCommand({
        conversationId: "00000000-0000-4000-8000-000000000001",
        title: "Blank mime",
        filename: "note.txt",
        mimeType: "   ",
        encoding: "utf8",
        content: "hello",
        idempotencyKey: "blank-mime-1",
      }),
    );
    expect(Exit.isFailure(blankMimeExit)).toBe(true);
    expect(decodeStrictBase64("aGVs bG8=", 1024).ok).toBe(false);
    expect(decodeStrictBase64("AB==", 1024).ok).toBe(false);
    const oversizedBase64 = decodeStrictBase64(
      Buffer.alloc(MAX_ARTEFACT_JSON_PUBLISH_BYTES + 1, 0x41).toString(
        "base64",
      ),
      MAX_ARTEFACT_JSON_PUBLISH_BYTES,
    );
    expect(oversizedBase64.ok).toBe(false);
    if (!oversizedBase64.ok) {
      expect(oversizedBase64.error.kind).toBe("too_large");
    }

    const hugeValidBase64 = Buffer.alloc(8 * 1024 * 1024, 0x42).toString(
      "base64",
    );
    const hugeOverLimit = decodeStrictBase64(
      hugeValidBase64,
      MAX_ARTEFACT_JSON_PUBLISH_BYTES,
    );
    expect(hugeOverLimit.ok).toBe(false);
    if (!hugeOverLimit.ok) {
      expect(hugeOverLimit.error.kind).toBe("too_large");
    }
    const hugeWithinLimit = decodeStrictBase64(
      hugeValidBase64,
      8 * 1024 * 1024,
    );
    expect(hugeWithinLimit.ok).toBe(true);
    if (hugeWithinLimit.ok) {
      expect(hugeWithinLimit.value.length).toBe(8 * 1024 * 1024);
    }
    expect(decodeStrictBase64("====", 1024).ok).toBe(false);
    expect(decodeStrictBase64("AA=A", 1024).ok).toBe(false);

    const emojiPrefix = `${"a".repeat(65_534)}😀tail`;
    const preview = extractBoundedUtf8Preview(Buffer.from(emojiPrefix, "utf8"));
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.truncated).toBe(true);
      expect(preview.value.content).toBe("a".repeat(65_534));
    }
    expect(
      extractBoundedUtf8Preview(new Uint8Array([0xff, 0xfe, 0xfd])),
    ).toEqual({ ok: false, error: "invalid_utf8" });

    const convId = randomUUID();
    const artId = randomUUID();
    const payload = Buffer.from("release notes", "utf8");
    const sha = computeSha256Hex(payload);

    const parsedPublish = Effect.runSyncExit(
      parsePublishArtefactCommand({
        conversationId: convId,
        title: "Release notes",
        filename: "notes.txt",
        mimeType: "text/plain; charset=utf-8",
        encoding: "utf8",
        content: "release notes",
        expectedSha256: sha.toUpperCase(),
        idempotencyKey: "k-1",
      }),
    );
    expect(Exit.isSuccess(parsedPublish)).toBe(true);
    if (Exit.isSuccess(parsedPublish)) {
      expect(parsedPublish.value.isNewArtefact).toBe(true);
      expect(parsedPublish.value.declaredMimeType).toBe("text/plain");
      expect(parsedPublish.value.detectedMimeType).toBe("text/plain");
      expect(parsedPublish.value.sha256).toBe(sha);
    }

    const badSha = Effect.runSyncExit(
      parsePublishArtefactCommand({
        conversationId: convId,
        title: "Release notes",
        filename: "notes.txt",
        encoding: "utf8",
        content: "release notes",
        expectedSha256: "0".repeat(64),
        idempotencyKey: "k-2",
      }),
    );
    expect(Exit.isFailure(badSha)).toBe(true);

    const appendWithTitle = Effect.runSyncExit(
      parsePublishArtefactCommand({
        conversationId: convId,
        artefactId: artId,
        title: "Not allowed on append",
        filename: "notes-v2.txt",
        encoding: "utf8",
        content: "v2",
        idempotencyKey: "k-3",
      }),
    );
    expect(Exit.isFailure(appendWithTitle)).toBe(true);

    const parsedArt = parseArtefactId(artId);
    expect(parsedArt.ok).toBe(true);
    if (parsedArt.ok) {
      const encodedCursor = encodeArtefactListCursor({
        createdAt: "2026-12-08T12:00:00.000Z",
        id: parsedArt.value,
      });
      expect(decodeArtefactListCursor(encodedCursor)).toEqual({
        ok: true,
        value: { createdAt: "2026-12-08T12:00:00.000Z", id: parsedArt.value },
      });
      expect(decodeArtefactListCursor("not-valid!!!").ok).toBe(false);
    }

    expect(
      Exit.isSuccess(
        Effect.runSyncExit(parseListArtefactsQuery({ conversationId: convId })),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        Effect.runSyncExit(
          parseGetArtefactQuery({
            artefactId: artId,
            versionNumber: 1,
            includeContent: true,
          }),
        ),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        Effect.runSyncExit(
          parseRevokeArtefactCommand({
            artefactId: artId,
            reason: "superseded",
          }),
        ),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        Effect.runSyncExit(
          parseAdminRevokeArtefactCommand({
            artefactId: artId,
            versionNumber: 2,
            reason: "policy violation",
          }),
        ),
      ),
    ).toBe(true);
  });
});
