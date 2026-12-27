import { EXPECTED_WORKSPACE_ID_HEADER } from "./active-workspace";
import type { SendOutcome } from "./chat-memory";
import type { ChatScope } from "./chat-scope";
import type { ChosenFile } from "./chosen-files";
import type {
  FileSending,
  FileSendingEffects,
  ScansOutcome,
  StoredFile,
  UploadOutcome,
} from "./file-sending";
import { APP_UPLOAD_MAX_BYTES, limitWords, type FileScan } from "./file-words";
import {
  parseGetArtefactResponse,
  parsePublishArtefactResponse,
} from "./m4-client-model";
import type { PendingSubmission } from "./pending-send";
import { readApiErrorDto, readJsonSafe } from "./shared";
import { toShownPicture } from "./shown-picture";
import { fetchWorkspaceApi } from "./workspace-fetch";

const UPLOAD_TIMEOUT_MS = 120_000;
const READ_TIMEOUT_MS = 15_000;
const TITLE_MAX_CHARACTERS = 200;
const NO_ACCESS: ReadonlySet<number> = new Set([403, 404]);

function refusalWords(payload: unknown): string {
  switch (readApiErrorDto(payload)?.code) {
    case "QUOTA_EXCEEDED":
      return "This workspace has no space left for files";
    default:
      return "Nech did not take this file";
  }
}

function pathOf({ workspaceSlug }: ChatScope): string {
  return `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts`;
}

