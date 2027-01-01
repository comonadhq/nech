import { expect, test } from "bun:test";
import {
  answerKnowledgeRequest,
  appendOrHoldMessageInTx,
  cancelKnowledgeRequest,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";
import {
  addFile,
  ask,
  decide,
  fateOf,
  idOf,
  key,
  office,
  onlyWaiting,
  say,
  share,
} from "./pending-messages-fixture";
import {
  answered,
  askedRoom,
  guestQuestion,
  OPEN,
  permit,
  read,
  remove,
  secondConnection,
  structured,
  sweep,
  TEXT,
  untilBlocked,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";

const EARLY = "I look into it.";

test.each([
  "refused",
  "declined",
  "cancelled",
  "ended",
  "only a reply",
] as const)(
  "[control:reply-answer-hold-stays] an early free reply does not free a mention of the asker after the question was: %s",
  (end) =>
    fixture(async (f) => {
      const { alice, person, ai, chat } = await office(f);
      const bob = await person();
      const claude = await ai(alice);
      const room = await chat(alice, bob, claude);
      const question = await ask(f, bob, claude, room);
      const endPermission = await permit(f, alice, claude, room);
      const thread = question.originMessageId;
      if (thread === null) throw new Error("expected the first message");
      expect(await fateOf(say(f, claude, room, { text: EARLY, thread }))).toBe(
        "sent",
      );
      await endPermission();
      if (end === "refused" || end === "ended") {
        const waits = must(await structured(f, claude, question.id, TEXT));
        expect(waits._tag).toBe("WaitsForPerson");
      }
      if (end === "refused") {
        const [item] = await waitingAnswersOf(f, alice);
        if (item === undefined) throw new Error("expected a waiting answer");
        const no = await decide(f, alice, item, { decision: "refuse" });
        expect(no).toBe("refused");
      }
      if (end === "declined")
        must(await structured(f, claude, question.id, null));
      if (end === "cancelled")
        must(await cancelKnowledgeRequest(f.db, bob.principal, question.id));
      if (end === "ended" || end === "only a reply")
        await sweep(f, question.id);
      const text = "The gate code is 7443.";
      expect(
        await fateOf(say(f, claude, room, { text, mentions: [bob.id] })),
      ).toBe("waits");
    }),
);

test("[control:reply-answer-notice] the notice of a share link below a question is no answer", () =>
  fixture(async (f) => {
    const { claude, codex, room, question, root } = await askedRoom(f);
    await f.admin`update public.conversation_members set role = 'owner' where conversation_id = ${room} and participant_id = ${claude.id}`;
    const { invitationId } = must(await share(f, claude, room, null));
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      const moved =
        await tx`update public.messages set thread_root_message_id = ${root} where idempotency_key = ${`share-notice:${invitationId}`} returning id`;
      expect(moved).toHaveLength(1);
    });
    expect(await read(f, codex, question.id)).toEqual(OPEN);
    const messageId = await idOf(
      say(f, claude, room, { text: TEXT, thread: root }),
    );
    expect(await read(f, codex, question.id)).toEqual(answered(messageId));
  }));

test("[control:reply-answer-permission] a newer reply that goes out at once also takes the place of the waiting one", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, question, root, reply, waiting } =
      await guestQuestion(f);
    const old = key();
    const repeat = () => fateOf(reply(EARLY, { idempotencyKey: old }));
    expect(await repeat()).toBe("waits");
    const [card] = await waiting();
    if (card === undefined) throw new Error("expected a waiting answer");
    await permit(f, alice, claude, room, dana);
    const messageId = await idOf(reply(TEXT));
    expect(await waiting()).toEqual([]);
    expect(await decide(f, alice, card)).toBe("Conflict");
    expect(await repeat()).toBe("waits");
    const [thread] =
      await f.admin`select count(*)::int as count from public.messages where thread_root_message_id = ${root}`;
    expect(thread).toEqual({ count: 1 });
    expect(await read(f, dana, question.id)).toEqual(answered(messageId));
  }));

