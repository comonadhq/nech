import { describe, expect, test } from "bun:test";
import type { ChatScope } from "../src/lib/chat-memory";
import type { FoundFile, UploadOutcome } from "../src/lib/file-sending";
import {
  createLargeUploads,
  LARGE_UPLOAD_LIMITS,
  type BytesAnswer,
  type LargeStep,
  type StartAnswer,
} from "../src/lib/large-upload";

const office: ChatScope = {
  workspaceId: "w1",
  workspaceSlug: "northwind",
  participantId: "alice",
  conversationId: "office",
  label: "#office",
  href: "/w/northwind/channels/office",
};
const STORED: UploadOutcome = {
  kind: "stored",
  stored: { artefactId: "artefact", versionId: "version" },
};
const SIZE = 5_000_000;
const part = (percent: number) => (SIZE / 100) * percent;
const BROKEN_WORDS = "The connection broke. Try again";
const ENDED_WORDS = "This upload ended before the file was there. Try again";

const open: StartAnswer = {
  kind: "open",
  address: { uploadUrl: "https://api.example/upload", secret: "film.mp4" },
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function createPhone({
  starts = [],
  closes = [],
  savesData = false,
  hidesAtStart = false,
}: {
  readonly starts?: readonly (StartAnswer | Promise<StartAnswer>)[];
  readonly closes?: readonly FoundFile[];
  readonly savesData?: boolean;
  readonly hidesAtStart?: boolean;
} = {}) {
  const calls: string[] = [];
  const steps: Record<string, LargeStep[]> = {};
  const listeners = new Set<() => void>();
  const waits = new Set<{ readonly due: number; readonly end: () => void }>();
  const answersOfStart = [...starts];
  const answersOfClose = [...closes];
  let line: {
    readonly sent: (bytes: number) => void;
    readonly answer: (answer: BytesAnswer) => void;
  } | null = null;
  let now = 0;
  let isVisible = true;
  let isOnline = true;
  let awake = 0;
  const uploads = createLargeUploads({
    start: async ({ name }) => {
      calls.push(`start ${name} at ${now / 1_000}`);
      if (hidesAtStart) isVisible = false;
      return (
        answersOfStart.shift() ?? {
          kind: "open",
          address: { uploadUrl: "https://api.example/upload", secret: name },
        }
      );
    },
    sendBytes: ({ secret }, _file, sent, signal) => {
      calls.push(`send ${secret}`);
      return new Promise((resolve) => {
        line = { sent, answer: resolve };
        signal.addEventListener("abort", () => {
          calls.push("the bytes stop");
          resolve({ kind: "broken" });
        });
      });
    },
    close: async ({ name }) => {
      calls.push(`close ${name}`);
      return answersOfClose.shift() ?? { kind: "none" };
    },
    wait: (ms, signal) =>
      new Promise((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        const wait = {
          due: now + ms,
          end: () => {
            waits.delete(wait);
            resolve();
          },
        };
        waits.add(wait);
        signal.addEventListener("abort", wait.end, { once: true });
      }),
    now: () => now,
    page: {
      isVisible: () => isVisible,
      isOnline: () => isOnline,
      savesData: () => savesData,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      keepAwake: () => {
        awake += 1;
        return () => {
          awake -= 1;
        };
      },
    },
  });
  const say = async (change: () => void) => {
    change();
    for (const listener of new Set(listeners)) listener();
    await settle();
  };
  const useLine = () => {
    if (line === null) throw new Error("no bytes are on their way");
    return line;
  };
  return {
    calls,
    steps,
    countAwake: () => awake,
    countListeners: () => listeners.size,
    hide: () => say(() => (isVisible = false)),
    show: () => say(() => (isVisible = true)),
    lose: () => say(() => (isOnline = false)),
    find: () => say(() => (isOnline = true)),
    sent: async (bytes: number) => {
      useLine().sent(bytes);
      await settle();
    },
    answer: async (answer: BytesAnswer) => {
      useLine().answer(answer);
      await settle();
    },
    sleep: (seconds: number) => {
      now += seconds * 1_000;
    },
    pass: async (seconds: number) => {
      const until = now + seconds * 1_000;
      while (true) {
        const next = [...waits]
          .filter(({ due }) => due <= until)
          .sort((one, other) => one.due - other.due)[0];
        if (next === undefined) break;
        now = Math.max(now, next.due);
        next.end();
        await settle();
      }
      now = until;
    },
    begin: (name = "film.mp4") => {
      const stop = new AbortController();
      const person = new AbortController();
      const own: LargeStep[] = [];
      steps[name] = own;
      let outcome: UploadOutcome | null = null;
      const ended = uploads
        .send(
          {
            scope: office,
            file: new File([new Uint8Array(SIZE)], name),
            name,
            key: `${name}:0`,
          },
          { stop: stop.signal, person: person.signal },
          (step) => own.push(step),
        )
        .then((value) => (outcome = value));
      return {
        ended,
        outcome: () => outcome,
        stop: async () => {
          stop.abort();
          await settle();
        },
        leave: async () => {
          person.abort();
          await settle();
        },
      };
    },
  };
}

describe("A file above 4 MB", () => {
  test("[control:large-page-steps] shows the bytes that left, then that Nech saves it, and it is there only after the answer", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    expect(phone.countAwake()).toBe(1);
    for (const percent of [0.4, 43.1, 43.2, 99.9, 100])
      await phone.sent(part(percent));
    expect(film.outcome()).toBeNull();
    expect(phone.steps["film.mp4"]).toEqual([
      { kind: "waiting" },
      { kind: "uploading", percent: 0, isAgain: false },
      { kind: "uploading", percent: 43, isAgain: false },
      { kind: "uploading", percent: 99, isAgain: false },
      { kind: "saving" },
    ]);
    await phone.answer(STORED);
    expect(film.outcome()).toEqual(STORED);
    expect(phone.calls).toEqual(["start film.mp4 at 0", "send film.mp4"]);
    expect([phone.countAwake(), phone.countListeners()]).toEqual([0, 0]);
  });

  test("[control:large-page-silence] a call may be silent for as long as the API works, and a dead line ends after that", async () => {
    const phone = createPhone();
    phone.begin();
    await settle();
    await phone.pass(59);
    await phone.sent(part(1));
    await phone.pass(59);
    expect(phone.calls).not.toContain("the bytes stop");
    await phone.pass(1);
    expect(phone.calls).toEqual([
      "start film.mp4 at 0",
      "send film.mp4",
      "the bytes stop",
      "start film.mp4 at 119",
      "send film.mp4",
    ]);
    await phone.sent(SIZE);
    await phone.pass(189);
    expect(phone.calls).toHaveLength(5);
    await phone.pass(1);
    expect(phone.calls[5]).toBe("the bytes stop");
  });

  test("[control:large-page-lost-answer] after the last byte it waits, then asks for the file, and sends nothing again", async () => {
    const phone = createPhone({ starts: [open, STORED] });
    const film = phone.begin();
    await settle();
    await phone.sent(SIZE);
    await phone.answer({ kind: "broken" });
    expect(phone.calls).toHaveLength(2);
    await phone.pass(5);
    expect(phone.calls).toEqual([
      "start film.mp4 at 0",
      "send film.mp4",
      "start film.mp4 at 5",
    ]);
    expect(film.outcome()).toEqual(STORED);
  });

  test("[control:large-page-broken] a broken line starts two times again, and then the person decides", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    for (const _ of [1, 2, 3]) {
      await phone.sent(part(8));
      await phone.answer({ kind: "broken" });
    }
    expect(phone.calls.filter((call) => call.startsWith("send"))).toHaveLength(
      3,
    );
    expect(phone.calls.slice(-2)).toEqual([
      "start film.mp4 at 0",
      "close film.mp4",
    ]);
    expect(film.outcome()).toEqual({ kind: "refused", reason: BROKEN_WORDS });
    expect(phone.steps["film.mp4"]).toContainEqual({
      kind: "uploading",
      percent: 8,
      isAgain: true,
    });
  });

  test("[control:large-page-saves-data] a person who saves data sends the bytes one time, and the app only asks for the file", async () => {
    const phone = createPhone({ savesData: true });
    const film = phone.begin();
    await settle();
    await phone.sent(part(8));
    await phone.answer({ kind: "broken" });
    expect(phone.calls).toEqual([
      "start film.mp4 at 0",
      "send film.mp4",
      "start film.mp4 at 0",
      "close film.mp4",
    ]);
    expect(film.outcome()).toEqual({ kind: "refused", reason: BROKEN_WORDS });
  });

  test("[control:large-page-ended] an ended upload asks for the file one time, and says that it ended when no file is there", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    await phone.answer({ kind: "ended" });
    expect(phone.calls.slice(2)).toEqual([
      "start film.mp4 at 0",
      "close film.mp4",
    ]);
    expect(film.outcome()).toEqual({ kind: "refused", reason: ENDED_WORDS });
  });

  test("[control:large-page-lost-access] a person who loses the chat after the last bytes hears that the file can be there", async () => {
    for (const [percent, outcome] of [
      [100, { kind: "no-access", canBeThere: true }],
      [40, { kind: "no-access" }],
    ] as const) {
      const phone = createPhone({ starts: [open, { kind: "no-access" }] });
      const film = phone.begin();
      await settle();
      await phone.sent(part(percent));
      await phone.answer({ kind: "broken" });
      await phone.pass(5);
      expect(film.outcome()).toEqual(outcome);
    }

    const again = createPhone({ starts: [open, open, { kind: "no-access" }] });
    const film = again.begin();
    await settle();
    for (const percent of [100, 10]) {
      await again.sent(part(percent));
      await again.answer({ kind: "broken" });
      await again.pass(5);
    }
    expect(film.outcome()).toEqual({ kind: "no-access" });
  });

  test("[control:large-page-busy] a busy API gets its time, and after three tries the person reads when to try again", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    for (const _ of [1, 2, 3]) {
      await phone.sent(SIZE);
      await phone.answer({ kind: "busy", waitMs: 7_000 });
      expect(phone.steps["film.mp4"]?.at(-1)).toEqual({ kind: "waiting" });
      await phone.pass(6);
      await phone.pass(1);
    }
    expect(phone.calls.filter((call) => call.startsWith("start"))).toEqual([
      "start film.mp4 at 0",
      "start film.mp4 at 7",
      "start film.mp4 at 14",
      "start film.mp4 at 21",
    ]);
    expect(film.outcome()).toEqual({
      kind: "refused",
      reason:
        "Nech takes no more files at this moment. Try again in one minute",
    });
  });

  test("[control:large-page-refused] a refusal closes the upload and gives its words, and the start decides before a byte moves", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    await phone.answer({ kind: "refused", reason: "The line is too slow" });
    expect(film.outcome()).toEqual({
      kind: "refused",
      reason: "The line is too slow",
    });
    expect(phone.calls.at(-1)).toBe("close film.mp4");

    const full: UploadOutcome = { kind: "refused", reason: "No space" };
    const other = createPhone({ starts: [full] });
    const photo = other.begin();
    await settle();
    expect(photo.outcome()).toEqual(full);
    expect(other.calls).toEqual(["start film.mp4 at 0"]);
  });

  test("[control:large-page-no-start] a start with no answer gives the turn back, because no byte moved", async () => {
    const phone = createPhone({ starts: [{ kind: "no-answer" }] });
    const film = phone.begin();
    await settle();
    expect(film.outcome()).toEqual({ kind: "busy", why: "no-line" });
    expect(phone.calls).toEqual(["start film.mp4 at 0"]);
  });
});

