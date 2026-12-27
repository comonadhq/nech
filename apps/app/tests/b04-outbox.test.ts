import { describe, expect, test } from "bun:test";
import {
  countRetried,
  EMPTY_OUTBOX,
  nextFailedKey,
  nextToSend,
  reduceOutbox,
  STOPPED_BEHIND_REASON,
  type Outbox,
} from "../src/lib/outbox";
import { createPendingSubmission } from "../src/lib/pending-send";
import {
  describeSendKey,
  isSendPress,
  type SendKeyPress,
} from "../src/lib/send-key";

const submission = (key: string) =>
  createPendingSubmission({
    idempotencyKey: key,
    conversationId: "conversation",
    channelSlug: "general",
    channelName: "General",
    text: `Text ${key}`,
  });

const write = (outbox: Outbox, key: string): Outbox =>
  reduceOutbox(outbox, {
    kind: "write",
    submission: submission(key),
    afterSequence: "7",
  });

const statuses = (outbox: Outbox) =>
  outbox.map((entry) => [entry.submission.idempotencyKey, entry.status.kind]);

interface Run {
  readonly outbox: Outbox;
  readonly written: readonly string[];
  readonly arrived: readonly string[];
  readonly failedWhenWritten: ReadonlyMap<string, ReadonlySet<string>>;
}

function startNext(run: Run): Run {
  const next = nextToSend(run.outbox);
  return next === null
    ? run
    : {
        ...run,
        outbox: reduceOutbox(run.outbox, {
          kind: "send",
          key: next.submission.idempotencyKey,
        }),
      };
}

function stepsOf(run: Run): readonly Run[] {
  const steps: Run[] = [];
  if (run.written.length < 3) {
    const key = `k${run.written.length}`;
    const failed = run.outbox
      .filter((entry) => entry.status.kind === "failed")
      .map((entry) => entry.submission.idempotencyKey);
    steps.push({
      ...run,
      outbox: write(run.outbox, key),
      written: [...run.written, key],
      failedWhenWritten: new Map([
        ...run.failedWhenWritten,
        [key, new Set(failed)],
      ]),
    });
  }
  for (const entry of run.outbox) {
    const key = entry.submission.idempotencyKey;
    if (entry.status.kind === "sending") {
      steps.push(
        {
          ...run,
          outbox: reduceOutbox(run.outbox, {
            kind: "confirm",
            key,
            messageId: `id-${key}`,
            sequence: "9",
          }),
          arrived: [...run.arrived, key],
        },
        {
          ...run,
          outbox: reduceOutbox(run.outbox, {
            kind: "fail",
            key,
            reason: "Offline",
            mayHaveArrived: false,
          }),
        },
      );
    }
    if (entry.status.kind === "failed") {
      steps.push(
        { ...run, outbox: reduceOutbox(run.outbox, { kind: "retry", key }) },
        { ...run, outbox: reduceOutbox(run.outbox, { kind: "delete", key }) },
      );
    }
    if (entry.status.kind === "sent")
      steps.push({
        ...run,
        outbox: reduceOutbox(run.outbox, { kind: "show", upTo: "9" }),
      });
  }
  return steps.map(startNext);
}

