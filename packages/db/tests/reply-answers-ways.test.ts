import { expect, test } from "bun:test";
import { parseIdempotencyKey } from "@nech/auth";
import {
  answerKnowledgeRequest,
  appendOrHoldMessageInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  ask,
  decide,
  fateOf,
  idOf,
  key,
  office,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";
import {
  answered,
  askedRoom,
  guestQuestion,
  permit,
  read,
  structured,
  sweep,
  TEXT,
  untilBlocked,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";

const EARLY = "I look into it.";

test("[control:reply-answer-older-question] an early reply to an older question does not end the hold after a newer one with no answer", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const older = await ask(f, bob, claude, room);
    if (older.originMessageId === null) throw new Error("expected a message");
    const endPermission = await permit(f, alice, claude, room);
    await idOf(
      say(f, claude, room, { text: EARLY, thread: older.originMessageId }),
    );
    await endPermission();
    const newer = await ask(f, bob, claude, room);
    expect(await structured(f, claude, newer.id, null)).toMatchObject({
      ok: true,
    });
    await sweep(f, older.id);
    expect(
      await fateOf(say(f, claude, room, { text: TEXT, mentions: [bob.id] })),
    ).toBe("waits");
  }));

test("[control:reply-answer-own-words] a reply that went out with a permission is no yes after the permission ends", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, root, reply } = await guestQuestion(f);
    expect(await fateOf(reply(EARLY))).toBe("waits");
    const endPermission = await permit(f, alice, claude, room, dana);
    await withRlsTransaction(f.db, claude.principal, (tx) =>
      appendOrHoldMessageInTx(tx, claude.principal, {
        conversationId: room,
        idempotencyKey: key(),
        blocks: [{ type: "text", text: EARLY }],
        threadRootMessageId: root,
        broadcastToChannel: true,
      }),
    );
    await endPermission();
    expect(await fateOf(say(f, claude, room, { text: TEXT }))).toBe("waits");
  }));

test("[control:reply-answer-after-structured] a repeated old reply does not come back after a structured answer went out", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, question, reply } =
      await guestQuestion(f);
    const old = key();
    expect(await fateOf(reply(EARLY, { idempotencyKey: old }))).toBe("waits");
    const endPermission = await permit(f, alice, claude, room, dana);
    expect(await structured(f, claude, question.id, TEXT)).toMatchObject({
      ok: true,
    });
    await endPermission();
    expect(await fateOf(reply(EARLY, { idempotencyKey: old }))).toBe("waits");
    expect(await waitingMessages(f, alice)).toEqual([]);
    expect((await waitingAnswersOf(f, alice)).length).toBe(0);
    expect(await read(f, dana, question.id)).toMatchObject({ answer: TEXT });
  }));

test("[control:reply-answer-hidden-key] an AI cannot hide its own reply behind the key of a share notice", () =>
  fixture(async (f) => {
    const { claude, codex, room, question, root } = await askedRoom(f);
    const reply = await idOf(
      say(f, claude, room, {
        text: TEXT,
        thread: root,
        idempotencyKey: must(parseIdempotencyKey("share-notice:mine")),
      }),
    );
    expect(await read(f, codex, question.id)).toEqual(answered(reply));
  }));

async function repliedTooEarly(f: Fixture) {
  const { alice, person, ai, chat, guest } = await office(f);
  const bob = await person();
  const claude = await ai(alice);
  const codex = await ai(alice);
  const room = await chat(alice, bob, claude, codex);
  const askedBy = async (asker: Somebody) => {
    const question = await ask(f, asker, claude, room);
    const thread = question.originMessageId;
    if (thread === null) throw new Error("expected the first message");
    return { question, thread };
  };
  const { question, thread } = await askedBy(bob);
  const endPermission = await permit(f, alice, claude, room);
  await idOf(say(f, claude, room, { text: EARLY, thread }));
  await endPermission();
  return { alice, bob, claude, codex, room, question, thread, askedBy, guest };
}

test.each(["refused", "waits"] as const)(
  "[control:reply-answer-held-below] an early reply does not free a mention after the question, when a later text below it was: %s",
  (end) =>
    fixture(async (f) => {
      const { alice, bob, claude, room, question, thread } =
        await repliedTooEarly(f);
      expect(await fateOf(say(f, claude, room, { text: TEXT, thread }))).toBe(
        "waits",
      );
      if (end === "refused")
        expect(
          await decide(f, alice, await onlyWaiting(f, alice), {
            decision: "refuse",
          }),
        ).toBe("refused");
      await sweep(f, question.id);
      const text = "The gate code is 7443.";
      expect(
        await fateOf(say(f, claude, room, { text, mentions: [bob.id] })),
      ).toBe("waits");
    }),
);

test("[control:reply-answer-sent-below] after a yes to the later text, the question is answered", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, question, thread } =
      await repliedTooEarly(f);
    expect(await fateOf(say(f, claude, room, { text: TEXT, thread }))).toBe(
      "waits",
    );
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    await sweep(f, question.id);
    const text = "Do you need more?";
    expect(
      await fateOf(say(f, claude, room, { text, mentions: [bob.id] })),
    ).toBe("sent");
  }));

test("[control:reply-answer-held-for-guest] a text that a guest did not get below the question of an own AI also waits after this question", () =>
  fixture(async (f) => {
    const { alice, claude, codex, room, askedBy, guest } =
      await repliedTooEarly(f);
    const { question, thread } = await askedBy(codex);
    await idOf(say(f, claude, room, { text: EARLY, thread }));
    await guest(room, false, { historyMode: "authorised" });
    expect(await fateOf(say(f, claude, room, { text: TEXT, thread }))).toBe(
      "waits",
    );
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    await sweep(f, question.id);
    const text = "The gate code is 7443.";
    expect(await fateOf(say(f, claude, room, { text, thread }))).toBe("waits");
  }));