describe("A person who leaves the page during a large file", () => {
  test("[control:large-page-away] the app starts again when the page is there again, and these tries do not count", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    for (const _ of [1, 2, 3, 4]) {
      await phone.hide();
      const { length } = phone.calls;
      await phone.answer({ kind: "broken" });
      await phone.pass(300);
      expect(phone.calls).toHaveLength(length);
      await phone.show();
      expect(phone.calls.at(-1)).toBe("send film.mp4");
    }
    expect(film.outcome()).toBeNull();
    await phone.answer(STORED);
    expect(film.outcome()).toEqual(STORED);
  });

  test("[control:large-page-away-refused] a line that the API gave up while the person was away starts again, also when the answer comes after the last byte", async () => {
    const reason = "The connection is too slow";
    const tooSlow: BytesAnswer = { kind: "too-slow", reason };
    for (const isLate of [false, true]) {
      const phone = createPhone();
      const film = phone.begin();
      await settle();
      await phone.sent(part(8));
      await phone.hide();
      await phone.show();
      if (isLate) await phone.sent(SIZE);
      await phone.answer(tooSlow);
      await phone.pass(5);
      expect(film.outcome()).toBeNull();
      expect(phone.calls.at(-1)).toBe("send film.mp4");
      await phone.answer(tooSlow);
      expect(film.outcome()).toEqual({ kind: "refused", reason });
    }
  });

  test("[control:large-page-away-ended] an upload that ended while the person was away starts again, and a refusal of the file is the end", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    await phone.hide();
    await phone.show();
    await phone.answer({ kind: "ended" });
    expect(phone.calls.at(-1)).toBe("send film.mp4");
    await phone.hide();
    await phone.show();
    const other: BytesAnswer = { kind: "refused", reason: "A different file" };
    await phone.answer(other);
    expect(film.outcome()).toEqual(other);
    expect(phone.calls.at(-1)).toBe("close film.mp4");
  });

  test("[control:large-page-away-early] a page that hides before the first byte costs no try", async () => {
    const phone = createPhone({ hidesAtStart: true });
    const film = phone.begin();
    await settle();
    for (const _ of [1, 2, 3, 4]) {
      await phone.answer({ kind: "broken" });
      await phone.show();
    }
    expect(film.outcome()).toBeNull();
    expect(phone.calls.at(-1)).toBe("send film.mp4");
  });

  test("[control:large-page-hidden-row] the next file of the row goes out while the person looks at a different tab", async () => {
    const phone = createPhone();
    phone.begin("first.mp4");
    phone.begin("second.mp4");
    await settle();
    await phone.hide();
    await phone.answer(STORED);
    expect(phone.calls.at(-1)).toBe("send second.mp4");
  });

  test("[control:large-page-away-limit] six sends of one file are the end, also for a person who comes and goes", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    for (const _ of [1, 2, 3, 4, 5, 6]) {
      await phone.hide();
      await phone.answer({ kind: "broken" });
      await phone.show();
    }
    expect(phone.calls.filter((call) => call.startsWith("send"))).toHaveLength(
      LARGE_UPLOAD_LIMITS.longestSends,
    );
    expect(film.outcome()).toEqual({ kind: "refused", reason: BROKEN_WORDS });
  });

  test("[control:large-page-hidden-goes-on] a hidden page ends no call, and the time starts again when the person comes back", async () => {
    const phone = createPhone();
    phone.begin();
    await settle();
    await phone.hide();
    await phone.pass(600);
    await phone.show();
    await phone.pass(59);
    expect(phone.calls).not.toContain("the bytes stop");
    await phone.pass(1);
    expect(phone.calls).toContain("the bytes stop");
  });

  test("[control:large-page-offline] with no connection the tile says so, and nothing starts before it is back", async () => {
    const phone = createPhone();
    phone.begin();
    await settle();
    expect(phone.countAwake()).toBe(1);
    await phone.lose();
    await phone.answer({ kind: "broken" });
    expect(phone.steps["film.mp4"]?.at(-1)).toEqual({ kind: "no-connection" });
    expect(phone.calls).toHaveLength(2);
    expect(phone.countAwake()).toBe(0);
    await phone.find();
    expect(phone.countAwake()).toBe(1);
    expect(phone.calls).toHaveLength(4);
    expect(phone.steps["film.mp4"]?.at(-1)).toEqual({
      kind: "uploading",
      percent: 0,
      isAgain: true,
    });
  });
});

