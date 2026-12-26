import {
  removeHiddenCharacters,
  WORDS_BEFORE_A_SENDER,
  type UploadSenderKind,
} from "@nech/contracts";
import { isRecord, readApiError } from "./shared";

const UPLOAD_ADDRESS_STATES = [
  "open",
  "checking",
  "ready",
  "refused",
  "removed",
] as const;
export type UploadAddressState = (typeof UPLOAD_ADDRESS_STATES)[number];

export interface UploadAddress {
  readonly senderWords: string;
  readonly senderName: string;
  readonly chatName: string;
  readonly isChatNamed: boolean;
  readonly workspaceName: string;
  readonly filename: string;
  readonly state: UploadAddressState;
  readonly expiresAt: string;
  readonly maxBytes: number;
}

export interface OpenUploadPage {
  readonly kind: "open";
  readonly address: UploadAddress;
  readonly problem: string | null;
  readonly file: File | null;
  readonly mayBeSaved: boolean;
}

export type UploadPageState =
  | { readonly kind: "loading" }
  | { readonly kind: "no_link" }
  | { readonly kind: "sent_before" }
  | { readonly kind: "ended"; readonly wasSent: boolean }
  | { readonly kind: "unreachable"; readonly words: string }
  | OpenUploadPage
  | {
      readonly kind: "sending";
      readonly address: UploadAddress;
      readonly filename: string;
      readonly percent: number;
    }
  | {
      readonly kind: "stored";
      readonly address: UploadAddress;
      readonly isStillWatched: boolean;
      readonly isSentHere: boolean;
    };

export type UploadAnswer =
  | { readonly kind: "no_answer"; readonly afterMs: number }
  | {
      readonly kind: "answer";
      readonly status: number;
      readonly retryAfter: string | null;
      readonly body: unknown;
    };

const UPLOAD_SENDER_KINDS = ["person", "ai", "guest"] as const;
const TOKEN_PATTERN = /^#(nech_upl_[A-Za-z0-9_-]{65})$/;
const FIRST_LOOK_AT_THE_SPEED_MS = 15_000;
export const SENT_HASH = "#sent";

export function uploadTokenOf(hash: string): string | null {
  return TOKEN_PATTERN.exec(hash)?.[1] ?? null;
}

export function sentFilename(name: string): string {
  return nameWords(name).replace(/[\\/]/g, "-") || "file";
}

export function nameWords(name: string): string {
  return removeHiddenCharacters(name).replace(/\s+/g, " ").trim();
}

function chatNameOf(kind: unknown, name: unknown): string | null {
  switch (kind) {
    case "public_channel":
    case "private_channel":
      return typeof name === "string" ? `#${nameWords(name)}` : null;
    case "dm":
      return "a direct message";
    case "group_dm":
      return "a group chat";
    default:
      return null;
  }
}

const SENDER_WORDS = new Map<unknown, string>(
  Object.entries(WORDS_BEFORE_A_SENDER),
);

export function readUploadAddressOwner(value: unknown): {
  readonly uploadAddressOwner?: {
    readonly name: string;
    readonly kind: UploadSenderKind | null;
  };
} {
  if (!isRecord(value) || typeof value.name !== "string") return {};
  const kind = UPLOAD_SENDER_KINDS.find((known) => known === value.kind);
  return { uploadAddressOwner: { name: value.name, kind: kind ?? null } };
}

export function parseUploadAddress(body: unknown): UploadAddress | null {
  if (!isRecord(body)) return null;
  const chatName = chatNameOf(body.conversationKind, body.conversationName);
  const senderWords = SENDER_WORDS.get(body.senderKind);
  const state = UPLOAD_ADDRESS_STATES.find((known) => known === body.state);
  if (
    chatName === null ||
    senderWords === undefined ||
    state === undefined ||
    typeof body.workspaceName !== "string" ||
    typeof body.senderName !== "string" ||
    typeof body.filename !== "string" ||
    typeof body.expiresAt !== "string" ||
    typeof body.maxBytes !== "number"
  )
    return null;
  return {
    senderWords,
    senderName: nameWords(body.senderName),
    chatName,
    isChatNamed: chatName.startsWith("#"),
    workspaceName: nameWords(body.workspaceName),
    filename: nameWords(body.filename),
    state,
    expiresAt: body.expiresAt,
    maxBytes: body.maxBytes,
  };
}

function waitWords(retryAfter: string | null): string {
  const seconds = Number(retryAfter ?? "60");
  if (!Number.isFinite(seconds) || seconds <= 60) return "in one minute";
  const minutes = Math.ceil(seconds / 60);
  return `in ${minutes} minutes`;
}

function tooManyWords(retryAfter: string | null): string {
  return `Nech takes no more tries at this moment. Try again ${waitWords(retryAfter)}, or ask your AI for a new link.`;
}

export function uploadProblem(answer: UploadAnswer): string {
  if (answer.kind === "no_answer")
    return answer.afterMs >= FIRST_LOOK_AT_THE_SPEED_MS
      ? "The connection broke, or it is too slow for this file. Use Wi-Fi, or send the file again. Nech never saves it two times."
      : "The connection broke. Send the file again. Nech never saves it two times.";
  switch (answer.status) {
    case 409:
      return "This link has a file already. Ask your AI to look at it. Your AI can also give you a new link.";
    case 413:
      return "This file is too large. Choose a file of up to 25 MB.";
    case 429:
      return tooManyWords(answer.retryAfter);
    case 503:
      return "Nech takes no more files at this moment. Send the file again in one minute. Nech never saves it two times.";
    default:
      return readApiError(
        answer.body,
        "Nech could not save the file. Send it again.",
      );
  }
}

export function stateAfterLook(answer: UploadAnswer): UploadPageState {
  if (answer.kind === "answer") {
    if (answer.status === 404) return { kind: "ended", wasSent: false };
    const address =
      answer.status === 200 ? parseUploadAddress(answer.body) : null;
    if (address !== null)
      return address.state === "open"
        ? {
            kind: "open",
            address,
            problem: null,
            file: null,
            mayBeSaved: false,
          }
        : { kind: "stored", address, isStillWatched: true, isSentHere: false };
  }
  return {
    kind: "unreachable",
    words:
      answer.kind === "answer" && answer.status === 429
        ? tooManyWords(answer.retryAfter)
        : "Nech did not answer. Check your connection.",
  };
}

function provesThatNothingIsThere(answer: UploadAnswer): boolean {
  if (answer.kind === "no_answer") return false;
  const isBusy = answer.status === 503 && answer.retryAfter !== null;
  return answer.status < 500 || isBusy;
}

export function stateAfterUpload(
  { address, mayBeSaved }: OpenUploadPage,
  file: File,
  answer: UploadAnswer,
): UploadPageState {
  if (answer.kind === "answer") {
    if (answer.status === 404) return { kind: "ended", wasSent: mayBeSaved };
    if (answer.status === 200 || answer.status === 201) {
      const filename = isRecord(answer.body) ? answer.body.filename : null;
      return {
        kind: "stored",
        address: {
          ...address,
          filename:
            typeof filename === "string"
              ? nameWords(filename)
              : address.filename,
          state: "checking",
        },
        isStillWatched: true,
        isSentHere: true,
      };
    }
  }
  return {
    kind: "open",
    address,
    problem: uploadProblem(answer),
    file,
    mayBeSaved: mayBeSaved || !provesThatNothingIsThere(answer),
  };
}
