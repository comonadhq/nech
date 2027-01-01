import { expect, test } from "bun:test";
import {
  ADAPTER_ACCOUNT_KEPT,
  ADAPTER_KIND_ACTIVE,
  TELEGRAM_REPLIES_OFF,
} from "@nech/contracts";
import { createElement } from "react";
import {
  saveAdapterCredential,
  saveAdapterSettings,
} from "../src/components/adapters/adapters-api";
import {
  AdaptersClient,
  type AdaptersClientProps,
} from "../src/components/adapters-client";
import {
  CREDENTIAL_PURPOSES,
  type CredentialForm,
} from "../src/lib/adapters-model";
import {
  appendHeldWakesPage,
  applyHeldWakesPage,
  canLoadMoreHeldWakes,
  heldWakeKey,
  nextHeldWakesNotice,
  releaseHeldWake,
} from "../src/lib/held-wakes-model";
import { createLatestRequestGuard } from "../src/lib/list-sync";
import { renderPage } from "./render-page";

const MAIL = crypto.randomUUID();
const CHAT = crypto.randomUUID();
const OFF = crypto.randomUUID();
const link = (adapterId: string, status: string) => ({
  adapterId,
  bindingId: crypto.randomUUID(),
  emailAddress: status + "@example.org",
  kind: "email",
  participantId: crypto.randomUUID(),
  revokedAt: status === "revoked" ? "2026-12-24T00:00:00.000Z" : null,
  status,
  telegramUserId: null,
  verifiedAt: "2026-12-24T00:00:00.000Z",
});
function adaptersPage(props: Partial<AdaptersClientProps>) {
  return renderPage(
    createElement(AdaptersClient, {
      workspaceSlug: "team",
      available: [],
      mine: [],
      adapters: null,
      bindings: [],
      ...props,
    }),
  ).replaceAll("<!-- -->", "");
}

test("[control:adapter-link-readers] the page says who can read the Messages of each Adapter, and names the bot", () => {
  const mail = {
    adapterId: MAIL,
    displayName: "Mail",
    kind: "email",
    emailReplyDomain: "example.org",
    telegramBotUsername: null,
  } as const;
  const chat = {
    adapterId: CHAT,
    displayName: "Chat",
    kind: "telegram",
    emailReplyDomain: null,
    telegramBotUsername: "team_bot",
  } as const;
  const answers = "can possibly answer in your name";
  const mailPage = adaptersPage({ available: [mail] });
  expect(mailPage).toContain(
    "The person who controls this mail account can read the Messages that Nech sends you here.",
  );
  expect(mailPage).not.toContain(answers);
  const chatPage = adaptersPage({ available: [chat] });
  expect(chatPage).toContain("Telegram bot: @team_bot");
  expect(chatPage).toContain(
    "The person who controls this bot can read the Messages that Nech sends you here. This person can also change what you see, and " +
      answers +
      ".",
  );
});

test("[control:adapter-link-off] a live link on an Adapter that is not available says that the Adapter is off", () => {
  const page = adaptersPage({
    available: [
      {
        adapterId: MAIL,
        displayName: "Mail",
        kind: "email",
        emailReplyDomain: "example.org",
        telegramBotUsername: null,
      },
    ],
    mine: [link(MAIL, "active"), link(OFF, "active"), link(OFF, "revoked")],
  });
  expect(page.match(/@example\.org · [\w ]+/g)).toEqual([
    "@example.org · active",
    "@example.org · Adapter is off",
    "@example.org · revoked",
  ]);
});

test("[control:adapter-bot-name-form] an admin types a bot name for a new Adapter only", () => {
  const page = adaptersPage({
    adapters: [
      {
        adapterId: CHAT,
        displayName: "Chat",
        emailFrom: null,
        emailReplyDomain: null,
        kind: "telegram",
        status: "active",
        telegramBotUsername: "team_bot",
        version: 1,
      },
    ],
  });
  expect(page).toContain("Telegram bot: @team_bot.");
  expect(page).not.toContain("Telegram bot username");
});

