export type SaveOutcome =
  | { readonly kind: "saved" }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly isPermanent: boolean;
    }
  | { readonly kind: "signed-out" };

export interface PositionSaver {
  readonly open: () => void;
  readonly want: (sequence: bigint | null) => void;
  readonly save: (sequence: bigint) => Promise<SaveOutcome>;
  readonly saveNow: () => void;
  readonly close: () => void;
}

export function createPositionSaver(options: {
  readonly confirmed: bigint;
  readonly send: (sequence: bigint) => Promise<SaveOutcome>;
  readonly saveDelayMs: number;
  readonly retryDelayMs: number;
}): PositionSaver {
  let confirmed = options.confirmed;
  let onTheirWay: readonly bigint[] = [];
  let wanted: bigint | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let isClosed = false;

  function missing(): bigint | null {
    if (wanted === null || wanted <= confirmed) return null;
    const target = wanted;
    return onTheirWay.some((sequence) => sequence >= target) ? null : target;
  }

  function saveSoon(delay: number): void {
    if (isClosed || timer !== null || missing() === null) return;
    timer = setTimeout(() => {
      timer = null;
      saveNow();
    }, delay);
  }

  async function save(sequence: bigint): Promise<SaveOutcome> {
    onTheirWay = [...onTheirWay, sequence];
    const outcome = await options.send(sequence);
    const place = onTheirWay.indexOf(sequence);
    onTheirWay = onTheirWay.filter((_, index) => index !== place);
    if (outcome.kind === "saved" && sequence > confirmed) confirmed = sequence;
    if (outcome.kind === "failed" && !outcome.isPermanent)
      saveSoon(options.retryDelayMs);
    return outcome;
  }

  function saveNow(): void {
    const sequence = missing();
    if (sequence !== null) void save(sequence);
  }

  return {
    open: () => {
      isClosed = false;
      saveSoon(options.saveDelayMs);
    },
    want: (sequence) => {
      wanted = sequence;
      saveSoon(options.saveDelayMs);
    },
    save,
    saveNow,
    close: () => {
      isClosed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      saveNow();
    },
  };
}