describe("Outbox", () => {
  test("[control:b04-outbox-order] a later text arrives first only when the earlier one had failed before the person wrote it", () => {
    let runs: readonly Run[] = [
      {
        outbox: EMPTY_OUTBOX,
        written: [],
        arrived: [],
        failedWhenWritten: new Map(),
      },
    ];
    let reordered = 0;
    for (let depth = 0; depth < 8; depth += 1) {
      runs = runs.flatMap(stepsOf);
      for (const run of runs) {
        expect(new Set(run.arrived).size).toBe(run.arrived.length);
        expect(
          run.outbox.filter((entry) => entry.status.kind === "sending").length,
        ).toBeLessThanOrEqual(1);
        run.arrived.forEach((later, place) => {
          for (const earlier of run.written.slice(
            0,
            run.written.indexOf(later),
          )) {
            if (run.arrived.slice(0, place).includes(earlier)) continue;
            const isStillPossible =
              run.arrived.includes(earlier) ||
              run.outbox.some(
                (entry) => entry.submission.idempotencyKey === earlier,
              );
            if (!isStillPossible) continue;
            reordered += 1;
            expect(run.failedWhenWritten.get(later)?.has(earlier)).toBe(true);
          }
        });
      }
    }
    expect(reordered).toBeGreaterThan(0);
  });

  test("[control:b04-outbox-retry] a failure stops the waiting texts, and a retry sends the older failed texts first with the same keys", () => {
    let outbox = write(write(write(EMPTY_OUTBOX, "a"), "b"), "c");
    outbox = reduceOutbox(outbox, { kind: "send", key: "a" });
    expect(nextToSend(outbox)).toBeNull();
    outbox = reduceOutbox(outbox, {
      kind: "fail",
      key: "a",
      reason: "Offline",
      mayHaveArrived: false,
    });
    expect(outbox.map((entry) => entry.status)).toEqual([
      { kind: "failed", reason: "Offline" },
      { kind: "failed", reason: STOPPED_BEHIND_REASON },
      { kind: "failed", reason: STOPPED_BEHIND_REASON },
    ]);
    expect(countRetried(outbox, "b")).toBe(2);
    outbox = reduceOutbox(outbox, { kind: "retry", key: "b" });
    expect(statuses(outbox)).toEqual([
      ["a", "waiting"],
      ["b", "waiting"],
      ["c", "failed"],
    ]);
    expect(nextToSend(outbox)?.submission).toEqual(submission("a"));
  });

  test("[control:b04-outbox-retry-ahead] a failure leaves a text alone that the person wrote earlier and sends again", () => {
    const step = (outbox: Outbox, kind: "send" | "retry", key: string) =>
      reduceOutbox(outbox, { kind, key });
    const fail = (outbox: Outbox, key: string, mayHaveArrived: boolean) =>
      reduceOutbox(outbox, {
        kind: "fail",
        key,
        reason: "Offline",
        mayHaveArrived,
      });
    let outbox = fail(step(write(EMPTY_OUTBOX, "a"), "send", "a"), "a", true);
    outbox = step(write(write(outbox, "b"), "c"), "send", "b");
    outbox = fail(step(outbox, "retry", "a"), "b", false);
    expect(statuses(outbox)).toEqual([
      ["a", "waiting"],
      ["b", "failed"],
      ["c", "failed"],
    ]);
    expect(nextToSend(outbox)?.submission).toEqual(submission("a"));
    outbox = fail(step(outbox, "send", "a"), "a", false);
    expect(outbox.map((entry) => entry.mayHaveArrived)).toEqual([
      true,
      false,
      false,
    ]);
    expect(nextFailedKey(outbox, "b")).toBe("c");
    expect(nextFailedKey(outbox, "c")).toBe("b");
    expect(nextFailedKey(write(EMPTY_OUTBOX, "a"), "a")).toBeNull();
  });

  test("[control:b04-outbox-used-key] a text whose key was used keeps this key until its own Retry, and only this Retry sends it", () => {
    const retry = (key: string) => reduceOutbox(outbox, { kind: "retry", key });
    let outbox = write(write(EMPTY_OUTBOX, "a"), "b");
    outbox = reduceOutbox(outbox, { kind: "send", key: "a" });
    outbox = reduceOutbox(outbox, {
      kind: "fail",
      key: "a",
      reason: "Used",
      mayHaveArrived: false,
      nextKey: "a2",
    });
    expect(countRetried(outbox, "b")).toBe(1);
    expect(statuses(retry("b"))).toEqual([
      ["a", "failed"],
      ["b", "waiting"],
    ]);
    expect(statuses(retry("a"))).toEqual([
      ["a2", "waiting"],
      ["b", "failed"],
    ]);
  });

  test("[control:b04-outbox-after-sent] a text written after a confirmed send stays below it, also before the feed shows that send", () => {
    let outbox = write(EMPTY_OUTBOX, "a");
    outbox = reduceOutbox(outbox, { kind: "send", key: "a" });
    outbox = reduceOutbox(outbox, {
      kind: "confirm",
      key: "a",
      messageId: "id-a",
      sequence: "9",
    });
    outbox = write(outbox, "b");
    expect(outbox.map((entry) => entry.afterSequence)).toEqual(["7", "9"]);
  });

  test("[control:b04-outbox-delete] only a failed text can be deleted, and the others stay", () => {
    let outbox = write(write(EMPTY_OUTBOX, "a"), "b");
    outbox = reduceOutbox(outbox, { kind: "send", key: "a" });
    expect(
      statuses(reduceOutbox(outbox, { kind: "delete", key: "a" })),
    ).toEqual(statuses(outbox));
    outbox = reduceOutbox(outbox, {
      kind: "fail",
      key: "a",
      reason: "Offline",
      mayHaveArrived: false,
    });
    expect(
      statuses(reduceOutbox(outbox, { kind: "delete", key: "a" })),
    ).toEqual([["b", "failed"]]);
  });
});

describe("Send key", () => {
  const press = (over: Partial<SendKeyPress> = {}): SendKeyPress => ({
    key: "Enter",
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    isComposing: false,
    keyCode: 13,
    ...over,
  });
  const desk = { sendKey: "enter", isTouch: false } as const;

  test.each([
    ["Enter", press(), true, false, false],
    ["Shift+Enter", press({ shiftKey: true }), false, false, false],
    ["Alt+Enter", press({ altKey: true }), false, false, false],
    ["Cmd+Enter", press({ metaKey: true }), true, true, true],
    ["Ctrl+Enter", press({ ctrlKey: true }), true, true, true],
    ["another key", press({ key: "a", metaKey: true }), false, false, false],
    [
      "Enter in a composition",
      press({ isComposing: true }),
      false,
      false,
      false,
    ],
    [
      "Enter that ends a composition in Safari",
      press({ keyCode: 229 }),
      false,
      false,
      false,
    ],
  ])("[control:b04-send-key] %s", (_name, key, enter, modEnter, touch) => {
    expect(isSendPress(key, desk)).toBe(enter);
    expect(isSendPress(key, { ...desk, sendKey: "mod-enter" })).toBe(modEnter);
    expect(isSendPress(key, { ...desk, isTouch: true })).toBe(touch);
  });

  test("the hint names the key that sends, and a touch screen has no hint", () => {
    expect(describeSendKey({ ...desk, isApple: true })).toBe(
      "Enter sends. Shift+Enter adds a line.",
    );
    expect(
      describeSendKey({ sendKey: "mod-enter", isTouch: false, isApple: true }),
    ).toBe("⌘+Enter sends. Enter adds a line.");
    expect(
      describeSendKey({ sendKey: "mod-enter", isTouch: false, isApple: false }),
    ).toBe("Ctrl+Enter sends. Enter adds a line.");
    expect(
      describeSendKey({ sendKey: "enter", isTouch: true, isApple: true }),
    ).toBe("");
  });
});
