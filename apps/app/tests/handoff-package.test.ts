import { expect, test } from "bun:test";
import {
  describeExport,
  describeFactNow,
  describeHidden,
  type HandoffExport,
} from "../src/lib/handoff-package";

const AT = "2026-12-26T12:00:00.000Z";
const made: HandoffExport = {
  archiveSha256: null,
  archiveSizeBytes: null,
  artefactId: "file",
  artefactScanStatus: "clean",
  artefactVersionId: null,
  completedAt: null,
  conversationId: "money",
  createdAt: AT,
  errorReason: null,
  handoffId: "handoff",
  id: "export",
  manifestSha256: null,
  redactedItemCount: 0,
  requestedByParticipantId: "alice",
  schemaVersion: "nech.handoff.v1",
  status: "ready",
  updatedAt: AT,
};

test.each([
  [{}, "Ready.", "file", false],
  [{ status: "pending" }, "Nech makes it now.", null, true],
  [{ artefactScanStatus: "scanning" }, "The virus check runs.", null, true],
  [
    { artefactScanStatus: "quarantined" },
    "The virus check stopped this file.",
    null,
    false,
  ],
  [
    { status: "failed", errorReason: "too large" },
    "Not made: too large",
    null,
    false,
  ],
] as const)(
  "[control:b06-export-words] only a ZIP file that passed the virus check has a download (%#)",
  (over, text, artefactId, isMoving) => {
    expect(describeExport({ ...made, ...over })).toEqual({
      text,
      artefactId,
      isMoving,
    });
  },
);

test("[control:b06-package-words] a hidden item says why, and a fact says when it is not true any more", () => {
  expect(describeHidden("access_lost")).toBe(
    "You cannot see this, because you are not in its chat.",
  );
  expect(describeFactNow("active")).toBeNull();
  expect(describeFactNow("disputed")).toBe("Somebody says that this is wrong.");
});
