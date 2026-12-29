import type { ChatScope } from "./chat-memory";
import type { ChosenFile } from "./chosen-files";
import {
  refusedFileSentence,
  stateOfScan,
  UNKNOWN_WORDS,
  type FileScan,
} from "./file-words";
import type { LargeStep } from "./large-upload";

export interface StoredFile {
  readonly artefactId: string;
  readonly versionId: string;
}

export type FileProgress =
  | LargeStep
  | {
      readonly kind: "uploading";
      readonly percent: null;
      readonly isAgain: false;
    }
  | {
      readonly kind: "checking";
      readonly stored: StoredFile;
      readonly wasReady?: true;
    }
  | { readonly kind: "ready"; readonly stored: StoredFile }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly stored: StoredFile | null;
    };

export type UploadOutcome =
  | { readonly kind: "stored"; readonly stored: StoredFile }
  | {
      readonly kind: "refused";
      readonly reason: string;
      readonly isFromDevice?: true;
    }
  | { readonly kind: "no-access"; readonly canBeThere?: true }
  | { readonly kind: "busy"; readonly why?: "no-line" | "can-be-there" }
  | { readonly kind: "stopped"; readonly hasNoFile?: true }
  | { readonly kind: "no-answer" }
  | { readonly kind: "signed-out" };

export interface UploadInParts {
  readonly stop: AbortSignal;
  readonly tell: (step: LargeStep) => void;
}

export type FoundFile =
  | { readonly kind: "there"; readonly artefactId: string }
  | { readonly kind: "none" | "unknown" };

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
    person: AbortSignal,
    inParts: UploadInParts,
  ) => Promise<UploadOutcome>;
  readonly lookForFile: (
    scope: ChatScope,
    idempotencyKey: string,
  ) => Promise<FoundFile>;
  readonly readScans: (
    scope: ChatScope,
    waiting: readonly StoredFile[],
    signal: AbortSignal,
  ) => Promise<ScansOutcome>;
  readonly takeBack: (
    scope: ChatScope,
    stored: Pick<StoredFile, "artefactId">,
  ) => Promise<boolean>;
  readonly tellNotTakenBack: (
    scope: ChatScope,
    file: Pick<ChosenFile, "id" | "name">,
  ) => void;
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
  readonly recheck: FileSending["prepare"];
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
const NOT_GOT_REASON = "Nech did not get this file";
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

function failedFilesReason(count: number): string {
  return count === 1
    ? "One of the files did not go out. The reason stands at the file."
    : `${count} of the files did not go out. The reason stands at each file.`;
}

function leavesDoubt(outcome: UploadOutcome): boolean {
  switch (outcome.kind) {
    case "no-answer":
      return true;
    case "busy":
      return outcome.why === "can-be-there";
    case "no-access":
      return outcome.canBeThere === true;
    default:
      return false;
  }
}

