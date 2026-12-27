import type { ChatScope } from "./chat-scope";
import type { ChosenFile } from "./chosen-files";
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
    };

export type LastingProgress = Extract<
  FileProgress,
  { readonly kind: "checking" | "ready" | "failed" }
>;

export type UploadOutcome =
  | { readonly kind: "stored"; readonly stored: StoredFile }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "no-access" }
  | { readonly kind: "busy" }
  | { readonly kind: "no-answer" }
  | { readonly kind: "signed-out" };

export type ScansOutcome =
  | { readonly kind: "read"; readonly scans: ReadonlyMap<string, FileScan> }
  | { readonly kind: "no-access" }
  | { readonly kind: "no-answer" }
  | { readonly kind: "signed-out" };

export type PreparedFiles =
  | { readonly kind: "ready"; readonly versionIds: readonly string[] }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "stopped" }
  | { readonly kind: "no-access" }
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
    waiting: readonly StoredFile[],
    signal: AbortSignal,
  ) => Promise<ScansOutcome>;
  readonly takeBack: (scope: ChatScope, stored: StoredFile) => Promise<boolean>;
  readonly tellNotTakenBack: (scope: ChatScope, name: string) => void;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface FileSending {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getProgress: (id: string) => FileProgress;
  readonly restore: (
    files: readonly {
      readonly id: string;
      readonly progress: LastingProgress;
    }[],
  ) => void;
  readonly prepare: (
    scope: ChatScope,
    files: readonly ChosenFile[],
    signal: AbortSignal,
  ) => Promise<PreparedFiles>;
  readonly takeBack: (
    scope: ChatScope,
    files: readonly ChosenFile[],
  ) => Promise<void>;
  readonly keepAfterAll: (files: readonly ChosenFile[]) => void;
  readonly name: (scope: ChatScope, files: readonly ChosenFile[]) => void;
  readonly release: (files: readonly ChosenFile[]) => void;
  readonly isHeld: (versionId: string) => boolean;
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
const NO_LOOK_REASON =
  "No answer from the server. Check your connection and try again.";
const LOOKS_WITH_NO_ANSWER = 5;
const STILL_CHECKED_REASON =
  "The virus check needs more time. Try again in a minute.";

export function lastingOf(progress: FileProgress): LastingProgress | null {
  switch (progress.kind) {
    case "checking":
    case "ready":
      return progress;
    case "failed":
      return progress.stored === null ? null : progress;
    case "waiting":
    case "uploading":
      return null;
    default: {
      const unhandled: never = progress;
      return unhandled;
    }
  }
}

export function refusalOfProgress(progress: FileProgress): string | null {
  return progress.kind === "failed" && progress.reason !== NO_ANSWER_REASON
    ? progress.reason
    : null;
}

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
  const goingBack = new Map<string, Promise<boolean>>();
  const goneVersionIds = new Set<string>();
  const released = new Set<string>();
  const unanswered = new Set<string>();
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

  function getStored(id: string): StoredFile | null {
    const item = getProgress(id);
    return "stored" in item ? item.stored : null;
  }

  function useNewKey(id: string): void {
    refusedCounts.set(id, (refusedCounts.get(id) ?? 0) + 1);
  }

  async function takeBackOne(
    scope: ChatScope,
    id: string,
    stored: StoredFile,
  ): Promise<void> {
    const before = goingBack.get(id);
    const answer = effects
      .takeBack(scope, stored)
      .then(async (isBack) => (await before) === true || isBack);
    goingBack.set(id, answer);
    if (!(await answer) || getStored(id) !== stored) return;
    goneVersionIds.add(stored.versionId);
    useNewKey(id);
    const item = getProgress(id);
    set(id, item.kind === "failed" ? { ...item, stored: null } : WAITING);
  }

  async function waitForFilesGoingBack(
    files: readonly ChosenFile[],
    signal: AbortSignal,
  ): Promise<PreparedFiles | null> {
    for (const { id } of files) {
      const item = getProgress(id);
      if (goingBack.has(id) && item.kind === "ready")
        set(id, { kind: "checking", stored: item.stored });
    }
    await Promise.race([
      Promise.all(files.map(({ id }) => goingBack.get(id))),
      whenStopped(signal),
    ]);
    if (signal.aborted) return { kind: "stopped" };
    for (const { id } of files) goingBack.delete(id);
    return null;
  }

  async function settleUpload(
    scope: ChatScope,
    id: string,
    outcome: UploadOutcome,
  ): Promise<void> {
    const isUnwanted = unwanted.delete(id);
    if (outcome.kind === "stored") {
      const { stored } = outcome;
      unanswered.delete(id);
      set(id, { kind: "checking", stored });
      if (isUnwanted) await takeBackOne(scope, id, stored);
    } else if (outcome.kind === "no-answer") {
      unanswered.add(id);
      set(id, { kind: "failed", reason: NO_ANSWER_REASON, stored: null });
    }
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

  async function uploadOnce(
    scope: ChatScope,
    file: ChosenFile,
    signal: AbortSignal,
  ): Promise<UploadOutcome> {
    const started = await running.get(file.id);
    if (started !== undefined && started.kind !== "busy") return started;
    const { signal: personSignal } = person;
    const upload = uploadUntilStored(scope, file, signal).then(
      async (outcome) => {
        if (personSignal.aborted) return outcome;
        running.delete(file.id);
        await settleUpload(scope, file.id, outcome);
        return outcome;
      },
    );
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
        return { kind: "stopped" };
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
          });
          break;
        case "busy":
        case "no-answer":
          set(file.id, {
            kind: "failed",
            reason: NO_ANSWER_REASON,
            stored: null,
          });
          return { kind: "failed", reason: LOST_CONNECTION_REASON };
        case "no-access":
        case "signed-out":
          set(file.id, WAITING);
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
        useNewKey(id);
        set(id, {
          kind: "failed",
          reason: refusedFileSentence(state),
          stored,
        });
      }
    }
  }

  async function waitForChecks(
    scope: ChatScope,
    files: readonly ChosenFile[],
    signal: AbortSignal,
    didUpload: boolean,
  ): Promise<PreparedFiles | null> {
    let hadAnswer = false;
    let emptyLooks = 0;
    const listWaiting = (): readonly StoredFile[] =>
      files.flatMap(({ id }) => {
        const item = getProgress(id);
        return item.kind === "checking" ? [item.stored] : [];
      });
    for (const waitMs of CHECK_WAITS_MS) {
      if (listWaiting().length === 0) return null;
      await effects.wait(waitMs, signal);
      if (signal.aborted) return { kind: "stopped" };
      const outcome = await effects.readScans(scope, listWaiting(), signal);
      if (signal.aborted) return { kind: "stopped" };
      switch (outcome.kind) {
        case "signed-out":
        case "no-access":
          return outcome;
        case "read":
          hadAnswer = true;
          applyScans(files, outcome.scans);
          break;
        case "no-answer":
          emptyLooks += 1;
          if (!didUpload && !hadAnswer && emptyLooks === LOOKS_WITH_NO_ANSWER)
            return { kind: "failed", reason: NO_LOOK_REASON };
          break;
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
    }
    if (listWaiting().length === 0) return null;
    return {
      kind: "failed",
      reason: hadAnswer ? STILL_CHECKED_REASON : NO_LOOK_REASON,
    };
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getProgress,
    restore: (files) => {
      progress = new Map([
        ...progress,
        ...files.map(({ id, progress: last }) => [id, last] as const),
      ]);
      announce();
    },
    prepare: async (scope, files, signal) => {
      const stopped = await waitForFilesGoingBack(files, signal);
      if (stopped !== null) return stopped;
      const needsUpload = files.some(({ id }) => {
        const { kind } = getProgress(id);
        return kind === "waiting" || kind === "failed";
      });
      const problem =
        (await uploadAll(scope, files, signal)) ??
        (await waitForChecks(scope, files, signal, needsUpload));
      if (problem !== null) return problem;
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
    takeBack: async (scope, files) => {
      await Promise.all(
        files.map(async ({ id }) => {
          const stored = getStored(id);
          const upload = running.get(id);
          if (upload !== undefined) {
            unwanted.add(id);
            await upload;
          } else if (stored !== null) await takeBackOne(scope, id, stored);
        }),
      );
    },
    keepAfterAll: (files) => {
      for (const { id } of files) unwanted.delete(id);
    },
    name: (scope, files) => {
      for (const { id, name } of files) {
        if (getStored(id) !== null || unanswered.has(id))
          effects.tellNotTakenBack(scope, name);
      }
    },
    release: (files) => {
      for (const { id } of files) released.add(id);
      announce();
    },
    isHeld: (versionId) =>
      goneVersionIds.has(versionId) ||
      [...progress].some(
        ([id, item]) =>
          "stored" in item &&
          item.stored?.versionId === versionId &&
          !released.has(id),
      ),
    clear: () => {
      person.abort();
      person = new AbortController();
      running.clear();
      unwanted.clear();
      released.clear();
      unanswered.clear();
      refusedCounts.clear();
      goingBack.clear();
      goneVersionIds.clear();
      progress = new Map();
      announce();
    },
  };
}
