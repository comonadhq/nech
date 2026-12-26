interface BodyReader {
  readonly read: () => Promise<{
    readonly done: boolean;
    readonly value?: Uint8Array | undefined;
  }>;
}

export async function readPart(
  reader: BodyReader,
  ended: AbortSignal | undefined,
  longestPauseMs?: number,
): Promise<Uint8Array | "end" | "broken" | "too_slow"> {
  if (ended?.aborted === true) return "too_slow";
  const { promise: timeIsOver, resolve } = Promise.withResolvers<
    "broken" | "too_slow"
  >();
  const stop = (): void => resolve("too_slow");
  const pause =
    longestPauseMs === undefined
      ? undefined
      : setTimeout(() => resolve("too_slow"), longestPauseMs);
  ended?.addEventListener("abort", stop, { once: true });
  try {
    const next = reader.read().then(
      ({ done, value }) => (done ? "end" : (value ?? new Uint8Array())),
      () => "broken" as const,
    );
    return await Promise.race([next, timeIsOver]);
  } finally {
    clearTimeout(pause);
    ended?.removeEventListener("abort", stop);
  }
}
