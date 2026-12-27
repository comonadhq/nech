import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GetArtefactResponseDto } from "@nech/contracts";
import { ArtefactDetailCard } from "../src/components/artefacts/artefact-detail-card";
import {
  guestFileRefusal,
  fileStateWords,
  refusedFileSentence,
} from "../src/lib/file-words";

const words = (
  scanStatus: "pending" | "clean" | "quarantined" | "scan_failed",
  scanVerdict: string | null = null,
  revoked = false,
) => fileStateWords({ scanStatus, scanVerdict, revoked });

describe("[control:files-state-words] Words for the state of a file", () => {
  test("a wrong type is never a virus", () => {
    const wrongType = words(
      "quarantined",
      "MIME_SPOOFING_DETECTED:image/heic!=application/octet-stream",
    );
    expect(wrongType.label).toBe("wrong file type");
    expect(wrongType.reason).toContain("Upload the file again.");
    expect(JSON.stringify(wrongType)).not.toMatch(/virus|malware/i);
  });

  test("a program and a virus have their own words", () => {
    expect(words("quarantined", "MALWARE_EXECUTABLE_PE").label).toBe(
      "program file",
    );
    expect(words("quarantined", "MALWARE_REMOTE:Win.Test").label).toBe(
      "virus found",
    );
    expect(words("quarantined", "MALWARE_EICAR_TEST_SIGNATURE").label).toBe(
      "virus found",
    );
  });

  test("a check that did not end gives a next step", () => {
    expect(words("scan_failed").label).toBe("check failed");
    expect(words("scan_failed").reason).toContain("Upload the file again.");
  });

  test("a good file, a waiting file and a revoked file need no reason", () => {
    expect(words("clean")).toEqual({ label: "clean", reason: null });
    expect(words("pending")).toEqual({ label: "pending", reason: null });
    expect(words("quarantined", "MALWARE_REMOTE:x", true)).toEqual({
      label: "revoked",
      reason: null,
    });
  });

  test("a message and the page of a file say the same reason", () => {
    for (const [state, scanStatus, verdict] of [
      ["wrong_type", "quarantined", "MIME_SPOOFING_DETECTED:a!=b"],
      ["program", "quarantined", "MALWARE_EXECUTABLE_ELF"],
      ["virus", "quarantined", "MALWARE_REMOTE:Win.Test"],
      ["virus", "quarantined", null],
      ["check_failed", "scan_failed", null],
    ] as const) {
      const { reason } = words(scanStatus, verdict);
      expect(reason).toStartWith(`${refusedFileSentence(state)}.`);
    }
    expect(refusedFileSentence("virus")).toBe(
      "Nech found a virus and deleted the file",
    );
    expect(refusedFileSentence("wrong_type")).not.toMatch(/virus|malware/i);
  });

  test("the page of a file shows the reason", () => {
    const version = {
      id: "30000000-0000-4000-8000-000000000001",
      artefactId: "20000000-0000-4000-8000-000000000001",
      versionNumber: 1,
      uploadedByParticipantId: "10000000-0000-4000-8000-000000000001",
      filename: "window.heic",
      declaredMimeType: "image/heic",
      detectedMimeType: "application/octet-stream",
      sizeBytes: 3_100_000,
      sha256: "a".repeat(64),
      scanStatus: "quarantined",
      scanVerdict:
        "MIME_SPOOFING_DETECTED:image/heic!=application/octet-stream",
      scanEngine: "nech-local-v1",
      scannedAt: "2026-12-24T09:00:00.000Z",
      revokedAt: null,
      revokedByParticipantId: null,
      revokeReason: null,
      createdAt: "2026-12-24T09:00:00.000Z",
      updatedAt: "2026-12-24T09:00:00.000Z",
    } as const;
    const detail: GetArtefactResponseDto = {
      artefact: {
        id: version.artefactId,
        conversationId: "40000000-0000-4000-8000-000000000001",
        requestId: null,
        sourceMessageId: null,
        createdByParticipantId: version.uploadedByParticipantId,
        title: "The window from the street",
        description: null,
        latestVersionNumber: 1,
        revokedAt: null,
        revokedByParticipantId: null,
        revokeReason: null,
        isRestricted: false,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
      },
      versions: [version],
      content: null,
      contentEncoding: null,
      contentTruncated: false,
      contentVersionNumber: 1,
      previewUnavailableReason: "quarantined",
    };
    const html = renderToStaticMarkup(
      <ArtefactDetailCard
        workspaceSlug="northwind"
        viewerParticipantId={version.uploadedByParticipantId}
        canManageWorkspace={false}
        activeDetail={detail}
        loadingDetail={false}
        actionError={null}
        actionNotice={null}
        busyAction={false}
        revokeReason=""
        onRevokeReasonChange={() => undefined}
        onRevoke={() => undefined}
      />,
    );
    expect(html).toContain("wrong file type");
    expect(html).toContain("The content did not match the type of the file");
  });
});

describe("[control:files-app-limit] The limit of an upload in the app", () => {
  test("a file at the limit goes through, and one byte more does not", () => {
    expect(guestFileRefusal({ name: "a.jpg", size: 0 })).toBe(
      "a.jpg is empty. Choose a different file.",
    );
    expect(guestFileRefusal({ name: "a.jpg", size: 1 })).toBeNull();
    expect(guestFileRefusal({ name: "a.jpg", size: 4_000_000 })).toBeNull();
    expect(guestFileRefusal({ name: "a.jpg", size: 4_000_001 })).toBe(
      "a.jpg has 4.1 MB. This page takes files of up to 4 MB. Choose a smaller file.",
    );
  });

  test("the text names the size of the file", () => {
    expect(guestFileRefusal({ name: "IMG_4182.jpg", size: 6_240_000 })).toBe(
      "IMG_4182.jpg has 6.3 MB. This page takes files of up to 4 MB. Choose a smaller file.",
    );
  });
});
