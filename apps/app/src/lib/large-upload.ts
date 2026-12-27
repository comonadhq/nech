import type { ChatScope } from "./chat-memory";
import type { UploadOutcome } from "./file-sending";
import { ADD_AGAIN_WORDS } from "./file-words";

export const LARGE_UPLOAD_LIMITS = {
  silentMs: 60_000,
  silentAfterLastByteMs: 190_000,
  waitAfterLastByteMs: 5_000,
  longestLostStartsMs: 120_000,
  lastBytes: 2_097_152,
  newStarts: 2,
  longestSends: 6,
} as const;

export interface LargeFile {
  readonly scope: ChatScope;
  readonly file: File;
  readonly name: string;
  readonly key: string;
}

export interface OpenAddress {
  readonly uploadUrl: string;
  readonly secret: string;
}

export type LargeStep =
  | { readonly kind: "waiting" }
  | { readonly kind: "no-connection" }
  | {
      readonly kind: "uploading";
      readonly percent: number;
      readonly isAgain: boolean;
    }
  | { readonly kind: "saving" };

type Final<Kind extends UploadOutcome["kind"]> = Extract<
  UploadOutcome,
  { readonly kind: Kind }
>;

export type StartAnswer =
  | { readonly kind: "open"; readonly address: OpenAddress }
  | { readonly kind: "gone" }
  | Final<
      "stored" | "refused" | "no-access" | "signed-out" | "busy" | "no-answer"
    >;

export type BytesAnswer =
  | Final<"stored" | "refused">
  | { readonly kind: "ended" }
  | { readonly kind: "too-slow"; readonly reason: string }
  | { readonly kind: "busy"; readonly waitMs: number }
  | { readonly kind: "broken" };

export type CloseAnswer = "no-file" | "file-is-there" | "no-answer";

export interface PageOfUpload {
  readonly isVisible: () => boolean;
  readonly isOnline: () => boolean;
  readonly savesData: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  readonly keepAwake: () => () => void;
}

export interface LargeUploadEffects {
  readonly start: (
    large: LargeFile,
    signal: AbortSignal,
  ) => Promise<StartAnswer>;
  readonly sendBytes: (
    address: OpenAddress,
    file: File,
    onSent: (sentBytes: number) => void,
    signal: AbortSignal,
  ) => Promise<BytesAnswer>;
  readonly close: (large: LargeFile) => Promise<CloseAnswer>;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly now: () => number;
  readonly page: PageOfUpload;
}

export interface EndsOfUpload {
  readonly stop: AbortSignal;
  readonly person: AbortSignal;
}

export type FoundFile =
  | Final<"stored">
  | { readonly kind: "none" }
  | { readonly kind: "gone" }
  | { readonly kind: "unknown" };

export interface LargeUploads {
  readonly send: (
    large: LargeFile,
    ends: EndsOfUpload,
    tell: (step: LargeStep) => void,
  ) => Promise<UploadOutcome>;
  readonly find: (large: LargeFile, person: AbortSignal) => Promise<FoundFile>;
}

const ENDED_WORDS =
  "This upload ended before the file was there. Send the file again";
const BUSY_WORDS =
  "Nech takes no more files at this moment. Send the file again in one minute";
const BROKEN_WORDS = "The connection broke. Send the file again";

function wordsAfter(
  answer:
    | Exclude<BytesAnswer, Final<"stored" | "refused">>
    | Final<"busy" | "no-answer">,
): string {
  switch (answer.kind) {
    case "too-slow":
      return answer.reason;
    case "ended":
      return ENDED_WORDS;
    case "busy":
      return BUSY_WORDS;
    case "broken":
    case "no-answer":
      return BROKEN_WORDS;
  }
}

function firstOf({ stop, person }: EndsOfUpload): AbortSignal {
  const either = new AbortController();
  const end = () => either.abort();
  for (const signal of [stop, person]) {
    if (signal.aborted) end();
    else signal.addEventListener("abort", end, { once: true });
  }
  return either.signal;
}