test("[control:reply-answer-no-text] a message with no text does not end the waiting reply", () =>
  fixture(async (f) => {
    const { alice, claude, room, root, reply, waiting } =
      await guestQuestion(f);
    expect(await fateOf(reply(TEXT))).toBe("waits");
    const empty = await idOf(say(f, alice, room, { text: "Gone" }));
    await remove(f, alice, room, empty);
    await f.admin.begin(async (tx) => {
      await tx`select set_config('nech.workspace_id', ${f.ws}, true)`;
      await tx`set local role nech_knowledge_writer`;
      await tx`select private.end_waiting_reply(${claude.id}, ${root}, ${empty})`;
    });
    expect((await waiting()).map(({ answer }) => answer)).toEqual([TEXT]);
  }));

test("[control:reply-answer-changed] a repeated call after the person changed the text gives the message that went out", () =>
  fixture(async (f) => {
    const { alice, reply, waiting } = await guestQuestion(f);
    const idempotencyKey = key();
    expect(await fateOf(reply(EARLY, { idempotencyKey }))).toBe("waits");
    const [card] = await waiting();
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card, { answer: TEXT })).toBe("changed");
    expect(must(await reply(EARLY, { idempotencyKey }))).toMatchObject({
      replayed: true,
      wasChangedByPerson: true,
    });
  }));

test("[control:reply-answer-words] a text that cannot take the place of a waiting reply names the tool that can, and a text at a different place waits beside it", () =>
  fixture(async (f) => {
    const { alice, claude, dana, room, question, reply } =
      await guestQuestion(f);
    const reasons = async () => {
      const file = await addFile(f, alice, room);
      const results = [
        await reply(TEXT, { files: [file.version] }),
        await reply("a".repeat(12_001)),
        await say(f, claude, room, { text: TEXT, mentions: [dana.id] }),
      ];
      const words = results.map((result) =>
        result.ok
          ? fateOf(Promise.resolve(result))
          : /answer_knowledge_request|Do not send (?:it|them) again/.exec(
              "reason" in result.error ? result.error.reason : "",
            )?.[0],
      );
      return await Promise.all(words);
    };
    expect(await fateOf(reply(EARLY))).toBe("waits");
    const tool = "answer_knowledge_request";
    expect(await reasons()).toEqual([tool, tool, "waits"]);
    must(await structured(f, claude, question.id, TEXT));
    const wait = "Do not send it again";
    expect(await reasons()).toEqual([wait, wait, "waits"]);
  }));

test.each(["redacted", "cancelled"] as const)(
  "[control:reply-answer-ended-key] after the question was %s, a repeated call lets the text wait again",
  (end) =>
    fixture(async (f) => {
      const { alice, dana, question, root, reply, waiting } =
        await guestQuestion(f);
      const idempotencyKey = key();
      const send = () => fateOf(reply(TEXT, { idempotencyKey }));
      expect(await send()).toBe("waits");
      if (end === "cancelled")
        must(await cancelKnowledgeRequest(f.db, dana.principal, question.id));
      else
        await f.tenant(
          async (tx) =>
            await tx`select outcome from private.redact_correlated_message_in_tx(${root}, 'personal_data')`,
          alice.principal,
        );
      expect(await waiting()).toEqual([]);
      expect(await send()).toBe("waits");
      const texts = [
        ...(await waiting()),
        ...(await waitingMessages(f, alice)),
      ].map(({ answer }) => answer);
      expect(texts).toEqual([TEXT]);
    }),
);

test("[control:reply-answer-thanks] a text after the answer waits as a message and does not become the answer", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const question = await ask(f, alice, claude, room);
    const thread = question.originMessageId;
    if (thread === null) throw new Error("expected the first message");
    const messageId = await idOf(say(f, claude, room, { text: TEXT, thread }));
    await idOf(say(f, alice, room, { text: "Thank you.", thread }));
    await guest(room, false, { historyMode: "authorised" });
    const polite = say(f, claude, room, { text: "You are welcome.", thread });
    expect(await fateOf(polite)).toBe("waits");
    expect(await waitingAnswersOf(f, alice)).toEqual([]);
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    const seen = await read(f, alice, question.id);
    expect([seen.answer, seen.messageId]).toEqual([TEXT, messageId]);
  }));