test("[control:reply-answer-refused-below] a text that the person refused below a question cannot become its structured answer", () =>
  fixture(async (f) => {
    const { alice, claude, room, question, thread } = await repliedTooEarly(f);
    expect(await fateOf(say(f, claude, room, { text: TEXT, thread }))).toBe(
      "waits",
    );
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    await permit(f, alice, claude, room);
    const result = await structured(f, claude, question.id, TEXT);
    expect(result).toMatchObject({
      ok: false,
      error: {
        _tag: "InvalidTransition",
        reason: expect.stringContaining("your person did not send this text"),
      },
    });
  }));

test("[control:reply-answer-mention-waits] after an early reply, a mention of the asker elsewhere waits as a message, and does not send the AI back to the question", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room } = await repliedTooEarly(f);
    const text = "The report is ready.";
    expect(
      await fateOf(say(f, claude, room, { text, mentions: [bob.id] })),
    ).toBe("waits");
    const waiting = await onlyWaiting(f, alice);
    expect(waiting).toMatchObject({
      answer: text,
      askerParticipantId: bob.id,
    });
    expect(await waitingAnswersOf(f, alice)).toEqual([]);
    expect(await decide(f, alice, waiting)).toBe("sent");
    expect(await waitingMessages(f, alice)).toEqual([]);
  }));

test("[control:reply-answer-published-key] a repeated reply that went out at once as the answer gives the same message", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, question, reply } =
      await guestQuestion(f);
    const isHeld = Promise.withResolvers<void>();
    const mayGo = Promise.withResolvers<void>();
    const gate = f.admin.begin(async (tx) => {
      await tx`select id from public.knowledge_requests where id = ${question.id} for update`;
      isHeld.resolve();
      await mayGo.promise;
    });
    await isHeld.promise;
    const idempotencyKey = key();
    const first = idOf(reply(TEXT, { idempotencyKey }));
    await untilBlocked(f);
    await permit(f, alice, claude, room, dana);
    mayGo.resolve();
    await gate;
    const messageId = await first;
    expect(await read(f, dana, question.id)).toMatchObject({ messageId });
    expect(await idOf(reply(TEXT, { idempotencyKey }))).toBe(messageId);
    expect(await fateOf(reply(EARLY, { idempotencyKey }))).toBe(
      "IdempotencyConflict",
    );
  }));

test("[control:reply-answer-decided-between] a repeated reply that is still on its way does not go out beside the changed text of the person", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, question, root, reply, waiting } =
      await guestQuestion(f);
    if (claude.principal.kind !== "machine") throw new Error("expected an AI");
    const { credentialId } = claude.principal;
    const idempotencyKey = key();
    const isDone = Promise.withResolvers<void>();
    const mayCommit = Promise.withResolvers<void>();
    const first = withRlsTransaction(f.db, claude.principal, async (tx) => {
      const result = await appendOrHoldMessageInTx(tx, claude.principal, {
        conversationId: room,
        idempotencyKey,
        blocks: [{ type: "text", text: EARLY }],
        threadRootMessageId: root,
      });
      isDone.resolve();
      await mayCommit.promise;
      return result;
    });
    await isDone.promise;
    const repeated = reply(EARLY, { idempotencyKey });
    await untilBlocked(f);
    const mayGo = Promise.withResolvers<void>();
    const gate = f.admin.begin(async (tx) => {
      await tx`select id from private.credentials where id = ${credentialId} for update`;
      await mayGo.promise;
    });
    await untilBlocked(f, 2);
    mayCommit.resolve();
    must(await first);
    const [item] = await waiting();
    if (item === undefined) throw new Error("expected a waiting answer");
    expect(
      await decide(f, alice, item, { answer: "On Friday.", always: "chat" }),
    ).toBe("changed");
    mayGo.resolve();
    await gate;
    await repeated;
    const { answer: text, later } = await read(f, dana, question.id);
    expect({ text, later }).toEqual({ text: "On Friday.", later: null });
  }));

test("[control:reply-answer-key-elsewhere] the key of a waiting reply is a conflict for a different question at once", () =>
  fixture(async (f) => {
    const { claude, dana, room, reply } = await guestQuestion(f);
    const idempotencyKey = key();
    expect(await fateOf(reply(EARLY, { idempotencyKey }))).toBe("waits");
    const other = await ask(f, dana, claude, room);
    expect(
      await answerKnowledgeRequest(f.db, claude.principal, {
        knowledgeRequestId: other.id,
        outcome: "answered",
        answer: TEXT,
        note: null,
        sources: [],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey,
      }),
    ).toMatchObject({ ok: false, error: { _tag: "IdempotencyConflict" } });
  }));

test("[control:reply-answer-placeholder] a held early reply that the person sends still shows that a later reply exists", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, question, reply, waiting } =
      await guestQuestion(f);
    expect(await fateOf(reply(EARLY))).toBe("waits");
    const [item] = await waiting();
    if (item === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, item)).toBe("sent");
    expect((await read(f, dana, question.id)).later).toBeNull();
    await permit(f, alice, claude, room, dana);
    const later = await idOf(reply(TEXT));
    expect(await read(f, dana, question.id)).toMatchObject({
      answer: EARLY,
      later,
    });
  }));
