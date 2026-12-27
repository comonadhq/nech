import {
  NO_ACCESS,
  postInTime,
  TITLE_MAX_CHARACTERS,
  wait,
} from "./file-calls";
import { ADD_AGAIN_WORDS, NO_SPACE_WORDS, NOT_TAKEN_WORDS } from "./file-words";
import type {
  BytesAnswer,
  CloseAnswer,
  LargeFile,
  LargeUploadEffects,
  OpenAddress,
  PageOfUpload,
  StartAnswer,
} from "./large-upload";
import { isRecord, readApiErrorDto } from "./shared";
import type { UploadAnswer } from "./upload-address";
import { putFile } from "./upload-address-client";

const TYPE_OF_THE_API =
  /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,63}$/i;
const OTHER_FILE_WORDS =
  "Nech has a different file from this upload. Choose the file again";
const TOOK_BACK = "somebody took this file back";
const ARCHIVED_WORDS =
  "This channel is archived, so nobody can send a file there";
const SHORTEST_BUSY_WAIT_MS = 1_000;
const USUAL_BUSY_WAIT_MS = 5_000;
const LONGEST_BUSY_WAIT_MS = 60_000;

function wordsOfBytes(payload: unknown): string {
  const message = readApiErrorDto(payload)?.message ?? "";
  return message === "" ? NOT_TAKEN_WORDS : message.replace(/\.$/, "");
}

function wordsOfStart(payload: unknown): string {
  const error = readApiErrorDto(payload);
  if (error?.code === "CONFLICT")
    return error.message.endsWith("archived conversation")
      ? ARCHIVED_WORDS
      : ADD_AGAIN_WORDS;
  if (error?.code !== "QUOTA_EXCEEDED") return NOT_TAKEN_WORDS;
  if (error.message.startsWith("workspace storage")) return NO_SPACE_WORDS;
  return error.message.startsWith("workspace ")
    ? NOT_TAKEN_WORDS
    : wordsOfBytes(payload);
}

function parseStored(
  value: unknown,
): Extract<StartAnswer, { readonly kind: "stored" }> | null {
  return isRecord(value) &&
    typeof value.artefactId === "string" &&
    typeof value.versionId === "string"
    ? {
        kind: "stored",
        stored: { artefactId: value.artefactId, versionId: value.versionId },
      }
    : null;
}

export function answerOfStart(status: number, payload: unknown): StartAnswer {
  if (status === 401) return { kind: "signed-out" };
  if (NO_ACCESS.has(status)) return { kind: "no-access" };
  if (status === 429 || status === 503) return { kind: "busy" };
  if (status >= 500) return { kind: "no-answer" };
  if (readApiErrorDto(payload)?.message === TOOK_BACK) return { kind: "gone" };
  if (status >= 400) return { kind: "refused", reason: wordsOfStart(payload) };
  if (!isRecord(payload)) return { kind: "no-answer" };
  const { state, secret, uploadUrl } = payload;
  if (state === "stored") return parseStored(payload) ?? { kind: "no-answer" };
  return state === "open" &&
    typeof secret === "string" &&
    typeof uploadUrl === "string" &&
    URL.canParse(uploadUrl)
    ? { kind: "open", address: { secret, uploadUrl } }
    : { kind: "no-answer" };
}

function busyWaitOf(retryAfter: string | null): number {
  const waitMs = Number(retryAfter ?? Number.NaN) * 1_000;
  return Number.isFinite(waitMs)
    ? Math.min(Math.max(waitMs, SHORTEST_BUSY_WAIT_MS), LONGEST_BUSY_WAIT_MS)
    : USUAL_BUSY_WAIT_MS;
}

export function answerOfBytes(answer: UploadAnswer): BytesAnswer {
  if (answer.kind === "no_answer") return { kind: "broken" };
  const { status, retryAfter, body } = answer;
  if (status === 200 || status === 201)
    return parseStored(body) ?? { kind: "broken" };
  if (status === 404) return { kind: "ended" };
  if (status === 409) return { kind: "refused", reason: OTHER_FILE_WORDS };
  if (status === 429 || status === 503)
    return { kind: "busy", waitMs: busyWaitOf(retryAfter) };
  if (status >= 400 && status < 500) {
    const reason = wordsOfBytes(body);
    if (reason.startsWith("The connection broke")) return { kind: "broken" };
    return reason.startsWith("The connection is too slow")
      ? { kind: "too-slow", reason }
      : { kind: "refused", reason };
  }
  return { kind: "broken" };
}

async function start(
  { scope, file, name, key }: LargeFile,
  signal: AbortSignal,
): Promise<StartAnswer> {
  try {
    const { status, payload } = await postInTime(
      scope,
      "/uploads",
      {
        conversationId: scope.conversationId,
        idempotencyKey: key,
        title: [...name].slice(0, TITLE_MAX_CHARACTERS).join(""),
        filename: name,
        sizeBytes: file.size,
        ...(TYPE_OF_THE_API.test(file.type) ? { mimeType: file.type } : {}),
      },
      signal,
    );
    return answerOfStart(status, payload);
  } catch {
    return { kind: "no-answer" };
  }
}

async function sendBytes(
  { uploadUrl, secret }: OpenAddress,
  file: File,
  onSent: (sentBytes: number) => void,
  signal: AbortSignal,
): Promise<BytesAnswer> {
  return answerOfBytes(
    await putFile({ url: uploadUrl, token: secret, file, onSent, signal }),
  );
}

async function close({ scope, key }: LargeFile): Promise<CloseAnswer> {
  try {
    const { ok, payload } = await postInTime(
      scope,
      "/uploads/close",
      { conversationId: scope.conversationId, idempotencyKey: key },
      new AbortController().signal,
    );
    if (!ok || !isRecord(payload)) return "no-answer";
    return payload.storedArtefactId === null ? "no-file" : "file-is-there";
  } catch {
    return "no-answer";
  }
}

function keepAwake(): () => void {
  if (!("wakeLock" in navigator)) return () => undefined;
  let isWanted = true;
  let lock: WakeLockSentinel | null = null;
  const ask = async () => {
    if (!isWanted || document.visibilityState !== "visible") return;
    try {
      const next = await navigator.wakeLock.request("screen");
      if (isWanted) lock = next;
      else await next.release();
    } catch {
      lock = null;
    }
  };
  const askAgain = () => void ask();
  document.addEventListener("visibilitychange", askAgain);
  askAgain();
  return () => {
    isWanted = false;
    document.removeEventListener("visibilitychange", askAgain);
    void lock?.release().catch(() => undefined);
  };
}

const browserPage: PageOfUpload = {
  isVisible: () => document.visibilityState === "visible",
  isOnline: () => navigator.onLine,
  savesData: () =>
    "connection" in navigator &&
    isRecord(navigator.connection) &&
    navigator.connection.saveData === true,
  subscribe: (listener) => {
    document.addEventListener("visibilitychange", listener);
    window.addEventListener("online", listener);
    window.addEventListener("offline", listener);
    return () => {
      document.removeEventListener("visibilitychange", listener);
      window.removeEventListener("online", listener);
      window.removeEventListener("offline", listener);
    };
  },
  keepAwake,
};

export const browserLargeUploadEffects: LargeUploadEffects = {
  start,
  sendBytes,
  close,
  wait,
  now: () => performance.now(),
  page: browserPage,
};