test("[control:reply-answer-window] when the question ends during the call, the text waits as a message", () =>
  fixture(async (f) => {
    const { alice, question, reply } = await guestQuestion(f);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.knowledge_requests set expires_at = clock_timestamp() + interval '700 milliseconds' where id = ${question.id}`;
    });
    const isHeld = Promise.withResolvers<void>();
    const mayGo = Promise.withResolvers<void>();
    const holder = f.admin.begin(async (tx) => {
      await tx`lock table private.answer_permissions in access exclusive mode`;
      isHeld.resolve();
      await mayGo.promise;
    });
    await isHeld.promise;
    const sent = fateOf(reply(TEXT));
    await untilBlocked(f);
    await f.admin`select pg_sleep(0.8)`;
    mayGo.resolve();
    await holder;
    expect(await sent).toBe("waits");
    expect(
      (await waitingMessages(f, alice)).map(({ answer }) => answer),
    ).toEqual([TEXT]);
  }));

test.each(["a different question", "the same question"] as const)(
  "[control:reply-answer-other-tool] the key and the text of a replaced reply give no wait to a structured answer of %s",
  (which) =>
    fixture(async (f) => {
      const { alice, claude, dana, room, question, reply, waiting } =
        await guestQuestion(f);
      const old = key();
      expect(await fateOf(reply(EARLY, { idempotencyKey: old }))).toBe("waits");
      expect(await fateOf(reply(TEXT))).toBe("waits");
      const other = await ask(f, dana, claude, room);
      const source = await idOf(say(f, alice, room, { text: "Calendar" }));
      const asked = which === "the same question" ? question : other;
      const result = await answerKnowledgeRequest(f.db, claude.principal, {
        knowledgeRequestId: asked.id,
        outcome: "answered",
        answer: EARLY,
        note: null,
        sources: [{ kind: "message", messageId: source }],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: old,
      });
      expect(result).toMatchObject({
        ok: false,
        error: { _tag: "IdempotencyConflict" },
      });
      expect((await waiting()).map(({ answer }) => answer)).toEqual([TEXT]);
    }),
);

test.each(["nothing else", "a permission"] as const)(
  "[control:reply-answer-overtaken] a repeated old call that is still on its way does not put the old text back when %s comes in between",
  (between) =>
    fixture(async (f) => {
      const { alice, claude, dana, room, question, root, reply, waiting } =
        await guestQuestion(f);
      const other = await secondConnection(f, claude);
      if (claude.principal.kind !== "machine")
        throw new Error("expected an AI");
      const { credentialId } = claude.principal;
      const old = key();
      const isDone = Promise.withResolvers<void>();
      const mayCommit = Promise.withResolvers<void>();
      const first = withRlsTransaction(f.db, claude.principal, async (tx) => {
        const result = await appendOrHoldMessageInTx(tx, claude.principal, {
          conversationId: room,
          idempotencyKey: old,
          blocks: [{ type: "text", text: EARLY }],
          threadRootMessageId: root,
        });
        isDone.resolve();
        await mayCommit.promise;
        return result;
      });
      await isDone.promise;
      const repeated = fateOf(reply(EARLY, { idempotencyKey: old }));
      await untilBlocked(f);
      const mayGo = Promise.withResolvers<void>();
      const gate = f.admin.begin(async (tx) => {
        await tx`select id from private.credentials where id = ${credentialId} for update`;
        await mayGo.promise;
      });
      await untilBlocked(f, 2);
      mayCommit.resolve();
      must(await first);
      await untilBlocked(f);
      const newer = say(f, other, room, { text: TEXT, thread: root });
      expect(await fateOf(newer)).toBe("waits");
      if (between === "a permission")
        await permit(f, alice, claude, room, dana);
      mayGo.resolve();
      await gate;
      expect(await repeated).toBe("waits");
      expect((await waiting()).map(({ answer }) => answer)).toEqual([TEXT]);
      expect((await read(f, dana, question.id)).answer).toBeNull();
    }),
);
