import { createTextLock, type TextLock } from "./text-lock";

const PAUSE_MS = 300;
const STORE_KEY = "nech.kept-texts";

export interface KeptStore {
  readonly read: () => string | null;
  readonly write: (locked: string) => void;
  readonly remove: () => void;
}

export interface TextKeeper {
  readonly start: (personId: string, key: string) => void;
  readonly change: () => void;
  readonly save: () => Promise<void>;
  readonly forget: () => void;
}

export function createTextKeeper({
  store,
  takeCopy,
  restore,
}: {
  readonly store: KeptStore;
  readonly takeCopy: () => string | null;
  readonly restore: (copy: string) => void;
}): TextKeeper {
  let hasStarted = false;
  let hasEnded = false;
  let lock: TextLock | null = null;
  let lastCopy: string | null | undefined;
  let work: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function queue(step: () => Promise<void>): Promise<void> {
    work = work.then(step).catch(() => undefined);
    return work;
  }

  async function write(): Promise<void> {
    const copy = takeCopy();
    if (lock === null || hasEnded || copy === lastCopy) return;
    const locked = copy === null ? null : await lock.lock(copy);
    if (hasEnded) return;
    if (locked === null) store.remove();
    else store.write(locked);
    lastCopy = copy;
  }

  async function readThenWrite(personId: string, key: string): Promise<void> {
    const made = await createTextLock(key, personId);
    const locked = store.read();
    const copy = locked === null ? null : await made.open(locked);
    if (hasEnded) return;
    if (copy !== null) restore(copy);
    lock = made;
    await write();
  }

  function save(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    return queue(write);
  }

  return {
    start: (personId, key) => {
      if (hasStarted) return;
      hasStarted = true;
      void queue(() => readThenWrite(personId, key));
    },
    change: () => {
      timer ??= setTimeout(() => void save(), PAUSE_MS);
    },
    save,
    forget: () => {
      hasEnded = true;
      clearTimeout(timer);
      void queue(async () => store.remove());
    },
  };
}

export const browserKeptStore: KeptStore = {
  read: () => window.sessionStorage.getItem(STORE_KEY),
  write: (locked) => window.sessionStorage.setItem(STORE_KEY, locked),
  remove: () => window.sessionStorage.removeItem(STORE_KEY),
};
