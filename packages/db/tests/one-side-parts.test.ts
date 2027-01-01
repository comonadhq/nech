import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import type { ConversationId, KnowledgeRequestId } from "@nech/auth";
import {
  answerKnowledgeRequest,
  requestApprovalInTx,
  withApprovalTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { twoSides } from "./one-side-fixture";
import {
  ask,
  decide,
  fateOf,
  idOf,
  key,
  onlyWaiting,
  say,
  type Somebody,
} from "./pending-messages-fixture";
import {
  structured,
  sweep,
  waitingAnswersOf,
  waitingMessages,
} from "./reply-answers-fixture";
import { requestTo } from "./request-steps-fixture";

const PRICE = "The price is 400 pounds.";
const WHEN = "She agreed to it on Monday.";
const DOUBT = "The tax is not clear.";
const REFUSED = "your person did not send this text";

async function answerWith(
  f: Fixture,
  by: Somebody,
  knowledgeRequestId: KnowledgeRequestId,
  answer: string | null,
  note: string | null,
  uncertainties: readonly string[] = [],
) {
  const result = await answerKnowledgeRequest(f.db, by.principal, {
    knowledgeRequestId,
    outcome: answer === null ? "unknown" : "answered",
    answer,
    note,
    sources: [],
    uncertainties: [...uncertainties],
    asOfAt: null,
    idempotencyKey: key(),
  });
  if (!result.ok) return result.error._tag;
  return result.value._tag === "WaitsForPerson" ? "waits" : "sent";
}

const joinedRoom = async (f: Fixture, room: ConversationId, who: Somebody) => {
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${f.ws}, ${room}, ${who.id}, 'member')`;
};

test("[control:one-side-yes-while-open] a yes to a different text while the question is open does not end its hold", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room } = await twoSides(f);
    const question = await ask(f, bob, codex, room);
    const cause = await idOf(
      say(f, bob, room, { text: "Claude, is the build green?" }),
    );
    expect(
      await fateOf(say(f, claude, room, { text: "It is green.", cause })),
    ).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    await sweep(f, question.id);
    expect(
      await fateOf(say(f, codex, room, { text: PRICE, mentions: [bob.id] })),
    ).toBe("waits");
  }));

test.each(["refused", "waiting"] as const)(
  "[control:one-side-split-words] %s words do not go out when an AI splits them into an answer and a note",
  (state) =>
    fixture(async (f) => {
      const { alice, bob, claude, room, askedBy, refuse } = await twoSides(f);
      const { question } = await askedBy(bob);
      must(await structured(f, claude, question.id, `${PRICE}\n\n${WHEN}`));
      if (state === "refused") await refuse();
      const own = await ask(f, alice, claude, room);
      expect(await answerWith(f, claude, own.id, PRICE, WHEN)).toBe("waits");
    }),
);

test("[control:one-side-some-parts] an answer with only its note, or with only its doubt, is a text too", () =>
  fixture(async (f) => {
    const { bob, claude, room, askedBy, refuse } = await twoSides(f);
    const { question } = await askedBy(bob);
    expect(await answerWith(f, claude, question.id, PRICE, WHEN, [DOUBT])).toBe(
      "waits",
    );
    await refuse();
    for (const part of [WHEN, DOUBT, `${WHEN} ${DOUBT}`])
      expect(
        await fateOf(say(f, claude, room, { text: `${PRICE}\n\n${part}` })),
      ).toBe("Forbidden");
  }));

test.each(["alice", "claude"] as const)(
  "[control:one-side-own-asker] in a thread of %s, a short reply gets its own card while the same words wait as the answer to an own AI",
  (starter) =>
    fixture(async (f) => {
      const all = await twoSides(f);
      const { alice, claude, codex, room, guest } = all;
      const dana = await guest(room);
      const root = await idOf(say(f, alice, room, { text: "Our plan" }));
      const thread =
        starter === "alice"
          ? root
          : await idOf(say(f, claude, room, { text: "The plan is ready." }));
      const question = await ask(f, codex, claude, room);
      expect(await answerWith(f, claude, question.id, "Yes.", null)).toBe(
        "waits",
      );
      const cause = await idOf(
        say(f, dana, room, { text: "Can we meet at 5?", thread }),
      );
      expect(
        await fateOf(say(f, claude, room, { text: "Yes.", thread, cause })),
      ).toBe("waits");
      expect(await onlyWaiting(f, alice)).toMatchObject({ answer: "Yes." });
      expect(await waitingAnswersOf(f, alice)).toHaveLength(1);
    }),
);

test("[control:one-side-cause-of-a-reply] a text because of a question whose reply waits gets its own card, and the refusal names no second question", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const { thread } = await askedBy(bob);
    await askedBy(bob);
    expect(
      await fateOf(say(f, claude, room, { text: "I look into it.", thread })),
    ).toBe("waits");
    expect(
      await fateOf(say(f, claude, room, { text: PRICE, cause: thread })),
    ).toBe("waits");
    expect((await onlyWaiting(f, alice)).answer).toBe(PRICE);
  }));

test("[control:one-side-two-equal-answers] a repeat to the same asker is refused, also while the same words wait for a second asker", () =>
  fixture(async (f) => {
    const { alice, bob, claude, codex, room, person } = await twoSides(f);
    const carol = await person();
    await joinedRoom(f, room, carol);
    const pairs = [
      [bob, claude],
      [carol, codex],
    ] as const;
    for (const [asker, asked] of pairs) {
      const { id } = await ask(f, asker, asked, room);
      must(await structured(f, asked, id, "Yes."));
    }
    for (const [asker, asked] of pairs)
      expect(
        await fateOf(
          say(f, asked, room, { text: "Yes.", mentions: [asker.id] }),
        ),
      ).toBe("Forbidden");
    expect(await waitingMessages(f, alice)).toHaveLength(0);
  }));

test("[control:one-side-many-decisions] after 3,000 decisions in the week, with 600 replaced texts, an AI can still write", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy } = await twoSides(f);
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, "Yes."));
    const [card] = await waitingAnswersOf(f, alice);
    if (card === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, card, { answer: "No." })).toBe("changed");
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`
        insert into private.pending_answers
        select (jsonb_populate_record(pa, jsonb_build_object('id', gen_random_uuid(), 'knowledge_request_id', null,
            'idempotency_key', gen_random_uuid(), 'reply_to_participant_id', ${bob.id}::text, 'reply_reason', 'mentions',
            'expires_at', now() + interval '1 day', 'message_id', gen_random_uuid(),
            'decided_at', now() - make_interval(secs => 3000 - n),
            'status', case when n = 3000 then 'sent' else pa.status end,
            'answer_hash', case when n % 5 = 0 then pa.answer_hash else md5(n::text) || md5(n::text) end))).*
          from private.pending_answers pa cross join generate_series(1, 3000) n
         where pa.id = ${card.id}`;
    });
    expect(await fateOf(say(f, claude, room, { text: "Yes." }))).toBe("sent");
    expect(await fateOf(say(f, claude, room, { text: "Build green" }))).toBe(
      "sent",
    );
  }));

test("[control:one-side-consequences] an Approval shows no refused words as its consequences", () =>
  fixture(async (f) => {
    const { alice, bob, claude, room, askedBy, refuse } = await twoSides(f);
    const { question } = await askedBy(bob);
    must(await structured(f, claude, question.id, PRICE));
    await refuse();
    const { id: requestId } = await requestTo(f, claude, alice, room);
    const result = await withApprovalTransaction(f.db, claude.principal, (tx) =>
      requestApprovalInTx(tx, {
        action: "publish",
        parametersSha256: createHash("sha256").update("{}").digest("hex"),
        parameters: {},
        conversationId: room,
        requiredApproverParticipantId: bob.id,
        requestId,
        reason: "Please say yes.",
        consequences: PRICE,
        idempotencyKey: randomUUID(),
        expiresInSeconds: null,
      }),
    );
    expect(result.ok ? "sent" : result.error.reason).toContain(REFUSED);
  }));

test.each(["unknown", "answered"] as const)(
  "[control:one-side-own-answer-between] an answer to an own AI, %s, does not hide the message of the asking side before it",
  (kind) =>
    fixture(async (f) => {
      const { bob, claude, codex, room, askedBy, refuse } = await twoSides(f);
      const { question } = await askedBy(bob);
      must(await structured(f, claude, question.id, PRICE));
      await refuse();
      const own = await ask(f, claude, codex, room);
      const thread = own.originMessageId;
      if (thread === null) throw new Error("expected the first message");
      await idOf(say(f, bob, room, { text: "What can you pay?", thread }));
      expect(
        await answerWith(
          f,
          codex,
          own.id,
          kind === "unknown" ? null : "On Monday.",
          null,
        ),
      ).toBe("sent");
      expect(
        await fateOf(say(f, claude, room, { text: "Four hundred.", thread })),
      ).toBe("waits");
    }),
);
