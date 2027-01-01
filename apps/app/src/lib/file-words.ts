import type { ArtefactRefBlockDto } from "@nech/contracts";
import type { ArtefactScanStatus } from "./m4-client-model";

export const APP_UPLOAD_MAX_BYTES = 4_000_000;
export const CHAT_FILE_MAX_BYTES = 26_214_400;
export const CHAT_FILE_MAX_WORDS = "25 MB";
export const BROKEN_WORDS = "The connection broke. Try again";
export const BUSY_WORDS =
  "Nech takes no more files at this moment. Try again in one minute";
export const UNKNOWN_WORDS =
  "Nech does not know if this file arrived. It is safe to try again";
export const ARCHIVED_WORDS =
  "This channel is archived, so nobody can send a file there";
export const NO_SPACE_WORDS = "This workspace has no space left for files";
export const READ_ONLY_WORDS =
  "This workspace is read-only now, so nobody can add a file";
export const NOT_TAKEN_WORDS = "Nech did not take this file";
export const ADD_AGAIN_WORDS = `${NOT_TAKEN_WORDS}. Add it again`;

function megabytes(bytes: number): string {
  return `${Math.ceil(bytes / 100_000) / 10} MB`;
}

const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export function fileNameWords(filename: string): string {
  return filename.replace(DIRECTION_MARKS, "");
}

export function fileSizeWords(bytes: number): string {
  if (bytes < 1_000) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  const kilobytes = Math.round(bytes / 1_000);
  return kilobytes < 1_000 ? `${kilobytes} KB` : megabytes(bytes);
}

export function limitWords(bytes: number): string {
  return `${fileSizeWords(bytes)}. The limit is ${CHAT_FILE_MAX_WORDS}`;
}

export function drawingWords(bytes: number): string {
  return `${fileSizeWords(bytes)}. The limit for an SVG is ${fileSizeWords(APP_UPLOAD_MAX_BYTES)}`;
}

export function keptPlaceWords(bytes: number): string {
  return `${fileSizeWords(bytes)}. This type of picture can have up to ${fileSizeWords(APP_UPLOAD_MAX_BYTES)}, because Nech cannot remove the place where it was made`;
}

export function guestFileRefusal({
  name,
  size,
}: {
  readonly name: string;
  readonly size: number;
}): string | null {
  if (size === 0) return `${name} is empty. Choose a different file.`;
  return size <= APP_UPLOAD_MAX_BYTES
    ? null
    : `${name} has ${megabytes(size)}. This page takes files of up to ${megabytes(APP_UPLOAD_MAX_BYTES)}. Choose a smaller file.`;
}

export type SharedFileState = NonNullable<ArtefactRefBlockDto["state"]>;
export type RefusedFileState = Exclude<SharedFileState, "checking" | "ready">;

export const CLOSED_FILE_WORDS = "You cannot open this file";
export const PICTURE_FAILURE_WORDS = "This picture did not load";
export const PICTURE_CHECK_WORDS = "Shows here after the virus check";
export const FILE_CHECK_WORDS = "Opens after the virus check";

interface RefusedFileWords {
  readonly label: string;
  readonly sentence: string;
  readonly nextStep: string | null;
}

const REFUSED_FILE_WORDS: Readonly<Record<RefusedFileState, RefusedFileWords>> =
  {
    wrong_type: {
      label: "wrong file type",
      sentence:
        "The content did not match the type of the file, so Nech deleted it",
      nextStep:
        "Upload the file again. If Nech deletes it again, save it in a different format first.",
    },
    program: {
      label: "program file",
      sentence:
        "This file is a program for Windows, macOS or Linux, so Nech deleted it",
      nextStep: null,
    },
    virus: {
      label: "virus found",
      sentence: "Nech found a virus and deleted the file",
      nextStep: null,
    },
    check_failed: {
      label: "check failed",
      sentence:
        "Nech could not check this file for viruses, so nobody can open it",
      nextStep: "Upload the file again.",
    },
    revoked: {
      label: "revoked",
      sentence: "Somebody took this file back, so nobody can open it",
      nextStep: null,
    },
  };

export function refusedFileSentence(state: RefusedFileState): string {
  return REFUSED_FILE_WORDS[state].sentence;
}

export interface FileStateWords {
  readonly label: string;
  readonly reason: string | null;
}

export interface FileScan {
  readonly scanStatus: ArtefactScanStatus;
  readonly scanVerdict: string | null;
  readonly revoked: boolean;
}

export function stateOfScan(scan: FileScan): SharedFileState {
  if (scan.revoked) return "revoked";
  switch (scan.scanStatus) {
    case "pending":
    case "scanning":
      return "checking";
    case "clean":
      return "ready";
    case "scan_failed":
      return "check_failed";
    case "quarantined":
      if (scan.scanVerdict?.startsWith("MIME_SPOOFING_DETECTED") === true) {
        return "wrong_type";
      }
      return scan.scanVerdict?.startsWith("MALWARE_EXECUTABLE") === true
        ? "program"
        : "virus";
    default: {
      const unhandled: never = scan.scanStatus;
      return unhandled;
    }
  }
}

export function fileStateWords(scan: FileScan): FileStateWords {
  const state = stateOfScan(scan);
  if (state === "checking" || state === "ready") {
    return { label: scan.scanStatus, reason: null };
  }
  const { label, sentence, nextStep } = REFUSED_FILE_WORDS[state];
  if (state === "revoked") return { label, reason: null };
  return {
    label,
    reason: nextStep === null ? `${sentence}.` : `${sentence}. ${nextStep}`,
  };
}
