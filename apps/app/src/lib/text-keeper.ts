import { isRecord, readJsonSafe } from "./shared";
import type { TextLock } from "./text-lock";
import { fetchWorkspaceApi } from "./workspace-fetch";

const PAUSE_MS = 300;

export interface KeptStore {
  readonly read: () => string | null;
  readonly write: (locked: string) => void;
  readonly remove: () => void;
}

export interface TextKeeperEffects {
  readonly store: KeptStore;
  readonly createLock: (
    key: string,
    personId: string,
  ) => Promise<TextLock | null>;
  readonly askForKey: () => Promise<string | null>;
  readonly takeCopy: () => string | null;
  readonly isCopied: (copy: string) => Promise<boolean>;
  readonly restore: (copy: string, isCopied: boolean) => void;
  readonly mayBeSignedOut: () => boolean;
  readonly pauseMs?: number;
}

export interface TextKeeper {
  readonly start: (personId: string, keyOfPage: string | null) => void;
  readonly change: () => void;
  readonly save: () => Promise<void>;
  readonly look: () => Promise<void>;
  readonly endSession: () => void;
  readonly forget: () => void;
}

export function createTextKeeper({
  store,
  createLock,
  askForKey,
  takeCopy,
  isCopied,
  restore,
  mayBeSignedOut,
  pauseMs = PAUSE_MS,
}: TextKeeperEffects): TextKeeper {
  let person: string | null = null;
  let key: string | null = null;
  let lock: TextLock | null = null;
  let hasRead = false;
  let hasEnded = false;
  let isForgotten = false;
  let lastCopy: string | null | undefined;
  let work: Promise<void> = Promise.resolve();
  let looking: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function queue(step: () => Promise<void>): Promise<void> {
    work = work.then(step).catch(() => undefined);
    return work;
  }

  async function write(copy: string | null): Promise<void> {
    if (lock === null || copy === lastCopy) return;
    const locked = copy === null ? null : await lock.lock(copy);
    if (isForgotten) return;
    if (locked === null) store.remove();
    else store.write(locked);
    lastCopy = copy;
  }

  async function readWith(opener: TextLock): Promise<void> {
    const locked = store.read();
    const copy = locked === null ? null : await opener.open(locked);
    const hasFirstTab = copy !== null && (await isCopied(copy));
    if (hasEnded) return;
    hasRead = true;
    if (copy !== null) restore(copy, hasFirstTab);
  }

  async function takeKey(personId: string, next: string): Promise<void> {
    if (hasEnded || next === key) return;
    const made = await createLock(next, personId);
    if (made === null) return;
    if (!hasRead) await readWith(made);
    if (hasEnded) return;
    key = next;
    lock = made;
    lastCopy = undefined;
    await write(takeCopy());
  }

  function look(): Promise<void> {
    if (person === null || hasEnded) return Promise.resolve();
    const personId = person;
    looking ??= askForKey()
      .then((next) =>
        next === null ? undefined : queue(() => takeKey(personId, next)),
      )
      .finally(() => {
        looking = null;
      });
    return looking;
  }

  function forget(): void {
    hasEnded = true;
    isForgotten = true;
    clearTimeout(timer);
    store.remove();
  }

  function save(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    return queue(async () => {
      if (!hasEnded) await write(takeCopy());
    });
  }

  return {
    start: (personId, keyOfPage) => {
      person ??= personId;
      if (person !== personId) {
        forget();
        return;
      }
      void queue(async () => {
        if (key === null && keyOfPage !== null)
          await takeKey(personId, keyOfPage);
        else if (key !== keyOfPage || key === null) void look();
      });
    },
    change: () => {
      if (lock === null || hasEnded || timer !== undefined) return;
      timer = setTimeout(() => void save(), pauseMs);
    },
    save,
    look,
    endSession: () => {
      if (hasEnded) return;
      if (mayBeSignedOut()) {
        forget();
        return;
      }
      const last = takeCopy();
      hasEnded = true;
      clearTimeout(timer);
      void queue(() => write(last));
    },
    forget,
  };
}

const STORE_KEY = "nech.kept-texts";

export const browserKeptStore: KeptStore = {
  read: () => {
    try {
      return window.sessionStorage.getItem(STORE_KEY);
    } catch {
      return null;
    }
  },
  write: (locked) => window.sessionStorage.setItem(STORE_KEY, locked),
  remove: () => {
    try {
      window.sessionStorage.removeItem(STORE_KEY);
    } catch {
      return;
    }
  },
};

export async function askForTextKey(): Promise<string | null> {
  try {
    const response = await fetchWorkspaceApi("/api/typed-text", {
      method: "POST",
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    const payload = await readJsonSafe(response);
    return response.ok && isRecord(payload) && typeof payload.key === "string"
      ? payload.key
      : null;
  } catch {
    return null;
  }
}
