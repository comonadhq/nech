import { describe, expect, test } from "bun:test";
import { createHistoryQueue } from "../src/lib/history-queue";
import { createFeedHistoryController } from "../src/lib/list-sync";
import {
  createPositionSaver,
  type SaveOutcome,
} from "../src/lib/position-saver";

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const offline: SaveOutcome = {
  kind: "failed",
  reason: "Offline",
  isPermanent: false,
};

function createSaverHarness() {
  const sent: bigint[] = [];
  const answers: ((outcome: SaveOutcome) => void)[] = [];
  const saver = createPositionSaver({
    confirmed: 40n,
    send: (sequence) => {
      sent.push(sequence);
      return new Promise((resolve) => answers.push(resolve));
    },
    saveDelayMs: 1,
    retryDelayMs: 5,
  });
  saver.open();
  return { saver, sent, answers };
}

describe("Position saver", () => {
  test("[control:b04-saver-overlap] a save and a later Mark all that both fail leave the first position to send again", async () => {
    const { saver, sent, answers } = createSaverHarness();
    saver.want(42n);
    await settle(10);
    void saver.save(50n);
    expect(sent).toEqual([42n, 50n]);
    answers[0]?.(offline);
    await settle(20);
    expect(sent).toEqual([42n, 50n]);
    answers[1]?.(offline);
    await settle(20);
    expect(sent).toEqual([42n, 50n, 42n]);
    answers[2]?.({ kind: "saved" });
    await settle(20);
    expect(sent).toHaveLength(3);
  });

  test("[control:b04-saver-hidden] a save at the change of the tab gets the same retry, and one after the close gets none", async () => {
    const { saver, sent, answers } = createSaverHarness();
    saver.want(42n);
    saver.saveNow();
    await settle(10);
    expect(sent).toEqual([42n]);
    answers[0]?.(offline);
    await settle(20);
    expect(sent).toEqual([42n, 42n]);
    answers[1]?.({ ...offline, isPermanent: true });
    await settle(20);
    expect(sent).toHaveLength(2);
    saver.close();
    expect(sent).toHaveLength(3);
    answers[2]?.(offline);
    await settle(20);
    expect(sent).toHaveLength(3);
  });
});

describe("History queue", () => {
  test("[control:b04-queue-press] a gap, a reload that fails and a press that waits still load the older page, and a later run closes the gap", async () => {
    const isBroken = { reload: true };
    const requests: string[] = [];
    const controller = createFeedHistoryController<{ readonly id: string }>({
      initialConversationId: "general",
      fetchPage: async (_conversation, beforeSequence) => {
        requests.push(beforeSequence);
        await settle(1);
        if (isBroken.reload) {
          isBroken.reload = false;
          return { ok: false, error: "Offline" };
        }
        const last = Number(beforeSequence) - 1;
        const first = Math.max(1, last - 9);
        return {
          ok: true,
          messages: Array.from({ length: last - first + 1 }, (_, index) => ({
            id: `m${first + index}`,
          })),
          nextBeforeSequence: first === 1 ? null : String(first),
        };
      },
      getKey: (item) => item.id,
    });
    let pressesDone = 0;
    const queue = createHistoryQueue({
      isSeeking: () => false,
      reload: async () => {
        await controller.sync("general", "41", "m15");
        return controller.getState().error === "" ? "done" : "failed";
      },
      loadOlderPage: async () => {
        await controller.loadOlder("general", "41");
        pressesDone += 1;
      },
    });
    const gap = queue.requestReload();
    void queue.requestOlderPage();
    await gap;
    expect(pressesDone).toBe(1);
    const ids = controller.getState().history.items.map((item) => item.id);
    expect(ids).toEqual(
      Array.from(
        { length: ids.length },
        (_, index) => `m${41 - ids.length + index}`,
      ),
    );
    expect(ids).toContain("m15");
    const before = requests.length;
    await queue.runDue();
    expect(requests).toHaveLength(before);
  });

  test("[control:b04-queue-stops] a reload that fails again stops the queue and stays due", async () => {
    let reloads = 0;
    let presses = 0;
    const queue = createHistoryQueue({
      isSeeking: () => false,
      reload: async () => {
        reloads += 1;
        await settle();
        return "failed";
      },
      loadOlderPage: async () => {
        presses += 1;
      },
    });
    const first = queue.requestReload();
    void queue.requestOlderPage();
    await first;
    expect([reloads, presses]).toEqual([2, 1]);
    await queue.runDue();
    expect(reloads).toBe(3);
    queue.dropReload();
    await queue.runDue();
    expect(reloads).toBe(3);
  });
});
