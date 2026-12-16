import { expect, test } from "bun:test";
import {
  CREDENTIAL_PURPOSES,
  type CredentialForm,
} from "../src/lib/adapters-model";
import {
  appendHeldWakesPage,
  applyHeldWakesPage,
  heldWakeKey,
  releaseHeldWake,
} from "../src/lib/held-wakes-model";
test("[control:b21-web-adapters-model] credential states exclude secrets and old pages cannot restore released wakes", () => {
  expect(CREDENTIAL_PURPOSES).toEqual({
    email: ["resend_api_key", "resend_webhook_secret", "reply_token_key"],
    telegram: [
      "telegram_bot_token",
      "telegram_secret_token",
      "reply_token_key",
    ],
  });
  const purpose = CREDENTIAL_PURPOSES.email[0];
  const forms: CredentialForm[] = [
    { kind: "idle" },
    { kind: "saving", purpose },
    { kind: "saved", purpose, outcome: "saved" },
    { kind: "error", purpose, message: "Failed" },
  ];
  expect(forms.filter((f) => "secret" in f)).toEqual([]);
  const wake = {
    connectionId: "c",
    conversationId: "d",
    heldWakeId: "w",
    holdReason: "quiet",
    firstHeldAt: "a",
    lastHeldAt: "b",
    latestMessageId: "m",
    latestSequence: "1",
    heldCount: 1,
    releaseAfter: null,
  } as const;
  const page = { items: [wake], nextCursor: null };
  const loaded = applyHeldWakesPage(
    { items: [], loadedGen: 0, released: new Set() },
    page,
    1,
    1,
  );
  expect(loaded.items).toEqual([wake]);
  const released = releaseHeldWake(loaded, heldWakeKey(wake), {
    outcome: "released",
    outboxId: "o",
  });
  expect(released.items).toEqual([]);
  expect(applyHeldWakesPage(released, page, 1, 2)).toBe(released);

  const secondWake = { ...wake, heldWakeId: "w2", conversationId: "d2" };
  const pageOne = applyHeldWakesPage(
    { items: [], loadedGen: 0, released: new Set(), nextCursor: null },
    { items: [wake], nextCursor: "cursor-2" },
    1,
    1,
  );
  expect(pageOne.nextCursor).toBe("cursor-2");
  const pageTwo = appendHeldWakesPage(
    pageOne,
    { items: [wake, secondWake], nextCursor: null },
    2,
    2,
  );
  expect(pageTwo.items).toEqual([wake, secondWake]);
  expect(pageTwo.nextCursor).toBeNull();
  const afterRelease = releaseHeldWake(pageOne, heldWakeKey(wake), {
    outcome: "released",
    outboxId: "o",
  });
  expect(
    appendHeldWakesPage(
      afterRelease,
      { items: [wake, secondWake], nextCursor: null },
      2,
      2,
    ).items,
  ).toEqual([secondWake]);
  expect(
    appendHeldWakesPage(
      afterRelease,
      { items: [wake, secondWake], nextCursor: null },
      2,
      3,
    ),
  ).toBe(afterRelease);
});
