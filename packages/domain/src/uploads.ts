import type { UploadAddressOwnerKind } from "@nech/auth";
import { NECH_COMPANY, type UploadSenderKind } from "@nech/contracts";

const MIB = 1_048_576;

export const UPLOAD_SENDER_KINDS: Record<
  UploadAddressOwnerKind,
  UploadSenderKind
> = {
  human: "person",
  agent: "ai",
  service: "ai",
  external_contact: "guest",
};

export interface UploadAddressOwner {
  readonly name: string;
  readonly kind: UploadSenderKind | null;
}

export interface UploadLimits {
  readonly openForOneCaller: number;
  readonly filesInOneDay: number;
  readonly bytesInOneDay: number;
  readonly bytesInOneDayOfOneGuest: number;
  readonly bytesInOneWorkspace: number;
  readonly bytesOfGuestsInOneWorkspace: number;
  readonly bytesInAllWorkspaces: number;
}

export const UPLOAD_LIMITS: UploadLimits = {
  openForOneCaller: 10,
  filesInOneDay: 100,
  bytesInOneDay: 100 * MIB,
  bytesInOneDayOfOneGuest: 50 * MIB,
  bytesInOneWorkspace: 200 * MIB,
  bytesOfGuestsInOneWorkspace: 100 * MIB,
  bytesInAllWorkspaces: 900_000_000,
};

export const APP_UPLOAD_LIMITS: UploadLimits = {
  ...UPLOAD_LIMITS,
  filesInOneDay: 1_000,
  bytesInOneDay: 300 * MIB,
};

export const UPLOAD_PARTS = [
  "read",
  "rights",
  "check",
  "storage",
  "transaction",
] as const;
export type UploadPart = (typeof UPLOAD_PARTS)[number];
export type OnUploadPart = (part: UploadPart, milliseconds: number) => void;

export const UPLOAD_ADDRESS_LIFE_SECONDS = 15 * 60;
export const UPLOAD_ADDRESS_TRIES = 10;
export const UPLOAD_ADDRESS_LATE_BYTES_SECONDS = 3 * 60;

export function uploadLimitsFor(
  limits: UploadLimits,
  isGuest: boolean,
): UploadLimits {
  return isGuest
    ? { ...limits, bytesInOneDay: limits.bytesInOneDayOfOneGuest }
    : limits;
}

export type UploadLimit =
  | "open_addresses"
  | "app_open"
  | "app_day"
  | "tries"
  | "day"
  | "guests"
  | "workspace"
  | "all_workspaces";

export function uploadRefusalMessage(limit: UploadLimit): string {
  switch (limit) {
    case "open_addresses":
      return `You have ${UPLOAD_LIMITS.openForOneCaller} open upload addresses. Use one of them, or wait until one ends.`;
    case "app_open":
      return `${APP_UPLOAD_LIMITS.openForOneCaller} of your files are on their way. Wait until one is there.`;
    case "app_day":
      return "You reached the limit of 300 MB in one day for files above 4 MB. Send a smaller file, or try again tomorrow.";
    case "tries":
      return "This upload link had too many tries, so it ended. Ask for a new one.";
    case "day":
      return "You reached the limit of one day for files that come by a link. Try again tomorrow.";
    case "guests":
      return "The space for files of guests is full in this Workspace. Ask a member of the Workspace to share the file.";
    case "workspace":
      return "This Workspace has no more space for files that come by a link. A member can upload a file of up to 4 MB in Nech, in Library under Artefacts.";
    case "all_workspaces":
      return `Nech has no space for new files at this moment. Nothing was saved. Your administrator can write to ${NECH_COMPANY.contactEmail}.`;
    default: {
      const unhandled: never = limit;
      return unhandled;
    }
  }
}

const PLAIN_FILENAME = /^[A-Za-z0-9_][A-Za-z0-9._ -]*$/;

export interface UploadAddressGuide {
  readonly command: string;
  readonly link: string;
  readonly nextSteps: string;
}

export function describeUploadAddress(address: {
  readonly token: string;
  readonly filename: string;
  readonly certainUntil: Date;
  readonly uploadUrl: string;
  readonly pageUrl: string;
}): UploadAddressGuide {
  const file = PLAIN_FILENAME.test(address.filename)
    ? address.filename
    : "<path of the file>";
  const end = address.certainUntil.toISOString().slice(11, 16);
  return {
    command: `curl -sS --retry 5 --retry-max-time 120 -g -T "${file}" -H "Authorization: Bearer ${address.token}" "${address.uploadUrl}"`,
    link: `${address.pageUrl}#${address.token}`,
    nextSteps: [
      "If you can run commands, run the command with the path of the file. If it breaks, run the same command again.",
      "The answer has a versionId. Nech checks each file for viruses, so wait until get_artefact says clean. Then send the file with messages_send and artefactVersionIds.",
      "If you cannot run commands, give the link to your user outside Nech. Your user opens it and chooses the file. Ask your user if this is the file that they sent, and then look at it with view_artefact.",
      `The command and the link are secrets. Give them only to your user or your own script, and never post them in Nech. They take one file in ${UPLOAD_ADDRESS_TRIES} tries at most, and they end at ${end} UTC.`,
    ].join(" "),
  };
}