function headersOf({ workspaceId }: ChatScope): Record<string, string> {
  return {
    accept: "application/json",
    [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
  };
}

interface FullAnswer {
  readonly status: number;
  readonly ok: boolean;
  readonly payload: unknown;
}

async function fetchInTime(
  path: string,
  init: RequestInit,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<FullAnswer> {
  const control = new AbortController();
  const stop = () => control.abort();
  const timer = setTimeout(stop, timeoutMs);
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    const response = await fetchWorkspaceApi(path, {
      ...init,
      signal: control.signal,
    });
    const payload = await readJsonSafe(response);
    return { status: response.status, ok: response.ok, payload };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

async function isReadable(file: File): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

async function upload(
  scope: ChatScope,
  chosen: ChosenFile,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<UploadOutcome> {
  const { file: content, name: chosenName } = chosen;
  if (content === null)
    return {
      kind: "refused",
      reason: "This file is gone. Write a new message with it",
    };
  if (!(await isReadable(content)))
    return {
      kind: "refused",
      reason: "This file changed after you chose it. Add it again",
    };
  const { file, name } = await toShownPicture({
    file: content,
    name: chosenName,
  });
  if (file.size > APP_UPLOAD_MAX_BYTES)
    return { kind: "refused", reason: limitWords(file.size) };
  const form = new FormData();
  form.append("file", file, name);
  form.append("title", [...name].slice(0, TITLE_MAX_CHARACTERS).join(""));
  form.append("conversationId", scope.conversationId);
  form.append("idempotencyKey", idempotencyKey);
  try {
    const response = await fetchInTime(
      pathOf(scope),
      { method: "POST", headers: headersOf(scope), body: form },
      signal,
      UPLOAD_TIMEOUT_MS,
    );
    if (response.status === 401) return { kind: "signed-out" };
    if (NO_ACCESS.has(response.status)) return { kind: "no-access" };
    if (response.status === 503 || response.status === 429)
      return { kind: "busy" };
    if (response.status >= 500) return { kind: "no-answer" };
    if (!response.ok)
      return { kind: "refused", reason: refusalWords(response.payload) };
    const stored = parsePublishArtefactResponse(response.payload);
    return stored === undefined
      ? { kind: "no-answer" }
      : {
          kind: "stored",
          stored: {
            artefactId: stored.artefact.id,
            versionId: stored.version.id,
          },
        };
  } catch {
    return { kind: "no-answer" };
  }
}

type ScanAnswer =
  | { readonly kind: "scan"; readonly scan: FileScan }
  | { readonly kind: "no-access" }
  | { readonly kind: "no-answer" }
  | { readonly kind: "signed-out" };

async function readScan(
  scope: ChatScope,
  { artefactId, versionId }: StoredFile,
  signal: AbortSignal,
): Promise<ScanAnswer> {
  try {
    const response = await fetchInTime(
      `${pathOf(scope)}/${encodeURIComponent(artefactId)}`,
      { method: "GET", cache: "no-store", headers: headersOf(scope) },
      signal,
      READ_TIMEOUT_MS,
    );
    if (response.status === 401) return { kind: "signed-out" };
    if (NO_ACCESS.has(response.status)) return { kind: "no-access" };
    const found = parseGetArtefactResponse(response.payload);
    const version = found?.versions.find(({ id }) => id === versionId);
    if (!response.ok || found === undefined || version === undefined)
      return { kind: "no-answer" };
    return {
      kind: "scan",
      scan: {
        scanStatus: version.scanStatus,
        scanVerdict: version.scanVerdict,
        revoked:
          found.artefact.revokedAt !== null || version.revokedAt !== null,
      },
    };
  } catch {
    return { kind: "no-answer" };
  }
}

async function readScans(
  scope: ChatScope,
  waiting: readonly StoredFile[],
  signal: AbortSignal,
): Promise<ScansOutcome> {
  const answers = await Promise.all(
    waiting.map(async (stored) => ({
      versionId: stored.versionId,
      answer: await readScan(scope, stored, signal),
    })),
  );
  if (answers.some(({ answer }) => answer.kind === "signed-out"))
    return { kind: "signed-out" };
  const scans = new Map(
    answers.flatMap(({ versionId, answer }) =>
      answer.kind === "scan" ? [[versionId, answer.scan] as const] : [],
    ),
  );
  if (scans.size > 0) return { kind: "read", scans };
  return answers.some(({ answer }) => answer.kind === "no-access")
    ? { kind: "no-access" }
    : { kind: "no-answer" };
}

async function takeBack(
  scope: ChatScope,
  { artefactId }: StoredFile,
): Promise<boolean> {
  try {
    const response = await fetchInTime(
      `${pathOf(scope)}/${encodeURIComponent(artefactId)}`,
      {
        method: "POST",
        headers: { ...headersOf(scope), "content-type": "application/json" },
        body: JSON.stringify({ action: "revoke" }),
      },
      new AbortController().signal,
      READ_TIMEOUT_MS,
    );
    return response.ok;
  } catch {
    return false;
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end, { once: true });
  });
}

export const browserFileEffects = {
  upload,
  readScans,
  takeBack,
  wait,
} as const satisfies Partial<FileSendingEffects>;

export function sendWithFiles(
  files: FileSending,
  sendMessage: (
    scope: ChatScope,
    submission: PendingSubmission,
  ) => Promise<SendOutcome>,
) {
  return async (
    scope: ChatScope,
    submission: PendingSubmission,
    signal: AbortSignal,
    tellMessageGoesOut: () => Promise<void>,
  ): Promise<SendOutcome> => {
    const chosen = submission.files ?? [];
    if (chosen.length === 0) {
      await tellMessageGoesOut();
      return sendMessage(scope, submission);
    }
    const prepared = await files.prepare(scope, chosen, signal);
    switch (prepared.kind) {
      case "stopped":
      case "signed-out":
        return prepared;
      case "no-access":
        return {
          kind: "failed",
          reason: "You cannot write in this chat any more.",
          mayHaveArrived: false,
          isRefused: true,
        };
      case "failed":
        return { ...prepared, mayHaveArrived: false };
      case "ready": {
        if (signal.aborted) return { kind: "stopped" };
        await tellMessageGoesOut();
        const outcome = await sendMessage(scope, {
          ...submission,
          artefactVersionIds: [
            ...(submission.artefactVersionIds ?? []),
            ...prepared.versionIds,
          ],
        });
        if (outcome.kind === "sent") files.release(chosen);
        return outcome;
      }
      default: {
        const unhandled: never = prepared;
        return unhandled;
      }
    }
  };
}