function isOnItsWay({ kind }: FileProgress): boolean {
  return kind === "uploading" || kind === "saving" || kind === "no-connection";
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
  const sentInParts = new Set<string>();
  const keptCounts = new Map<string, number>();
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

  function keyOf(id: string): string {
    return `${id}:${refusedCounts.get(id) ?? 0}`;
  }

  function useNewKey(id: string): void {
    refusedCounts.set(id, (refusedCounts.get(id) ?? 0) + 1);
  }

  function markGone(id: string, stored: StoredFile): void {
    if (getStored(id) !== stored) return;
    goneVersionIds.add(stored.versionId);
    useNewKey(id);
    const item = getProgress(id);
    set(id, item.kind === "failed" ? { ...item, stored: null } : WAITING);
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
    if (await answer) markGone(id, stored);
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
      set(id, { kind: "failed", reason: UNKNOWN_WORDS, stored: null });
    } else if (outcome.kind === "stopped" && outcome.hasNoFile === true) {
      unanswered.delete(id);
    }
  }

  async function lookForUnanswered(
    scope: ChatScope,
    id: string,
    isStillUnwanted: () => boolean,
  ): Promise<void> {
    const { signal } = person;
    const before = goingBack.get(id);
    const end = Promise.withResolvers<boolean>();
    goingBack.set(id, end.promise);
    const found = await effects.lookForFile(scope, keyOf(id));
    if (!signal.aborted && isStillUnwanted()) {
      if (found.kind === "there") {
        const isBack = await effects.takeBack(scope, found);
        if (isBack) {
          unanswered.delete(id);
          useNewKey(id);
          set(id, WAITING);
        }
        end.resolve(isBack);
        return;
      }
      if (found.kind === "none" && sentInParts.has(id)) unanswered.delete(id);
    }
    end.resolve((await before) === true);
  }

  async function uploadUntilStored(
    scope: ChatScope,
    file: ChosenFile,
    signal: AbortSignal,
  ): Promise<UploadOutcome> {
    const { signal: personSignal } = person;
    const key = keyOf(file.id);
    let isInParts = false;
    const inParts: UploadInParts = {
      stop: signal,
      tell: (step) => {
        if (signal.aborted || personSignal.aborted) return;
        isInParts = true;
        if (step.kind === "uploading") unanswered.delete(file.id);
        set(file.id, step);
      },
    };
    const send = async (): Promise<UploadOutcome> => {
      const outcome = await effects
        .upload(scope, file, key, personSignal, inParts)
        .catch((): UploadOutcome => ({ kind: "no-answer" }));
      if (!personSignal.aborted && leavesDoubt(outcome)) {
        unanswered.add(file.id);
        if (isInParts) sentInParts.add(file.id);
        else sentInParts.delete(file.id);
      }
      return outcome;
    };
    for (const waitMs of BUSY_WAITS_MS) {
      const outcome = await send();
      if (outcome.kind !== "busy") return outcome;
      await effects.wait(waitMs, signal);
      if (signal.aborted) return outcome;
    }
    return send();
  }

  async function uploadOnce(
    scope: ChatScope,
    file: ChosenFile,
    signal: AbortSignal,
  ): Promise<UploadOutcome> {
    const started = await running.get(file.id);
    const isNewTry =
      started === undefined ||
      started.kind === "busy" ||
      started.kind === "stopped";
    if (!isNewTry) return started;
    if (signal.aborted) return { kind: "stopped" };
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
      set(file.id, { kind: "uploading", percent: null, isAgain: false });
      const outcome = await Promise.race([
        uploadOnce(scope, file, signal),
        stop,
      ]);
      if (signal.aborted) {
        if (isOnItsWay(getProgress(file.id))) set(file.id, WAITING);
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
        case "busy": {
          const isUnknown = unanswered.has(file.id);
          set(file.id, {
            kind: "failed",
            reason: isUnknown ? UNKNOWN_WORDS : NOT_GOT_REASON,
            stored: null,
          });
          return {
            kind: "failed",
            reason: isUnknown ? NO_LOOK_REASON : LOST_CONNECTION_REASON,
          };
        }
        case "no-answer":
          return { kind: "failed", reason: NO_LOOK_REASON };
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
        const gone =
          state === "revoked" ||
          (current.wasReady === true && scan.scanStatus === "quarantined");
        if (gone) goneVersionIds.add(stored.versionId);
        useNewKey(id);
        set(id, {
          kind: "failed",
          reason: refusedFileSentence(state),
          stored: gone ? null : stored,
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

  function preparedFiles(files: readonly ChosenFile[]): PreparedFiles {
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
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getProgress,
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
      return preparedFiles(files);
    },
    recheck: async (scope, files, signal) => {
      if (signal.aborted) return { kind: "stopped" };
      const waiting: StoredFile[] = [];
      for (const { id } of files) {
        const item = getProgress(id);
        if (item.kind !== "ready") continue;
        waiting.push(item.stored);
        set(id, { kind: "checking", stored: item.stored, wasReady: true });
      }
      const outcome = await effects.readScans(scope, waiting, signal);
      if (signal.aborted) return { kind: "stopped" };
      switch (outcome.kind) {
        case "signed-out":
        case "no-access":
          return outcome;
        case "no-answer":
          return { kind: "failed", reason: NO_LOOK_REASON };
        case "read":
          applyScans(files, outcome.scans);
          if (waiting.some(({ versionId }) => !outcome.scans.has(versionId)))
            return { kind: "failed", reason: NO_LOOK_REASON };
          if (files.some(({ id }) => getProgress(id).kind === "checking"))
            return { kind: "failed", reason: STILL_CHECKED_REASON };
          return preparedFiles(files);
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
    },
    takeBack: async (scope, files) => {
      await Promise.all(
        files.map(async ({ id }) => {
          const keptBefore = keptCounts.get(id);
          const isStillUnwanted = () => keptCounts.get(id) === keptBefore;
          const stored = getStored(id);
          const upload = running.get(id);
          if (upload !== undefined) {
            unwanted.add(id);
            await upload;
          } else if (stored !== null) {
            await takeBackOne(scope, id, stored);
          }
          if (unanswered.has(id) && isStillUnwanted())
            await lookForUnanswered(scope, id, isStillUnwanted);
        }),
      );
    },
    keepAfterAll: (files) => {
      for (const { id } of files) {
        unwanted.delete(id);
        keptCounts.set(id, (keptCounts.get(id) ?? 0) + 1);
      }
    },
    name: (scope, files) => {
      for (const { id, name } of files) {
        if (getStored(id) !== null || unanswered.has(id))
          effects.tellNotTakenBack(scope, { id, name });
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
      sentInParts.clear();
      keptCounts.clear();
      refusedCounts.clear();
      goingBack.clear();
      goneVersionIds.clear();
      progress = new Map();
      announce();
    },
  };
}
