import type { GetArtefactResponseDto } from "@nech/contracts";
import { stateOfScan } from "./file-words";
import type { SentPicture } from "./shared-files";

export type LibraryPicture = SentPicture & {
  readonly file: SentPicture["file"] & { readonly state: "ready" | "checking" };
};

export function libraryPictureOf(
  detail: GetArtefactResponseDto | null,
): LibraryPicture | null {
  if (detail?.picture === undefined) return null;
  const { artefact, picture, contentVersionNumber } = detail;
  if (contentVersionNumber !== artefact.latestVersionNumber) return null;
  const version = detail.versions.find(
    (v) =>
      v.artefactId === artefact.id && v.versionNumber === contentVersionNumber,
  );
  if (version === undefined) return null;
  const state = stateOfScan({
    scanStatus: version.scanStatus,
    scanVerdict: version.scanVerdict,
    revoked: artefact.revokedAt !== null || version.revokedAt !== null,
  });
  if (state !== "checking" && state !== "ready") return null;
  return {
    key: version.id,
    shape: picture,
    sender: `Version ${version.versionNumber}`,
    postedAt: version.createdAt,
    file: {
      type: "artefact_ref",
      artefactId: artefact.id,
      versionId: version.id,
      versionNumber: version.versionNumber,
      filename: version.filename,
      detectedMimeType: version.detectedMimeType,
      sizeBytes: version.sizeBytes,
      sha256: version.sha256,
      state,
      picture,
    },
  };
}
