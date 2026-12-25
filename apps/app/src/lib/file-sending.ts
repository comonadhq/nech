import type { ChatScope } from "./chat-memory";
import type { ChosenFile } from "./chosen-files";
import { STOPPED_REASON } from "./outbox";
import { refusedFileSentence, stateOfScan, type FileScan } from "./file-words";

export interface StoredFile {
  readonly artefactId: string;
  readonly versionId: string;
}

export type FileProgress =
  | { readonly kind: "waiting" }
  | { readonly kind: "uploading" }
  | { readonly kind: "checking"; readonly stored: StoredFile }
  | { readonly kind: "ready"; readonly stored: StoredFile }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly stored: StoredFile | null;
      readonly mayBeStored: boolean;
    };

export type UploadOutcome =
  | { readonly kind: "stored"; readonly stored: StoredFile }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "busy" }
  | { readonly kind: "no-answer" }
  | { readonly kind: "signed-out" };

export type ScansOutcome =
  | { readonly kind: "read"; readonly scans: ReadonlyMap<string, FileScan> }
  | { readonly kind: "no-answer" }
  | { readonly kind: "signed-out" };

export type PreparedFiles =
  | { readonly kind: "ready"; readonly versionIds: readonly string[] }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "signed-out" };

export interface FileSendingEffects {
  readonly upload: (
    scope: ChatScope,
    file: ChosenFile,
    idempotencyKey: string,
    signal: AbortSignal,
  ) => Promise<UploadOutcome>;
  readonly readScans: (
    scope: ChatScope,
    signal: AbortSignal,
  ) => Promise<ScansOutcome>;
  readonly takeBack: (scope: ChatScope, stored: StoredFile) => Promise<boolean>;
  readonly tellNotTakenBack: (scope: ChatScope, name: string) => void;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface FileSending {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getProgress: (id: string) => FileProgress;
  readonly prepare: (
    scope: ChatScope,
    files: readonly ChosenFile[],
    signal: AbortSignal,
  ) => Promise<PreparedFiles>;
  readonly takeBack: (scope: ChatScope, files: readonly ChosenFile[]) => void;
  readonly clear: () => void;
}

const WAITING: FileProgress = { kind: "waiting" };
const NO_ANSWER_REASON = "Nech did not get this file";
const BUSY_WAITS_MS: readonly number[] = [2_000, 4_000, 8_000, 16_000];
const CHECK_WAITS_MS: readonly number[] = [
  1_000,
  1_000,
  2_000,
  2_000,
  3_000,
  3_000,
  ...Array.from({ length: 34 }, () => 5_000),
];

const LOST_CONNECTION_REASON =
  "Nech did not get the files. Check your connection and try again.";
const STILL_CHECKED_REASON =
  "The virus check needs more time. Try again in a minute.";

function failedFilesReason(count: number): string {
  return count === 1
    ? "Nech cannot send one of the files."
    : `Nech cannot send ${count} of the files.`;
}

function whenStopped(
  signal: AbortSignal,
): Promise<{ readonly kind: "stopped" }> {
  return new Promise((resolve) => {
    const stop = () => resolve({ kind: "stopped" });
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

export function createFileSending(effects: FileSendingEffects): FileSending {
  const listeners = new Set<() => void>();
  let progress: ReadonlyMap<string, FileProgress> = new Map();
  const refusedCounts = new Map<string, number>();
  const running = new Map<string, Promise<UploadOutcome>>();
  const unwanted = new Set<string>();
  let person = new AbortController();

  function announce(): void {
    for (const listener of listeners) listener();
  }

  function getProgress(id: string): FileProgress {
    return progress.get(id) ?? WAITING;
  }

  function set(id: string, next: FileProgress): void {
    progress = new Map(progress).set(id, next);
    announce();
  }

  function takeBackOne(
    scope: ChatScope,
    name: string,
    stored: StoredFile,
  ): void {
    void effects.takeBack(scope, stored).then((isDone) => {
      if (!isDone) effects.tellNotTakenBack(scope, name);
    });
  }

  async function uploadUntilStored(
    scope: ChatScope,
    file: ChosenFile,
    signal: AbortSignal,
  ): Promise<UploadOutcome> {
    const { signal: personSignal } = person;
    const key = `${file.id}:${refusedCounts.get(file.id) ?? 0}`;
    for (const waitMs of BUSY_WAITS_MS) {
      const outcome = await effects.upload(scope, file, key, personSignal);
      if (outcome.kind !== "busy") return outcome;
      await effects.wait(waitMs, signal);
      if (signal.aborted) return outcome;
    }
    return effects.upload(scope, file, key, personSignal);
  }

  function uploadOnce(
    scope: ChatScope,
    file: ChosenFile,
    signal: AbortSignal,
  ): Promise<UploadOutcome> {
    const started = running.get(file.id);
    if (started !== undefined) return started;
    const { signal: personSignal } = person;
    const upload = uploadUntilStored(scope, file, signal).then((outcome) => {
      if (personSignal.aborted) return outcome;
      running.delete(file.id);
      if (outcome.kind === "stored") {
        const { stored } = outcome;
        if (unwanted.delete(file.id)) takeBackOne(scope, file.name, stored);
        else set(file.id, { kind: "checking", stored });
      }
      return outcome;
    });
    running.set(file.id, upload);
    return upload;
  }

  async function uploadAll(
    scope: ChatScope,
    files: readonly ChosenFile[],
    signal: AbortSignal,
  ): Promise<PreparedFiles | null> {
    const stop = whenStopped(signal);
    for (const { id } of files) {
      if (getProgress(id).kind === "failed") set(id, WAITING);
    }
    for (const file of files) {
      if (getProgress(file.id).kind !== "waiting") continue;
      set(file.id, { kind: "uploading" });
      const outcome = await Promise.race([
        uploadOnce(scope, file, signal),
        stop,
      ]);
      if (signal.aborted) {
        if (getProgress(file.id).kind === "uploading") set(file.id, WAITING);
        return { kind: "failed", reason: STOPPED_REASON };
      }
      switch (outcome.kind) {
        case "stored":
        case "stopped":
          break;
        case "refused":
          set(file.id, {
            kind: "failed",
            reason: outcome.reason,
            stored: null,
            mayBeStored: false,
          });
          break;
        case "busy":
        case "no-answer":
          set(file.id, {
            kind: "failed",
            reason: NO_ANSWER_REASON,
            stored: null,
            mayBeStored: outcome.kind === "no-answer",
          });
          return { kind: "failed", reason: LOST_CONNECTION_REASON };
        case "signed-out":
          return outcome;
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
    }
    return null;
  }

  function applyScans(
    files: readonly ChosenFile[],
    scans: ReadonlyMap<string, FileScan>,
  ): void {
    for (const { id } of files) {
      const current = getProgress(id);
      if (current.kind !== "checking") continue;
      const { stored } = current;
      const scan = scans.get(stored.versionId);
      if (scan === undefined) continue;
      const state = stateOfScan(scan);
      if (state === "checking") continue;
      if (state === "ready") {
        set(id, { kind: "ready", stored });
      } else {
        refusedCounts.set(id, (refusedCounts.get(id) ?? 0) + 1);
        set(id, {
          kind: "failed",
          reason: refusedFileSentence(state),
          stored,
          mayBeStored: true,
        });
      }
    }
  }

  async function waitForChecks(
    scope: ChatScope,
    files: readonly ChosenFile[],
    signal: AbortSignal,
  ): Promise<PreparedFiles | null> {
    const isChecking = () =>
      files.some(({ id }) => getProgress(id).kind === "checking");
    for (const waitMs of CHECK_WAITS_MS) {
      if (!isChecking()) return null;
      await effects.wait(waitMs, signal);
      if (signal.aborted) return { kind: "failed", reason: STOPPED_REASON };
      const outcome = await effects.readScans(scope, signal);
      if (signal.aborted) return { kind: "failed", reason: STOPPED_REASON };
      if (outcome.kind === "signed-out") return outcome;
      if (outcome.kind === "read") applyScans(files, outcome.scans);
    }
    return isChecking()
      ? { kind: "failed", reason: STILL_CHECKED_REASON }
      : null;
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getProgress,
    prepare: async (scope, files, signal) => {
      const stopped =
        (await uploadAll(scope, files, signal)) ??
        (await waitForChecks(scope, files, signal));
      if (stopped !== null) return stopped;
      const versionIds = files.flatMap(({ id }) => {
        const item = getProgress(id);
        return item.kind === "ready" ? [item.stored.versionId] : [];
      });
      return versionIds.length === files.length
        ? { kind: "ready", versionIds }
        : {
            kind: "failed",
            reason: failedFilesReason(files.length - versionIds.length),
          };
    },
    takeBack: (scope, files) => {
      for (const { id, name } of files) {
        const item = getProgress(id);
        if (running.has(id)) unwanted.add(id);
        else if ("stored" in item && item.stored !== null)
          takeBackOne(scope, name, item.stored);
        else if (item.kind === "failed" && item.mayBeStored)
          effects.tellNotTakenBack(scope, name);
      }
    },
    clear: () => {
      person.abort();
      person = new AbortController();
      running.clear();
      unwanted.clear();
      refusedCounts.clear();
      progress = new Map();
      announce();
    },
  };
}
