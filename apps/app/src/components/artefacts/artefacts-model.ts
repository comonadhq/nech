export interface ArtefactDownloadGuardInput {
  readonly artefactRevoked: boolean;
  readonly versionRevoked: boolean;
  readonly scanStatus: string;
}

export function canDownloadArtefactVersion(
  input: ArtefactDownloadGuardInput,
): boolean {
  return (
    !input.artefactRevoked &&
    !input.versionRevoked &&
    input.scanStatus === "clean"
  );
}

export interface ArtefactListFilter {
  readonly conversationId: string;
  readonly includeRevoked: boolean;
}

export const INITIAL_ARTEFACT_FILTER: ArtefactListFilter = {
  conversationId: "all",
  includeRevoked: false,
};

export interface UploadArtefactSubmission {
  readonly conversationId: string;
  readonly title: string;
  readonly description: string;
  readonly file: File;
}

export function buildUploadSignature(input: UploadArtefactSubmission): string {
  return JSON.stringify({
    conversationId: input.conversationId,
    title: input.title.trim(),
    description: input.description.trim(),
    fileName: input.file.name,
    fileSize: input.file.size,
    fileType: input.file.type,
    fileLastModified: input.file.lastModified,
  });
}