export function createLargeUploads({
  start,
  sendBytes,
  close,
  wait,
  now,
  page,
}: LargeUploadEffects): LargeUploads {
  let filesBefore: Promise<unknown> = Promise.resolve();

  function untilPage(
    isReady: () => boolean,
    signal: AbortSignal,
    tellNoConnection: () => void,
  ): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      if (!page.isOnline()) tellNoConnection();
      const look = () => {
        if (!signal.aborted && !page.isOnline()) tellNoConnection();
        if (!signal.aborted && !isReady()) return;
        leave();
        signal.removeEventListener("abort", look);
        resolve();
      };
      const leave = page.subscribe(look);
      signal.addEventListener("abort", look);
    });
  }

  async function sendOnce(
    address: OpenAddress,
    file: File,
    isAgain: boolean,
    signal: AbortSignal,
    tell: (step: LargeStep) => void,
  ) {
    const call = new AbortController();
    const endCall = () => call.abort();
    let silence = new AbortController();
    let areBytesOut = false;
    let canBeThere = false;
    let wasAway = !page.isVisible() || !page.isOnline();
    let percent = 0;
    const listenAgain = () => {
      silence.abort();
      const current = new AbortController();
      silence = current;
      void wait(
        areBytesOut
          ? LARGE_UPLOAD_LIMITS.silentAfterLastByteMs
          : LARGE_UPLOAD_LIMITS.silentMs,
        current.signal,
      ).then(() => {
        if (!current.signal.aborted && page.isVisible()) endCall();
      });
    };
    const leavePage = page.subscribe(() => {
      if (!page.isVisible() || !page.isOnline()) wasAway = true;
      listenAgain();
    });
    signal.addEventListener("abort", endCall, { once: true });
    tell({ kind: "uploading", percent, isAgain });
    listenAgain();
    const answer = await sendBytes(
      address,
      file,
      (sentBytes) => {
        if (call.signal.aborted || areBytesOut) return;
        areBytesOut = sentBytes >= file.size;
        canBeThere = sentBytes + LARGE_UPLOAD_LIMITS.lastBytes >= file.size;
        listenAgain();
        const next = Math.floor((sentBytes / file.size) * 100);
        if (areBytesOut) {
          tell({ kind: "saving" });
        } else if (next !== percent) {
          percent = next;
          tell({ kind: "uploading", percent, isAgain });
        }
      },
      call.signal,
    );
    silence.abort();
    leavePage();
    signal.removeEventListener("abort", endCall);
    return { answer, areBytesOut, canBeThere, wasAway };
  }

  async function find(
    large: LargeFile,
    person: AbortSignal,
  ): Promise<FoundFile> {
    const closed = await close(large);
    if (closed === "no-file") return { kind: "none" };
    if (closed === "no-answer") return { kind: "unknown" };
    const answer = await start(large, person);
    return answer.kind === "stored" || answer.kind === "gone"
      ? answer
      : { kind: "unknown" };
  }

  async function endAfterStop(
    large: LargeFile,
    person: AbortSignal,
    canBeThere: boolean,
  ): Promise<UploadOutcome> {
    if (person.aborted) return { kind: "stopped" };
    const found = await find(large, person);
    switch (found.kind) {
      case "stored":
        return found;
      case "none":
      case "gone":
        return { kind: "stopped", hasNoFile: true };
      case "unknown":
        return { kind: canBeThere ? "no-answer" : "stopped" };
    }
  }

  interface Patience {
    readonly begin: () => void;
    readonly endWait: () => void;
    readonly isOver: () => boolean;
  }

  function createPatience(): Patience {
    let since: number | null = null;
    return {
      begin: () => {
        since ??= now();
      },
      endWait: () => {
        since = null;
      },
      isOver: () =>
        since !== null &&
        now() - since >= LARGE_UPLOAD_LIMITS.longestLostStartsMs,
    };
  }

  async function sendUntilStored(
    large: LargeFile,
    person: AbortSignal,
    signal: AbortSignal,
    tell: (step: LargeStep) => void,
    screen: { readonly stayOn: () => void; readonly mayGoDark: () => void },
    patience: Patience,
  ): Promise<UploadOutcome> {
    let sends = 0;
    let breaks = 0;
    let canBeThere = false;
    let lastWords: string | null = null;
    const isReady = () => page.isOnline() && (sends === 0 || page.isVisible());
    while (true) {
      if (!isReady()) {
        screen.mayGoDark();
        await untilPage(isReady, signal, () => tell({ kind: "no-connection" }));
      }
      if (signal.aborted && sends === 0) return { kind: "stopped" };
      screen.stayOn();
      patience.begin();
      const begun = signal.aborted ? null : await start(large, signal);
      if (begun === null || signal.aborted)
        return endAfterStop(large, person, canBeThere);
      if (begun.kind === "busy" || begun.kind === "no-answer") {
        if (sends === 0) return { kind: "busy" };
        if (patience.isOver())
          return canBeThere
            ? { kind: "no-answer" }
            : { kind: "refused", reason: lastWords ?? wordsAfter(begun) };
        tell({ kind: "waiting" });
        await wait(LARGE_UPLOAD_LIMITS.waitAfterLastByteMs, signal);
        continue;
      }
      patience.endWait();
      if (begun.kind === "gone")
        return { kind: "refused", reason: ADD_AGAIN_WORDS };
      if (begun.kind !== "open") return begun;
      if (lastWords !== null) {
        await close(large);
        return { kind: "refused", reason: lastWords };
      }
      const sent = await sendOnce(
        begun.address,
        large.file,
        sends > 0,
        signal,
        tell,
      );
      const { answer, areBytesOut, wasAway } = sent;
      canBeThere = sent.canBeThere;
      if (answer.kind === "stored") return answer;
      if (signal.aborted) return endAfterStop(large, person, canBeThere);
      if (answer.kind === "refused") {
        await close(large);
        return answer;
      }
      const isFinalHere = answer.kind === "ended" || answer.kind === "too-slow";
      sends += 1;
      if (!wasAway) breaks += 1;
      if (
        (isFinalHere && !wasAway) ||
        breaks > LARGE_UPLOAD_LIMITS.newStarts ||
        sends >= LARGE_UPLOAD_LIMITS.longestSends ||
        page.savesData()
      )
        lastWords = wordsAfter(answer);
      if (answer.kind === "busy") {
        tell({ kind: "waiting" });
        await wait(answer.waitMs, signal);
      } else if (areBytesOut) {
        await wait(LARGE_UPLOAD_LIMITS.waitAfterLastByteMs, signal);
      }
    }
  }

  const send: LargeUploads["send"] = async (large, ends, tell) => {
    const signal = firstOf(ends);
    const before = filesBefore;
    const turn = Promise.withResolvers<void>();
    filesBefore = Promise.all([before, turn.promise]);
    tell({ kind: "waiting" });
    const stopped = Promise.withResolvers<void>();
    signal.addEventListener("abort", () => stopped.resolve(), { once: true });
    if (signal.aborted) stopped.resolve();
    await Promise.race([before, stopped.promise]);
    if (signal.aborted) {
      turn.resolve();
      return { kind: "stopped" };
    }
    let goDark: (() => void) | null = null;
    const screen = {
      stayOn: () => {
        goDark ??= page.keepAwake();
      },
      mayGoDark: () => {
        goDark?.();
        goDark = null;
      },
    };
    const patience = createPatience();
    const leavePage = page.subscribe(patience.endWait);
    try {
      return await sendUntilStored(
        large,
        ends.person,
        signal,
        tell,
        screen,
        patience,
      );
    } finally {
      leavePage();
      screen.mayGoDark();
      turn.resolve();
    }
  };

  return { send, find };
}