describe("A start with no answer", () => {
  const LOST: StartAnswer = { kind: "no-answer" };

  test("[control:large-page-lost-starts] after an absence it costs no try, and the file arrives", async () => {
    const phone = createPhone({
      starts: [open, LOST, open, LOST, open, LOST, open, LOST, open],
    });
    const film = phone.begin();
    await settle();
    for (const _ of [1, 2, 3, 4]) {
      await phone.sent(part(8));
      await phone.hide();
      await phone.answer({ kind: "broken" });
      await phone.show();
      expect(phone.steps["film.mp4"]?.at(-1)).toEqual({ kind: "waiting" });
      await phone.pass(5);
      expect(phone.calls.at(-1)).toBe("send film.mp4");
    }
    await phone.answer(STORED);
    expect(film.outcome()).toEqual(STORED);
  });

  test("[control:large-page-lost-starts-end] two minutes with no answer are the end, and the words say only what the app knows", async () => {
    for (const [percent, outcome] of [
      [8, { kind: "refused", reason: BROKEN_WORDS }],
      [99, { kind: "no-answer" }],
      [100, { kind: "no-answer" }],
    ] as const) {
      const phone = createPhone({
        starts: [open, ...Array.from({ length: 60 }, () => LOST)],
      });
      const film = phone.begin();
      await settle();
      await phone.sent(part(percent));
      await phone.answer({ kind: "broken" });
      await phone.pass(119);
      expect(film.outcome()).toBeNull();
      await phone.pass(11);
      expect(film.outcome()).toEqual(outcome);
      expect(phone.countAwake()).toBe(0);
    }
  });

  test("[control:large-page-lost-starts-return] the two minutes begin again when the person comes back", async () => {
    const phone = createPhone({
      starts: [open, ...Array.from({ length: 60 }, () => LOST)],
    });
    const film = phone.begin();
    await settle();
    await phone.answer({ kind: "broken" });
    await phone.pass(100);
    await phone.hide();
    await phone.pass(100);
    await phone.show();
    await phone.pass(100);
    expect(film.outcome()).toBeNull();
    await phone.pass(30);
    expect(film.outcome()).toEqual({ kind: "refused", reason: BROKEN_WORDS });
  });

  test("[control:large-page-asleep] a phone that stops the page during a wait or a start does not use up the two minutes", async () => {
    for (const isDuringStart of [false, true]) {
      const slow = Promise.withResolvers<StartAnswer>();
      const phone = createPhone({
        starts: [open, isDuringStart ? slow.promise : LOST, LOST, LOST, open],
      });
      const film = phone.begin();
      await settle();
      await phone.sent(part(8));
      await phone.answer({ kind: "broken" });
      await phone.hide();
      phone.sleep(600);
      await phone.show();
      slow.resolve(LOST);
      await settle();
      await phone.pass(15);
      expect(film.outcome()).toBeNull();
      expect(phone.calls.at(-1)).toBe("send film.mp4");
      await phone.answer(STORED);
      expect(phone.countListeners()).toBe(0);
    }
  });

  test("[control:large-page-offline-later] a connection that goes while the page waits replaces the old percent", async () => {
    const phone = createPhone();
    phone.begin();
    await settle();
    await phone.sent(part(43));
    await phone.hide();
    await phone.answer({ kind: "broken" });
    await phone.lose();
    await phone.show();
    expect(phone.steps["film.mp4"]?.at(-1)).toEqual({ kind: "no-connection" });
  });
});

