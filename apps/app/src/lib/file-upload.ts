import type { ChatScope, SendOutcome } from "./chat-memory";
import type { ChosenFile } from "./chosen-files";
import type {
  FileSending,
  FileSendingEffects,
  PreparedFiles,
  ScansOutcome,
  StoredFile,
  UploadInParts,
  UploadOutcome,
} from "./file-sending";
import {
  fetchInTime,
  headersOf,
  NO_ACCESS,
  pathOf,
  postInTime,
  READ_TIMEOUT_MS,
  refusalWords,
  titleWords,
  wait,
} from "./file-calls";
import { APP_UPLOAD_MAX_BYTES, type FileScan } from "./file-words";
import { createLargeUploads } from "./large-upload";
import { browserLargeUploadEffects, lookForFile } from "./large-upload-client";
import {
  parseGetArtefactResponse,
  parsePublishArtefactResponse,
} from "./m4-client-model";
import { checkPhoto, CHANGED_FILE, isReadable } from "./photo-check";
import type { PendingSubmission } from "./pending-send";
import { refusalAsItIs, toShownPicture, type NamedFile } from "./shown-picture";

const UPLOAD_TIMEOUT_MS = 120_000;

const largeUploads = createLargeUploads(browserLargeUploadEffects);

async function prepare(
  chosen: ChosenFile,
): Promise<UploadOutcome | { readonly kind: "goes-out"; shown: NamedFile }> {
  try {
    const checked = await checkPhoto(chosen.file);
    if (checked.kind === "refused") return { ...checked, isFromDevice: true };
    if (!(await isReadable(chosen.file)))
      return { ...CHANGED_FILE, isFromDevice: true };
    const shown =
      chosen.library === undefined && !checked.original
        ? await toShownPicture(chosen)
        : chosen;
    const reason = refusalAsItIs(shown);
    return reason === null
      ? { kind: "goes-out", shown }
      : { kind: "refused", reason, isFromDevice: true };
  } catch {
    return { ...CHANGED_FILE, isFromDevice: true };
  }
}

async function upload(
  scope: ChatScope,
  chosen: ChosenFile,
  idempotencyKey: string,
  person: AbortSignal,
  { stop, tell }: UploadInParts,
): Promise<UploadOutcome> {
  const prepared = await prepare(chosen);
  if (prepared.kind !== "goes-out") return prepared;
  if (stop.aborted || person.aborted) return { kind: "stopped" };
  const { file, name } = prepared.shown;
  const title = chosen.library?.title.trim() || name;
  const description = chosen.library?.description.trim() ?? "";
  if (file.size > APP_UPLOAD_MAX_BYTES)
    return largeUploads.send(
      { scope, file, name, key: idempotencyKey, title, description },
      { stop, person },
      tell,
    );
  const form = new FormData();
  form.append("file", file, name);
  form.append("title", titleWords(title));
  if (description !== "") form.append("description", description);
  form.append("conversationId", scope.conversationId);
  form.append("idempotencyKey", idempotencyKey);
  try {
    const response = await fetchInTime(
      pathOf(scope),
      { method: "POST", headers: headersOf(scope), body: form },
      person,
      UPLOAD_TIMEOUT_MS,
    );
    if (response.status === 401) return { kind: "signed-out" };
    if (NO_ACCESS.has(response.status)) return { kind: "no-access" };
    if (response.status === 429) return { kind: "busy" };
    if (response.status === 503 && response.retryAfter !== null)
      return { kind: "busy" };
    if (response.status === 503 || response.status === 504)
      return { kind: "busy", why: "can-be-there" };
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
  { artefactId }: Pick<StoredFile, "artefactId">,
): Promise<boolean> {
  try {
    const response = await postInTime(
      scope,
      `/${encodeURIComponent(artefactId)}`,
      { action: "revoke" },
      new AbortController().signal,
    );
    return response.ok;
  } catch {
    return false;
  }
}

export const browserFileEffects = {
  upload,
  lookForFile,
  readScans,
  takeBack,
  wait,
} as const satisfies Partial<FileSendingEffects>;

function preparationFailure(
  prepared: Exclude<PreparedFiles, { kind: "ready" }>,
): SendOutcome {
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
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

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
    tellMessageGoesOut: () => void,
  ): Promise<SendOutcome> => {
    const chosen = submission.files ?? [];
    if (chosen.length === 0) {
      tellMessageGoesOut();
      return sendMessage(scope, submission);
    }
    const prepared = await files.prepare(scope, chosen, signal);
    if (prepared.kind !== "ready") return preparationFailure(prepared);
    if (signal.aborted) return { kind: "stopped" };
    tellMessageGoesOut();
    const outcome = await sendMessage(scope, {
      ...submission,
      artefactVersionIds: [
        ...(submission.artefactVersionIds ?? []),
        ...prepared.versionIds,
      ],
    });
    if (outcome.kind === "sent") files.release(chosen);
    if (outcome.kind === "failed" && outcome.isFileGone === true) {
      const checked = await files.recheck(scope, chosen, signal);
      if (checked.kind !== "ready") return preparationFailure(checked);
    }
    return outcome;
  };
}
