import type { ChatScope } from "./chat-memory";
import {
  needsOpenApp,
  type ChosenFile,
  type LibraryTexts,
} from "./chosen-files";
import type {
  FileProgress,
  FileSendingEffects,
  UploadOutcome,
} from "./file-sending";
import { BROKEN_WORDS, BUSY_WORDS, UNKNOWN_WORDS } from "./file-words";

export interface LibraryDraft extends LibraryTexts {
  readonly conversationId: string | null;
  readonly chosen: ChosenFile | null;
}

interface Sending {
  readonly scope: ChatScope;
  readonly file: ChosenFile;
  readonly key: string;
  readonly canBeThere: boolean;
}

export type LibraryUpload =
  | { readonly kind: "none" }
  | {
      readonly kind: "running";
      readonly sending: Sending;
      readonly progress: FileProgress;
      readonly isStopping: boolean;
    }
  | { readonly kind: "stopped" }
  | {
      readonly kind: "refused";
      readonly reason: string;
      readonly canBeThere?: true;
    }
  | {
      readonly kind: "unknown";
      readonly reason: string;
      readonly sending: Sending;
    };

export interface ArrivedFile {
  readonly artefactId: string;
  readonly name: string;
  readonly label: string;
  readonly wasStopped: boolean;
}

export interface LibraryState {
  readonly draft: LibraryDraft;
  readonly upload: LibraryUpload;
  readonly arrived: ArrivedFile | null;
}

export type UnsentLibraryWork =
  | { readonly workspaceId: string; readonly kind: "text" }
  | {
      readonly workspaceId: string;
      readonly kind: "file" | "running" | "uncertain";
      readonly name: string;
    };

function unsentWork(
  workspaceId: string,
  { draft, upload }: LibraryState,
): UnsentLibraryWork[] {
  if (draft.chosen === null) {
    return draft.title.trim() || draft.description.trim()
      ? [{ workspaceId, kind: "text" }]
      : [];
  }
  const name = draft.chosen.name;
  switch (upload.kind) {
    case "running":
    case "unknown":
      if (upload.sending.canBeThere)
        return [{ workspaceId, kind: "uncertain", name }];
      return [
        {
          workspaceId,
          kind: upload.kind === "running" ? "running" : "file",
          name,
        },
      ];
    case "refused": {
      return [
        { workspaceId, kind: upload.canBeThere ? "uncertain" : "file", name },
      ];
    }
    case "stopped":
    case "none":
      return [{ workspaceId, kind: "file", name }];
    default: {
      const unhandled: never = upload;
      return unhandled;
    }
  }
}

export interface LibraryUploadEffects {
  readonly upload: FileSendingEffects["upload"];
  readonly newKey: () => string;
  readonly tellFailure: (scope: ChatScope, words: string) => void;
  readonly leave: () => void;
}

export interface LibraryUploads {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getState: (workspaceId: string) => LibraryState;
  readonly write: (workspaceId: string, change: Partial<LibraryDraft>) => void;
  readonly begin: (scope: ChatScope) => Promise<void>;
  readonly tryAgain: (workspaceId: string) => Promise<void>;
  readonly stop: (workspaceId: string) => void;
  readonly stopAll: () => Promise<void>;
  readonly listUnsent: () => readonly UnsentLibraryWork[];
  readonly clear: () => void;
}

interface Run {
  readonly stop: AbortController;
  readonly person: AbortController;
  readonly canStop: boolean;
  readonly ended: PromiseWithResolvers<void>;
}

const NOTHING: LibraryUpload = { kind: "none" };
const EMPTY: LibraryState = {
  draft: { conversationId: null, title: "", description: "", chosen: null },
  upload: NOTHING,
  arrived: null,
};
const NO_ACCESS_WORDS = "You cannot write in this chat any more";
const NO_ACCESS_IN_DOUBT_WORDS = `${NO_ACCESS_WORDS}. Nech does not know if the file arrived there`;
const CHANGED_IN_DOUBT_WORDS =
  "This file changed after you chose it. Nech does not know if the first one arrived. Look in the chat";

export function arrivedWords({ name, label, wasStopped }: ArrivedFile): string {
  return wasStopped
    ? `Stop came too late. ${name} arrived in ${label}.`
    : `${name} arrived in ${label}.`;
}

export function endWords({
  draft,
  upload,
  arrived,
}: LibraryState): string | null {
  const name = draft.chosen?.name ?? "";
  switch (upload.kind) {
    case "none":
      return arrived === null ? null : arrivedWords(arrived);
    case "running":
      return null;
    case "stopped":
      return `The upload of ${name} stopped.`;
    case "refused":
    case "unknown":
      return `${name}: ${upload.reason}.`;
  }
}

function isClearAnswer(outcome: UploadOutcome): boolean {
  switch (outcome.kind) {
    case "stopped":
      return outcome.hasNoFile === true;
    case "refused":
      return outcome.isFromDevice !== true;
    case "busy":
    case "no-answer":
      return false;
    default:
      return true;
  }
}

