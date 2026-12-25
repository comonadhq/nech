import type { ArtefactScanStatus } from "./m4-client-model";

export const APP_UPLOAD_MAX_BYTES = 4_000_000;

function megabytes(bytes: number): string {
  return `${Math.ceil(bytes / 100_000) / 10} MB`;
}

export function appUploadRefusal(file: {
  readonly name: string;
  readonly size: number;
}): string | null {
  if (file.size <= APP_UPLOAD_MAX_BYTES) return null;
  return `${file.name} has ${megabytes(file.size)}. The app takes files of up to ${megabytes(APP_UPLOAD_MAX_BYTES)}. Choose a smaller file.`;
}

export interface FileStateWords {
  readonly label: string;
  readonly reason: string | null;
}

function refusedFileWords(scanVerdict: string | null): FileStateWords {
  if (scanVerdict?.startsWith("MIME_SPOOFING_DETECTED") === true) {
    return {
      label: "wrong file type",
      reason:
        "The content did not match the type of the file, so Nech deleted it. Upload the file again. If Nech deletes it again, save it in a different format first.",
    };
  }
  if (scanVerdict?.startsWith("MALWARE_EXECUTABLE") === true) {
    return {
      label: "program file",
      reason:
        "This file is a program for Windows, macOS or Linux. Nech does not share such files, so it deleted this one.",
    };
  }
  return {
    label: "virus found",
    reason: "Nech found a virus in this file and deleted the file.",
  };
}

export function fileStateWords(input: {
  readonly scanStatus: ArtefactScanStatus;
  readonly scanVerdict: string | null;
  readonly revoked: boolean;
}): FileStateWords {
  if (input.revoked) return { label: "revoked", reason: null };
  switch (input.scanStatus) {
    case "pending":
    case "scanning":
    case "clean":
      return { label: input.scanStatus, reason: null };
    case "quarantined":
      return refusedFileWords(input.scanVerdict);
    case "scan_failed":
      return {
        label: "check failed",
        reason:
          "Nech could not check this file for viruses, so nobody can open it. Upload the file again.",
      };
    default: {
      const unhandled: never = input.scanStatus;
      return unhandled;
    }
  }
}