describe("Stop during a large file", () => {
  test("[control:large-page-stop-known] with no answer to the close, a file whose last bytes never left is not there", async () => {
    for (const [percent, outcome] of [
      [40, { kind: "stopped" }],
      [97, { kind: "no-answer" }],
      [100, { kind: "no-answer" }],
    ] as const) {
      const phone = createPhone({ closes: [{ kind: "unknown" }] });
      const film = phone.begin();
      await settle();
      await phone.sent(part(percent));
      await phone.lose();
      await phone.answer({ kind: "broken" });
      await film.stop();
      expect(film.outcome()).toEqual(outcome);
    }
  });

  test("[control:large-page-gone] a file that somebody took back is no doubt after Stop, and a new try says the next step", async () => {
    const phone = createPhone({
      starts: [open, { kind: "gone" }],
      closes: [{ kind: "there", artefactId: "artefact" }],
    });
    const film = phone.begin();
    await settle();
    await phone.sent(SIZE);
    await film.stop();
    expect(film.outcome()).toEqual({ kind: "stopped", hasNoFile: true });

    const again = createPhone({ starts: [{ kind: "gone" }] });
    const photo = again.begin();
    await settle();
    expect(photo.outcome()).toEqual({
      kind: "refused",
      reason: "Nech did not take this file. Add it again",
    });
  });

  test("[control:large-page-late-progress] a browser tells the progress only each 50 ms, so the last 2 MiB count as sent", async () => {
    const lastBytes = 2 * 1_048_576;
    for (const [sentBytes, outcome] of [
      [SIZE - lastBytes, { kind: "no-answer" }],
      [SIZE - lastBytes - 1, { kind: "stopped" }],
    ] as const) {
      const phone = createPhone({ closes: [{ kind: "unknown" }] });
      const film = phone.begin();
      await settle();
      await phone.sent(sentBytes);
      await phone.lose();
      await phone.answer({ kind: "broken" });
      await film.stop();
      expect(film.outcome()).toEqual(outcome);
    }
  });

  test("[control:large-page-stop] the bytes stop and the upload closes", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    await phone.sent(part(8));
    await film.stop();
    expect(phone.calls.slice(2)).toEqual(["the bytes stop", "close film.mp4"]);
    expect(film.outcome()).toEqual({ kind: "stopped", hasNoFile: true });
    expect([phone.countAwake(), phone.countListeners()]).toEqual([0, 0]);
  });

  test("[control:large-page-stop-stored] a file that was there already is named, and an unknown end is no clean end", async () => {
    const phone = createPhone({
      starts: [open, STORED],
      closes: [{ kind: "there", artefactId: "artefact" }],
    });
    const film = phone.begin();
    await settle();
    await phone.sent(SIZE);
    await film.stop();
    expect(film.outcome()).toEqual(STORED);

    const lost = createPhone({ closes: [{ kind: "unknown" }] });
    const photo = lost.begin();
    await settle();
    await lost.sent(SIZE);
    await photo.stop();
    expect(photo.outcome()).toEqual({ kind: "no-answer" });
  });

  test("[control:large-page-person] a different person ends the bytes, and no call goes out in their name", async () => {
    const phone = createPhone();
    const film = phone.begin();
    await settle();
    await film.leave();
    expect(phone.calls.slice(2)).toEqual(["the bytes stop"]);
    expect(film.outcome()).toEqual({ kind: "stopped" });
  });

  test("[control:large-page-stop-early] a Stop before the page is ready starts nothing", async () => {
    const phone = createPhone();
    await phone.lose();
    const film = phone.begin();
    await settle();
    await film.stop();
    expect(film.outcome()).toEqual({ kind: "stopped" });
    expect(phone.calls).toEqual([]);
  });
});

test("[control:large-page-turns] one large file goes out at a time, and a stopped one leaves the row", async () => {
  const phone = createPhone();
  const first = phone.begin("first.mp4");
  const second = phone.begin("second.mp4");
  phone.begin("third.mp4");
  await settle();
  expect(phone.calls).toEqual(["start first.mp4 at 0", "send first.mp4"]);
  expect(phone.steps["second.mp4"]).toEqual([{ kind: "waiting" }]);
  await second.stop();
  expect(second.outcome()).toEqual({ kind: "stopped" });
  expect(phone.calls).toHaveLength(2);
  await phone.answer(STORED);
  expect(first.outcome()).toEqual(STORED);
  expect(phone.calls.slice(2)).toEqual([
    "start third.mp4 at 0",
    "send third.mp4",
  ]);
  expect(phone.countAwake()).toBe(1);
});