test("[control:adapter-refusal-text] the page says what to do after each refusal", async () => {
  const original = globalThis.fetch;
  const answer: { status: number; body: object } = { status: 200, body: {} };
  globalThis.fetch = Object.assign(
    async () => Response.json(answer.body, { status: answer.status }),
    { preconnect: original.preconnect },
  );
  const reply = (status: number, body: object) =>
    Object.assign(answer, { status, body });
  const credential = (purpose = "telegram_bot_token") =>
    saveAdapterCredential("team", CHAT, purpose, "secret");
  const settings = () =>
    saveAdapterSettings("team", {
      adapterId: MAIL,
      expectedVersion: 1,
      kind: "email",
      settings: {},
    });
  try {
    reply(200, { outcome: TELEGRAM_REPLIES_OFF });
    expect(await credential()).toEqual({
      kind: "saved",
      outcome: TELEGRAM_REPLIES_OFF,
    });
    const messages = [];
    for (const status of [400, 409, 503, 402]) {
      reply(status, { error: { code: "CONFLICT", message: "No" } });
      const outcome = await credential();
      messages.push(outcome.kind === "error" ? outcome.message : outcome.kind);
    }
    expect(messages).toEqual([
      "Nech did not save this secret. Copy the whole present secret from the provider and try again.",
      ADAPTER_ACCOUNT_KEPT,
      "The provider or Nech did not answer. Try again.",
      "Credential update failed.",
    ]);
    reply(400, { error: { code: "INVALID_INPUT", message: "No" } });
    expect(await credential("reply_token_key")).toEqual({
      kind: "error",
      message:
        "Nech did not save this key. Make a random key of 16 to 512 bytes yourself and try again.",
    });
    for (const [status, answered, message] of [
      [409, ADAPTER_ACCOUNT_KEPT, ADAPTER_ACCOUNT_KEPT],
      [409, ADAPTER_KIND_ACTIVE, ADAPTER_KIND_ACTIVE],
      [409, "adapter conflict", "Adapter changed. Reload before saving."],
      [400, "No", "Check the adapter settings."],
    ] as const) {
      reply(status, { error: { code: "CONFLICT", message: answered } });
      expect(await settings()).toEqual({ kind: "refused", message });
    }
  } finally {
    globalThis.fetch = original;
  }
});
test("[control:b21-web-adapters-model] credential states exclude secrets and old pages cannot restore released wakes", () => {
  expect(CREDENTIAL_PURPOSES).toEqual({
    email: ["resend_api_key", "resend_webhook_secret", "reply_token_key"],
    telegram: ["telegram_bot_token", "reply_token_key"],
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
    1,
    1,
  );
  expect(pageTwo.items).toEqual([wake, secondWake]);
  expect(pageTwo.loadedGen).toBe(1);
  expect(pageTwo.nextCursor).toBeNull();
  const afterRelease = releaseHeldWake(pageOne, heldWakeKey(wake), {
    outcome: "released",
    outboxId: "o",
  });
  expect(
    appendHeldWakesPage(
      afterRelease,
      { items: [wake, secondWake], nextCursor: null },
      1,
      1,
    ).items,
  ).toEqual([secondWake]);
  expect(
    appendHeldWakesPage(
      afterRelease,
      { items: [wake, secondWake], nextCursor: null },
      1,
      2,
    ),
  ).toBe(afterRelease);

  const loadGuard = createLatestRequestGuard();
  const moreGuard = createLatestRequestGuard();
  const refreshTicket = loadGuard.begin();
  const staleMoreTicket = moreGuard.begin();
  expect(refreshTicket.signal.aborted).toBe(false);
  expect(refreshTicket.isLatest()).toBe(true);
  expect(staleMoreTicket.isLatest()).toBe(true);
  expect(canLoadMoreHeldWakes(pageOne, 1)).toBe(true);
  expect(canLoadMoreHeldWakes(pageOne, 2)).toBe(false);
  expect(
    appendHeldWakesPage(
      pageOne,
      { items: [secondWake], nextCursor: null },
      3,
      3,
    ),
  ).toBe(pageOne);
  expect(
    appendHeldWakesPage(
      pageOne,
      { items: [secondWake], nextCursor: null },
      1,
      2,
    ),
  ).toBe(pageOne);
  moreGuard.cancel();
  expect(staleMoreTicket.signal.aborted).toBe(true);
  expect(refreshTicket.signal.aborted).toBe(false);
  const refreshed = applyHeldWakesPage(
    pageOne,
    { items: [], nextCursor: null },
    2,
    2,
  );
  expect(refreshed.items).toEqual([]);
  expect(refreshed.loadedGen).toBe(2);

  const afterLoadErr = nextHeldWakesNotice(
    { kind: "none" },
    { kind: "load-error", text: "Could not load the wake-ups." },
  );
  expect(afterLoadErr).toEqual({
    kind: "load-error",
    text: "Could not load the wake-ups.",
  });
  const afterReleaseErr = nextHeldWakesNotice(afterLoadErr, {
    kind: "release",
    text: "Release failed.",
  });
  expect(afterReleaseErr).toEqual({
    kind: "release",
    text: "Release failed.",
  });
  expect(nextHeldWakesNotice(afterLoadErr, { kind: "load-ok" })).toEqual({
    kind: "none",
  });
  const afterReleaseOk = nextHeldWakesNotice(afterLoadErr, {
    kind: "release",
    text: "Release result: released",
  });
  expect(nextHeldWakesNotice(afterReleaseOk, { kind: "load-ok" })).toEqual(
    afterReleaseOk,
  );
});
