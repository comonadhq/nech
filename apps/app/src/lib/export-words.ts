import { NECH_COMPANY } from "@nech/contracts";
import type { ListWorkspaceExportsResponseDto } from "@nech/contracts/schemas";

type ExportRow = ListWorkspaceExportsResponseDto["exports"][number];

export type KnownExports = readonly ExportRow[] | "loads" | "unknown";

interface ExportEnd {
  readonly status: string;
  readonly expiresAt: string | null;
}

function dayWords(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function exportFailureWords(
  errorCode: string | null,
  exports: readonly ExportEnd[],
): string {
  switch (errorCode) {
    case "older_export_takes_space": {
      const [nextEnd] = exports
        .flatMap(({ status, expiresAt }) =>
          status === "ready" && expiresAt !== null ? [expiresAt] : [],
        )
        .sort();
      return nextEnd === undefined
        ? "An older export still took the space. Make a new one."
        : `An older export still takes the space. It ends on ${dayWords(nextEnd)}. Then make a new one.`;
    }
    case "no_space":
      return `Nech has no space for new files at this moment. Write to ${NECH_COMPANY.contactEmail}.`;
    case "archive_too_large":
      return `This Workspace is too large for one export. Write to ${NECH_COMPANY.contactEmail}.`;
    case "deletion_due":
      return "Nech deletes this Workspace now, so it makes no export.";
    default:
      return "Nech could not make this export. Make a new one.";
  }
}

const NAMES_OF_MISSING = "The file manifest.json in the ZIP names them.";

export function exportGapWords(
  row: Pick<ExportRow, "status" | "binariesTruncated">,
  canDownload: boolean,
): string | null {
  if (row.status !== "ready" || !row.binariesTruncated) return null;
  const words =
    "This export is not complete. Some files did not fit, because an export holds about 100 MB of files.";
  return canDownload ? `${words} ${NAMES_OF_MISSING}` : words;
}

const NOT_READY: ReadonlySet<string> = new Set(["pending", "exporting"]);

export function exportsBeforeDeletionWords(
  exports: KnownExports,
  viewerParticipantId: string,
  nowMs: number,
): string {
  if (exports === "loads") return "Nech looks at your exports.";
  if (exports === "unknown")
    return "Nech cannot read your exports now. Look at Exports before you delete.";
  const newest = exports
    .filter(
      ({ status, requestedByParticipantId, expiresAt }) =>
        requestedByParticipantId === viewerParticipantId &&
        (NOT_READY.has(status) ||
          (status === "ready" &&
            expiresAt !== null &&
            Date.parse(expiresAt) > nowMs)),
    )
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .at(0);
  if (newest === undefined)
    return "You have no export to download. If you want a copy, make one in Exports before that day.";
  if (NOT_READY.has(newest.status) || newest.expiresAt === null)
    return "Your newest export is not ready yet. Look at Exports before that day.";
  const ready = newest.binariesTruncated
    ? `is without some files. Nech deletes them too. ${NAMES_OF_MISSING}`
    : "is ready.";
  return `Your export of ${dayWords(newest.createdAt)} ${ready} Download it now. Nech deletes it on ${dayWords(newest.expiresAt)}.`;
}
