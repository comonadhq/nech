import { NECH_COMPANY } from "@nech/contracts";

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