export function createLibraryUploads({
  upload: send,
  newKey,
  tellFailure,
  leave,
}: LibraryUploadEffects): LibraryUploads {
  const listeners = new Set<() => void>();
  const runs = new Map<string, Run>();
  let states: ReadonlyMap<string, LibraryState> = new Map();
  let unsent: readonly UnsentLibraryWork[] | undefined;

  function announce(): void {
    unsent = undefined;
    for (const listener of listeners) listener();
  }

  function getState(workspaceId: string): LibraryState {
    return states.get(workspaceId) ?? EMPTY;
  }

  function put(workspaceId: string, change: Partial<LibraryState>): void {
    states = new Map(states).set(workspaceId, {
      ...getState(workspaceId),
      ...change,
    });
    announce();
  }

  function clear(): void {
    for (const { person, ended } of runs.values()) {
      person.abort();
      ended.resolve();
    }
    runs.clear();
    states = new Map();
    announce();
  }

  async function begin(scope: ChatScope): Promise<void> {
    const { draft, upload } = getState(scope.workspaceId);
    const { chosen, title, description } = draft;
    if (chosen === null || chosen.refusal !== null) return;
    if (upload.kind === "running" || upload.kind === "unknown") return;
    await sendOut({
      scope,
      file: { ...chosen, library: { title, description } },
      key: newKey(),
      canBeThere: false,
    });
  }

  async function tryAgain(workspaceId: string): Promise<void> {
    const { upload } = getState(workspaceId);
    if (upload.kind === "unknown") await sendOut(upload.sending);
  }

  async function sendOut(initial: Sending): Promise<void> {
    const { scope, file, key } = initial;
    let sending = initial;
    const { workspaceId } = scope;
    const run: Run = {
      stop: new AbortController(),
      person: new AbortController(),
      canStop: needsOpenApp([file]),
      ended: Promise.withResolvers(),
    };
    const { signal: stop } = run.stop;
    const tell = (progress: FileProgress): void => {
      if (runs.get(workspaceId) !== run) return;
      if (
        sending.canBeThere &&
        progress.kind === "uploading" &&
        progress.percent !== null
      )
        sending = { ...sending, canBeThere: false };
      if (stop.aborted) return;
      put(workspaceId, {
        upload: { kind: "running", sending, progress, isStopping: false },
      });
    };
    runs.set(workspaceId, run);
    put(workspaceId, {
      draft: {
        ...getState(workspaceId).draft,
        conversationId: scope.conversationId,
      },
      arrived: null,
    });
    tell({ kind: "uploading", percent: null, isAgain: false });
    const end = await send(scope, file, key, run.person.signal, {
      stop,
      tell,
    }).catch((): UploadOutcome => ({ kind: "no-answer" }));
    if (runs.get(workspaceId) !== run) return;
    const outcome: UploadOutcome =
      sending.canBeThere && !isClearAnswer(end) ? { kind: "no-answer" } : end;
    runs.delete(workspaceId);
    const show = (upload: LibraryUpload) => {
      put(workspaceId, { upload });
      if (!run.person.signal.aborted)
        tellFailure(scope, endWords(getState(workspaceId)) ?? "");
    };
    const inDoubt: LibraryUpload = {
      kind: "unknown",
      reason: end.kind === "refused" ? CHANGED_IN_DOUBT_WORDS : UNKNOWN_WORDS,
      sending: { ...sending, canBeThere: true },
    };
    switch (outcome.kind) {
      case "stored":
        put(workspaceId, {
          draft: EMPTY.draft,
          upload: NOTHING,
          arrived: {
            artefactId: outcome.stored.artefactId,
            name: file.name,
            label: scope.label,
            wasStopped: stop.aborted,
          },
        });
        break;
      case "stopped":
        put(workspaceId, { upload: { kind: "stopped" } });
        break;
      case "refused":
        show({ kind: "refused", reason: outcome.reason });
        break;
      case "no-access":
        show(
          sending.canBeThere || outcome.canBeThere === true
            ? {
                kind: "refused",
                reason: NO_ACCESS_IN_DOUBT_WORDS,
                canBeThere: true,
              }
            : { kind: "refused", reason: NO_ACCESS_WORDS },
        );
        break;
      case "busy":
        show(
          outcome.why === "can-be-there"
            ? inDoubt
            : {
                kind: "unknown",
                reason: outcome.why === "no-line" ? BROKEN_WORDS : BUSY_WORDS,
                sending: { ...sending, canBeThere: false },
              },
        );
        break;
      case "no-answer":
        show(inDoubt);
        break;
      case "signed-out":
        clear();
        leave();
        break;
      default: {
        const unhandled: never = outcome;
        return unhandled;
      }
    }
    run.ended.resolve();
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState,
    write: (workspaceId, change) => {
      const { draft, upload } = getState(workspaceId);
      const isNewFile = change.chosen !== undefined;
      const isNewChat = change.conversationId !== undefined;
      if (upload.kind === "running") return;
      if (upload.kind === "unknown" && !isNewFile) return;
      put(workspaceId, {
        draft: { ...draft, ...change },
        ...(isNewFile || isNewChat ? { upload: NOTHING } : {}),
      });
    },
    begin,
    tryAgain,
    stop: (workspaceId) => {
      const { upload } = getState(workspaceId);
      const run = runs.get(workspaceId);
      if (upload.kind !== "running" || run?.canStop !== true) return;
      put(workspaceId, { upload: { ...upload, isStopping: true } });
      run.stop.abort();
    },
    stopAll: async () => {
      const all = [...runs.values()];
      for (const { stop, person, canStop } of all)
        (canStop ? stop : person).abort();
      await Promise.all(all.map(({ ended }) => ended.promise));
    },
    listUnsent: () =>
      (unsent ??= [...states].flatMap(([id, state]) => unsentWork(id, state))),
    clear,
  };
}
