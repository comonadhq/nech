import type { GetHandoffResponseDto } from "@nech/contracts";

type Item = GetHandoffResponseDto["items"][number];
type HiddenReason = Extract<Item, { redacted: true }>["reason"];
type Fact = Extract<
  NonNullable<GetHandoffResponseDto["manifest"]["memories"]>[number],
  { redacted: false }
>;
export type HandoffExport = GetHandoffResponseDto["exports"][number];

export function describeHidden(reason: HiddenReason): string {
  switch (reason) {
    case "access_lost":
      return "You cannot see this, because you are not in its chat.";
    case "deleted":
      return "This was deleted.";
    case "revoked":
      return "This file was taken back.";
    case "quarantined":
      return "The virus check stopped this file.";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export function describeFactNow(status: Fact["currentStatus"]): string | null {
  switch (status) {
    case "active":
      return null;
    case "disputed":
      return "Somebody says that this is wrong.";
    case "superseded":
      return "There is a newer fact now.";
    case "archived":
      return "This fact is in the archive now.";
    case "proposed":
      return "Nobody confirmed this yet.";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export interface ExportWords {
  readonly text: string;
  readonly artefactId: string | null;
  readonly isMoving: boolean;
}

export function describeExport({
  status,
  artefactId,
  artefactScanStatus,
  errorReason,
}: HandoffExport): ExportWords {
  const stopped = (text: string): ExportWords => ({
    text,
    artefactId: null,
    isMoving: false,
  });
  const moving = (text: string): ExportWords => ({
    ...stopped(text),
    isMoving: true,
  });
  if (status === "failed")
    return stopped(
      errorReason === null ? "Not made." : `Not made: ${errorReason}`,
    );
  if (status !== "ready") return moving("Nech makes it now.");
  switch (artefactScanStatus) {
    case "clean":
      return { text: "Ready.", artefactId, isMoving: false };
    case "quarantined":
      return stopped("The virus check stopped this file.");
    case "scan_failed":
      return stopped("The virus check did not work. Make a new one.");
    case "pending":
    case "scanning":
    case null:
      return moving("The virus check runs.");
    default: {
      const unhandled: never = artefactScanStatus;
      return unhandled;
    }
  }
}
