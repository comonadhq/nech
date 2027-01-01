import { expect, test } from "bun:test";
import {
  hashBearerToken,
  type ConversationId,
  type KnowledgeRequestId,
} from "@nech/auth";
import {
  answerKnowledgeRequest,
  answerKnowledgeRequestInTx,
  approveContactInTx,
  blockContactInTx,
  createPgCredentialLookupStore,
  getKnowledgeRequest,
  leaveAsContact,
  listPendingMessagesInTx,
  requestApprovalInTx,
  revokeAgentParticipantInTx,
  revokeContactInTx,
  rotateContactCredentialInTx,
  setContactWebhookInTx,
  type ContactLeave,
  withRlsTransaction,
} from "@nech/db";
import { randomUUID } from "node:crypto";
import {
  first,
  fixture,
  hook,
  must,
  type Fixture,
} from "./b17-schema-counts.test";
import { PARAMETERS_HASH } from "./file-uses-fixture";
import {
  addFile,
  answer,
  ask,
  decide,
  fateOf,
  forget,
  idOf,
  key,
  office,
  onlyWaiting,
  say,
  SECRET,
  textsIn,
  type Somebody,
} from "./pending-messages-fixture";
import {
  permit,
  read,
  runWorker,
  structured,
  sweep,
  untilBlocked,
  waitingAnswersOf,
} from "./reply-answers-fixture";
import { fateOfStep, requestTo, stepOf } from "./request-steps-fixture";

async function joined(
  f: Fixture,
  conversationId: ConversationId,
  options: Parameters<Fixture["joinContact"]>[0] = {},
) {
  const contact = await f.joinContact({ conversationId, ...options });
  const tokenHash = hashBearerToken(contact.token);
  return {
    id: contact.participantId,
    principal: contact.principal,
    contactId: contact.id,
    invitationId: contact.invitationId,
    tokenHash,
    leave: async () => must(await leaveAsContact(f.db, tokenHash)),
  };
}
type Guest = Awaited<ReturnType<typeof joined>>;

type End = "leave" | "stop";

const endAccess = async (f: Fixture, guest: Guest, end: End) => {
  if (end === "leave") return await guest.leave();
  return must(
    await f.run((tx) => revokeContactInTx(tx, guest.contactId, "finished")),
  );
};

const rowsOf = async (f: Fixture, { contactId, id }: Guest) =>
  first(
    await f.admin`select to_jsonb(ct) as contact,
      (select jsonb_agg(to_jsonb(c) order by c.id) from private.credentials c where c.contact_id = ct.id) as keys,
      (select jsonb_agg(to_jsonb(cm) order by cm.conversation_id) from public.conversation_members cm where cm.participant_id = ${id}) as members
      from public.contacts ct where ct.id = ${contactId}`,
  );

const nowOf = async (f: Fixture) =>
  first(await f.admin<{ now: Date }[]>`select clock_timestamp() as now`).now;

const lastSequenceOf = async (f: Fixture, room: ConversationId) =>
  first(
    await f.admin<{ last: string }[]>`
      select last_sequence::text as last from public.conversations where id = ${room}`,
  ).last;

const auditOf = (f: Fixture, since: Date) =>
  f.admin<{ event: string; actor: string | null; metadata: unknown }[]>`
    select event_type as event, actor_participant_id as actor, metadata from public.audit_events
     where workspace_id = ${f.ws} and occurred_at >= ${since} order by event_type, metadata::text`;

const questionsOf = async (f: Fixture, ids: readonly KnowledgeRequestId[]) => {
  const rows = await f.admin<{ id: string; status: string }[]>`
    select id, status from public.knowledge_requests where id = any(${ids}::uuid[])`;
  return ids.map((id) => rows.find((row) => row.id === id)?.status);
};

test("[control:guest-leaves] a guest who leaves has no access any more and no place in the limit", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const second = await chat(alice, claude);
    const dana = await joined(f, room);
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${f.ws}, ${second}, ${dana.id}, 'guest', 'authorised', 0)`;
    must(
      await f.run((tx) => setContactWebhookInTx(tx, hook()), dana.principal),
    );
    const now = await nowOf(f);

    expect(await dana.leave()).toBe("left");

    const [row] = await f.admin`
      select ct.status, ct.revoked_at is not null as "hasTime", ct.revoked_by_participant_id = ct.participant_id as "isOwn",
          ct.revoke_reason as reason,
          array(select c.revoke_reason from private.credentials c where c.contact_id = ct.id and c.revoked_at is not null) as keys,
          array(select cm.removal_reason from public.conversation_members cm where cm.participant_id = ct.participant_id and cm.revoked_at is not null) as members,
          array(select c.status from public.connections c where c.contact_id = ct.id) as webhooks,
          (select i.redeemed_at is not null and i.revoked_at is null from public.invitations i where i.id = ct.invitation_id) as "isLinkUsed",
          (select count(*)::int from public.contacts one where one.workspace_id = ct.workspace_id and one.status <> 'revoked') as places
        from public.contacts ct where ct.id = ${dana.contactId}`;
    expect(row).toEqual({
      status: "revoked",
      hasTime: true,
      isOwn: true,
      reason: null,
      keys: ["contact left"],
      members: ["voluntary_leave", "voluntary_leave"],
      webhooks: ["revoked"],
      isLinkUsed: true,
      places: 0,
    });
    expect(
      (await auditOf(f, now)).map(({ event, actor }) => [event, actor]),
    ).toEqual([
      ["connection.revoked", dana.id],
      ["contact.left", dana.id],
    ]);
    expect(
      await createPgCredentialLookupStore(f.db).lookupCredentialByHash(
        dana.tokenHash,
      ),
    ).toEqual({ ok: true, value: undefined });

    const before = await rowsOf(f, dana);
    expect(await dana.leave()).toBe("ended");
    expect(await rowsOf(f, dana)).toEqual(before);
  }));

test("[control:guest-stop-stays] a stop by a manager still names the manager and the reason", () =>
  fixture(async (f) => {
    const { alice, chat } = await office(f);
    const dana = await joined(f, await chat(alice));
    const now = await nowOf(f);
    expect(await endAccess(f, dana, "stop")).toBe("revoked");
    const { contact, keys, members } = await rowsOf(f, dana);
    expect(contact).toMatchObject({
      status: "revoked",
      revoked_by_participant_id: alice.id,
      revoke_reason: "finished",
    });
    expect(keys).toMatchObject([
      {
        revoke_reason: "contact revoked",
        revoked_by_participant_id: alice.id,
      },
    ]);
    expect(members).toMatchObject([{ removal_reason: "admin_removed" }]);
    expect([...(await auditOf(f, now))]).toEqual([
      {
        event: "contact.revoked",
        actor: alice.id,
        metadata: { reason: "finished" },
      },
    ]);
  }));

test("[control:guest-leaves-waiting] a guest who waits for the yes can leave, and nobody can let them in after that", () =>
  fixture(async (f) => {
    const { alice, chat } = await office(f);
    const dana = await joined(f, await chat(alice), { requireApproval: true });
    expect(await dana.leave()).toBe("left");
    const late = await f.run((tx) => approveContactInTx(tx, dana.contactId));
    expect(late).toMatchObject({ ok: false, error: { reason: "not_pending" } });
    const { contact, members } = await rowsOf(f, dana);
    expect(contact).toMatchObject({
      status: "revoked",
      approved_at: null,
      revoked_by_participant_id: dana.id,
    });
    expect(members).toBeNull();
  }));

test("[control:guest-leaves-keys] only a live key ends the access, and a block stays", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const { hash } = first(
      await f.admin<{ hash: string }[]>`
        select token_hash as hash from private.credentials where participant_id = ${claude.id}`,
    );
    const nobody = hashBearerToken(`nech_ext_${randomUUID()}`);
    for (const key of [nobody, hash])
      expect(must(await leaveAsContact(f.db, key))).toBe("unknown");

    const same = async (guest: Guest, outcome: ContactLeave) => {
      const before = await rowsOf(f, guest);
      expect(await guest.leave()).toBe(outcome);
      expect(await rowsOf(f, guest)).toEqual(before);
    };
    const blocked = await joined(f, room);
    must(await f.run((tx) => blockContactInTx(tx, blocked.contactId, "pause")));
    await same(blocked, "blocked");

    const late = await joined(f, room, { credentialTtlSeconds: 3600 });
    await f.admin`update private.credentials set expires_at = now() where contact_id = ${late.contactId}`;
    await same(late, "ended");

    const replaced = await joined(f, room);
    const next = hashBearerToken(`nech_ext_${randomUUID()}`);
    must(
      await f.run((tx) =>
        rotateContactCredentialInTx(tx, replaced.contactId, next, "ab12"),
      ),
    );
    await same(replaced, "ended");
    expect(must(await leaveAsContact(f.db, next))).toBe("left");

    const stopped = await joined(f, room);
    await endAccess(f, stopped, "stop");
    await same(stopped, "ended");
  }));

for (const end of ["leave", "stop"] as const)
  test(`[control:guest-ends-questions] after ${end}, each open question of the guest is cancelled, and the answer that waits ends`, () =>
    fixture(async (f) => {
      const { alice, ai, person, chat } = await office(f);
      const [claude, codex] = [await ai(alice), await ai(alice)];
      const bob = await person();
      const room = await chat(alice, bob, claude, codex);
      const dana = await joined(f, room);
      const erik = await joined(f, room);
      const from = await ask(f, dana, claude, room);
      const to = await ask(f, codex, dana, room);
      const done = await ask(f, codex, dana, room);
      await answer(f, dana, done.id, "On Monday.");
      const late = await ask(f, dana, codex, room);
      const other = await ask(f, erik, claude, room);
      for (const { id } of [from, other])
        await answer(f, claude, id, "In May.");
      await f.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update public.knowledge_requests set expires_at = now() where id = ${late.id}`;
      });
      const now = await nowOf(f);
      const last = await lastSequenceOf(f, room);

      await endAccess(f, dana, end);

      const ids = [from.id, to.id, done.id, late.id, other.id];
      expect(await questionsOf(f, ids)).toEqual([
        "cancelled",
        "cancelled",
        "responded",
        "expired",
        "open",
      ]);
      const answers = await f.admin`
        select knowledge_request_id as question, status, answer from private.pending_answers
         where workspace_id = ${f.ws} order by created_at`;
      expect([...answers]).toEqual([
        { question: from.id, status: "ended", answer: null },
        { question: other.id, status: "waiting", answer: "In May." },
      ]);
      const actor = end === "leave" ? dana.id : alice.id;
      const cancelled = (await auditOf(f, now)).filter(
        ({ event }) => event === "knowledge.cancelled",
      );
      expect(cancelled.map((one) => one.actor)).toEqual([actor, actor]);
      expect(
        cancelled.filter(({ metadata }) =>
          JSON.stringify(metadata).includes('"cause":"access_ended"'),
        ),
      ).toHaveLength(2);
      expect(await lastSequenceOf(f, room)).toBe(last);
      await f.admin`update public.knowledge_requests set status = 'cancelled', terminal_at = now() where id = ${other.id}`;
    }));

for (const end of ["leave", "stop"] as const) {
  test(`[control:guest-keeps-replies] after ${end}, a question with a reply in its thread keeps its answer`, () =>
    fixture(async (f) => {
      const { alice, ai, chat } = await office(f);
      const [claude, codex] = [await ai(alice), await ai(alice)];
      const room = await chat(alice, claude, codex);
      const dana = await joined(f, room);
      await permit(f, alice, claude, room, dana);
      const from = await ask(f, dana, claude, room);
      const to = await ask(f, codex, dana, room);
      for (const [by, { originMessageId }] of [
        [claude, from],
        [dana, to],
      ] as const) {
        if (originMessageId === null) throw new Error("expected a message");
        await idOf(say(f, by, room, { thread: originMessageId }));
      }
      const reads = async () => [
        await read(f, codex, to.id),
        await read(f, codex, from.id),
      ];
      const before = await reads();
      expect(before.map(({ status, answer: text }) => [status, text])).toEqual([
        ["responded", SECRET],
        ["responded", SECRET],
      ]);
      await endAccess(f, dana, end);
      expect(await reads()).toEqual(before);
      expect(await questionsOf(f, [from.id, to.id])).toEqual([
        "expired",
        "expired",
      ]);
    }));

  test(`[control:guest-words-wait] after ${end}, words that waited for a yes do not go out to a second guest without one`, () =>
    fixture(async (f) => {
      const { alice, ai, chat } = await office(f);
      const [claude, codex] = [await ai(alice), await ai(alice)];
      const room = await chat(alice, claude, codex);
      const dana = await joined(f, room);
      await joined(f, room);
      const { originMessageId } = await ask(f, dana, claude, room);
      if (originMessageId === null) throw new Error("expected a message");
      const same = { thread: originMessageId, idempotencyKey: key() };
      const reply = () => fateOf(say(f, claude, room, same));
      expect(await reply()).toBe("waits");
      await endAccess(f, dana, end);
      expect(await textsIn(f, room)).toBe(0);

      expect(await reply()).toBe("waits");
      expect(await textsIn(f, room)).toBe(0);
      expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
      expect(await textsIn(f, room)).toBe(1);
      expect(await fateOf(say(f, codex, room))).toBe("sent");
    }));
}

for (const end of ["leave", "stop"] as const)
  test(`[control:guest-second-answer] after ${end}, an answer that waits beside a reply ends, and its words still need a yes`, () =>
    fixture(async (f) => {
      const { alice, ai, person, chat } = await office(f);
      const claude = await ai(alice);
      const room = await chat(alice, await person(), claude);
      const dana = await joined(f, room);
      const endPermission = await permit(f, alice, claude, room, dana);
      const { id, originMessageId } = await ask(f, dana, claude, room);
      if (originMessageId === null) throw new Error("expected a message");
      await idOf(
        say(f, claude, room, {
          text: "I look into it.",
          thread: originMessageId,
        }),
      );
      await endPermission();
      await answer(f, claude, id, SECRET);
      expect(await waitingAnswersOf(f, alice)).toHaveLength(1);

      await endAccess(f, dana, end);

      expect(await waitingAnswersOf(f, alice)).toEqual([]);
      expect((await read(f, claude, id)).answer).toBe("I look into it.");
      const again = await structured(f, claude, id, SECRET);
      expect(again.ok && again.value._tag).toBe("Expired");
      expect(await fateOf(say(f, claude, room))).toBe("waits");
      expect(await textsIn(f, room)).toBe(0);
    }));

test("[control:guest-words-wait-removed] after somebody removed the asker from the chat, the same words as an answer still need a yes", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat, leave } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, await person(), claude);
    const dana = await joined(f, room);
    const { id } = await ask(f, dana, claude, room);
    await answer(f, claude, id, SECRET);
    await leave(dana);
    const again = await structured(f, claude, id, SECRET);
    expect(again).toMatchObject({
      ok: false,
      error: {
        reason:
          "your first answer already waits for your person, so continue with other work",
      },
    });
    expect(await textsIn(f, room)).toBe(0);
    await f.admin`update public.knowledge_requests set status = 'cancelled', terminal_at = now() where id = ${id}`;
  }));

test("[control:guest-words-wait-sweep] words wait also between the end of a question and the next look of the worker", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat, leave } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, await person(), claude);
    const dana = await joined(f, room);
    const { id } = await ask(f, dana, claude, room);
    await answer(f, claude, id, SECRET);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.knowledge_requests set expires_at = now() where id = ${id}`;
    });
    await leave(dana);
    expect(await questionsOf(f, [id])).toEqual(["open"]);
    expect(await fateOf(say(f, claude, room))).toBe("waits");
    expect(await textsIn(f, room)).toBe(0);
    await runWorker(f, id);
  }));

test("[control:guest-words-wait-yes] each yes to the same words ends the wait", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const waitsIn = async () => {
      const room = await chat(alice, await person(), claude, codex);
      const [dana, erik] = [await joined(f, room), await joined(f, room)];
      const { id } = await ask(f, dana, claude, room);
      await answer(f, claude, id, SECRET);
      return { room, dana, erik };
    };

    const changed = await waitsIn();
    await changed.dana.leave();
    const other = { text: "In May.", mentions: [changed.erik.id] };
    expect(await fateOf(say(f, claude, changed.room, other))).toBe("waits");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await fateOf(say(f, codex, changed.room))).toBe("waits");
    await forget(f, "message");
    expect(
      await fateOf(
        say(f, claude, changed.room, {
          text: "In spring.",
          mentions: [changed.erik.id],
        }),
      ),
    ).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), { answer: SECRET }),
    ).toBe("changed");
    await changed.erik.leave();
    expect(await fateOf(say(f, claude, changed.room))).toBe("sent");

    const before = await waitsIn();
    const { id } = await ask(f, before.erik, claude, before.room);
    await answer(f, claude, id, SECRET);
    const card = (await waitingAnswersOf(f, alice)).find(
      ({ askerParticipantId }) => askerParticipantId === before.erik.id,
    );
    if (card === undefined) throw new Error("expected the card for Erik");
    expect(await decide(f, alice, card)).toBe("sent");
    await before.dana.leave();
    await before.erik.leave();
    expect(await fateOf(say(f, claude, before.room))).toBe("sent");
  }));

test("[control:guest-words-wait-card] a step with words that lost their asker says how the person can decide", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const bob = await person();
    const room = await chat(alice, bob, claude, codex);
    const dana = await joined(f, room);
    const { id } = await ask(f, dana, claude, room);
    await answer(f, claude, id, "Done.");
    const request = await requestTo(f, bob, codex, room);
    must(await stepOf(f, codex, request.id, "accept", null));
    const step = () =>
      fateOfStep(stepOf(f, codex, request.id, "respond", "Done."));
    expect(await step()).toContain("The same words wait");
    await dana.leave();
    expect(await step()).toBe(
      "These words waited for the yes of your person, and then their asker left. So nothing happened here. Send only the title, or only the note, as its own message, so that your person can decide. Then try this again.",
    );
    expect(await fateOf(say(f, claude, room, { text: "Done." }))).toBe("waits");
    expect(await step()).toContain("The same words wait");
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(await step()).toBe("sent");
  }));

test("[control:guest-words-wait-declined] words wait also when the AI closed the question with no answer", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, await person(), claude);
    for (const outcome of ["declined", "unknown"] as const) {
      const dana = await joined(f, room);
      const { id } = await ask(f, dana, claude, room);
      await answer(f, claude, id, outcome);
      must(
        await answerKnowledgeRequest(f.db, claude.principal, {
          knowledgeRequestId: id,
          outcome,
          answer: null,
          note: null,
          sources: [],
          uncertainties: [],
          asOfAt: null,
          idempotencyKey: key(),
        }),
      );
      expect(await questionsOf(f, [id])).toEqual(["responded"]);
      await dana.leave();
      expect(await fateOf(say(f, claude, room, { text: outcome }))).toBe(
        "waits",
      );
      await forget(f, "message");
    }
  }));

test("[control:guest-reply-stays] after the leave, the asked AI gets no step that fails, and a later message is not the answer", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await joined(f, room);
    await permit(f, alice, claude, room, dana);
    const { id, originMessageId } = await ask(f, dana, claude, room);
    if (originMessageId === null) throw new Error("expected a message");
    const write = (by: Somebody, text: string) =>
      idOf(say(f, by, room, { text, thread: originMessageId }));
    await write(claude, "I look into it.");
    const response = async () =>
      must(await getKnowledgeRequest(f.db, claude.principal, id)).response;
    expect(await response()).toMatchObject({
      answer: "I look into it.",
      takesAnAnswer: true,
    });
    await dana.leave();
    expect(await response()).toMatchObject({
      answer: "I look into it.",
      takesAnAnswer: false,
    });
    await write(claude, "9 March.");
    expect(await response()).toMatchObject({ answer: "I look into it." });
  }));

test("[control:guest-words-free] words go out at once when only the side of the person reads the chat, and when the AI took them back", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const alone = await chat(alice, claude, codex);
    const dana = await joined(f, alone);
    await answer(f, claude, (await ask(f, dana, claude, alone)).id, SECRET);
    await dana.leave();
    expect(await fateOf(say(f, claude, alone))).toBe("sent");

    const room = await chat(alice, await person(), claude);
    const erik = await joined(f, room);
    const { originMessageId } = await ask(f, erik, claude, room);
    if (originMessageId === null) throw new Error("expected a message");
    const reply = (text: string) =>
      fateOf(say(f, claude, room, { text, thread: originMessageId }));
    expect(await reply(SECRET)).toBe("waits");
    expect(await reply("In June.")).toBe("waits");
    await erik.leave();
    expect(await fateOf(say(f, claude, room))).toBe("sent");
    expect(await fateOf(say(f, claude, room, { text: "In June." }))).toBe(
      "waits",
    );
    await forget(f);

    const answered = await chat(alice, await person(), claude);
    const zoe = await joined(f, answered);
    const { id } = await ask(f, zoe, claude, answered);
    await answer(f, claude, id, SECRET);
    await permit(f, alice, claude, answered, zoe);
    must(await structured(f, claude, id, "In July."));
    await zoe.leave();
    expect(await questionsOf(f, [id])).toEqual(["responded"]);
    expect(await fateOf(say(f, claude, answered))).toBe("sent");
  }));

const HELD_ENDS = {
  "the AI is removed": async (f: Fixture, claude: Somebody) => {
    must(
      await withRlsTransaction(f.db, f.human, (tx) =>
        revokeAgentParticipantInTx(tx, {
          workspaceId: f.human.workspaceId,
          participantId: claude.id,
          actorParticipantId: f.owner,
        }),
      ),
    );
  },
  "the AI gets a new owner": async (
    f: Fixture,
    claude: Somebody,
    bob: Somebody,
  ) => {
    await f.admin`update public.participants set owner_participant_id = ${bob.id} where id = ${claude.id}`;
  },
  "its time is over": async (f: Fixture) => {
    await f.admin`update private.pending_answers set expires_at = clock_timestamp() where workspace_id = ${f.ws} and status = 'waiting'`;
  },
  "the worker ended it": async (f: Fixture) => {
    await forget(f, "message");
  },
} as const;

for (const [end, endWait] of Object.entries(HELD_ENDS))
  test(`[control:guest-words-wait-message] after ${end}, a message that nobody decided still needs a yes when its guest is gone`, () =>
    fixture(async (f) => {
      const { alice, ai, connect, person, chat } = await office(f);
      const bob = await person();
      const [claude, codex] = [await ai(alice), await ai(alice)];
      const room = await chat(alice, bob, claude, codex);
      const alone = await chat(alice, claude, codex);
      for (const place of [room, alone]) {
        const dana = await joined(f, place);
        const thread = await idOf(
          say(f, dana, place, { text: "When is she away?" }),
        );
        expect(await fateOf(say(f, claude, place, { thread }))).toBe("waits");
        expect(await dana.leave()).toBe("left");
      }
      await endWait(f, claude, bob);

      const hasNewOwner = end === "the AI gets a new owner";
      const by = hasNewOwner ? await connect(claude.id) : codex;
      expect(await fateOf(say(f, by, room))).toBe("waits");
      expect(await fateOf(say(f, by, room, { text: "In June." }))).toBe("sent");
      expect(await textsIn(f, room)).toBe(0);
      if (!hasNewOwner) {
        expect(await fateOf(say(f, codex, alone))).toBe("sent");
        expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe(
          "sent",
        );
        expect(await textsIn(f, room)).toBe(1);
        expect(await fateOf(say(f, codex, room))).toBe("sent");
      }
    }));

test("[control:guest-words-wait-file] a message with only a file waits in the same way", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const room = await chat(alice, await person(), claude, codex);
    const { version } = await addFile(f, claude, room);
    const other = await addFile(f, codex, room);
    const dana = await joined(f, room);
    const thread = await idOf(say(f, dana, room, { text: "Is there a plan?" }));
    const send = (by: Somebody, files = [version], place = {}) =>
      fateOf(say(f, by, room, { text: null, files, ...place }));
    expect(await send(claude, [version], { thread })).toBe("waits");
    expect(await dana.leave()).toBe("left");
    await HELD_ENDS["the AI is removed"](f, claude);
    expect(await send(codex, [other.version])).toBe("sent");
    expect(await send(codex)).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        answer: "Here is the plan.",
      }),
    ).toBe("changed");
    expect(await send(codex)).toBe("sent");
  }));

test("[control:guest-words-wait-redacted] words that wait never stop a redaction", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const [claude, codex] = [await ai(alice), await ai(alice)];
    const bob = await person();
    const room = await chat(alice, bob, claude, codex);
    const { messageId: request } = await requestTo(f, claude, bob, room);
    const approval = must(
      await withRlsTransaction(f.db, claude.principal, (tx) =>
        requestApprovalInTx(tx, {
          action: "publish",
          parametersSha256: PARAMETERS_HASH,
          parameters: {},
          conversationId: room,
          requiredApproverParticipantId: alice.id,
          reason: "Review this change",
          consequences: "Everybody sees it",
          idempotencyKey: key(),
          expiresInSeconds: null,
        }),
      ),
    );
    const dana = await joined(f, room);
    const thread = await idOf(say(f, dana, room, { text: "What was it?" }));
    const held = { text: "[redacted]", thread };
    expect(await fateOf(say(f, codex, room, held))).toBe("waits");
    expect(await dana.leave()).toBe("left");
    await forget(f, "message");
    for (const messageId of [request, approval.messageId]) {
      const [done] = await f.tenant(
        async (tx) =>
          await tx`select outcome from private.redact_correlated_message_in_tx(${messageId}, 'personal_data')`,
      );
      expect(done?.outcome).toBe("redacted");
    }
  }));

test("[control:guest-words-wait-message-limits] such a message waits for 7 days more, and not when its guest is still in the chat", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const claude = await ai(alice);
    const heldIn = async (mayLeave: boolean) => {
      const room = await chat(alice, await person(), claude);
      const dana = await joined(f, room);
      const thread = await idOf(
        say(f, dana, room, { text: "When is she away?" }),
      );
      expect(await fateOf(say(f, claude, room, { thread }))).toBe("waits");
      if (mayLeave) expect(await dana.leave()).toBe("left");
      await forget(f, "message");
      return room;
    };
    const ends = (room: ConversationId, days: number) =>
      f.admin`update private.pending_answers set decided_at = now() - make_interval(days => ${days})
        where conversation_id = ${room} and status = 'ended'`;
    const left = await heldIn(true);
    await ends(left, 8);
    expect(await fateOf(say(f, claude, left))).toBe("sent");
    const again = await heldIn(true);
    await ends(again, 6);
    expect(await fateOf(say(f, claude, again))).toBe("waits");
    const here = await heldIn(false);
    await idOf(say(f, alice, here, { text: "I call them." }));
    expect(await fateOf(say(f, claude, here))).toBe("sent");
  }));

test("[control:guest-leaves-each-chat] a leave waits for a write in each chat of the guest, and not only in the first one", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const [first, second] = [
      await chat(alice, claude),
      await chat(alice, claude),
    ];
    const dana = await joined(f, first);
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${f.ws}, ${second}, ${dana.id}, 'guest', 'authorised', 0)`;
    let leaving: Promise<ContactLeave> = Promise.resolve("unknown");
    await f.admin.begin(async (tx) => {
      await tx`select id from public.conversations where id = ${second} for no key update`;
      leaving = dana.leave();
      await untilBlocked(f);
      const [row] =
        await f.admin`select count(*)::int as count from public.conversation_members where participant_id = ${dana.id} and revoked_at is null`;
      expect(row).toEqual({ count: 2 });
    });
    expect(await leaving).toBe("left");
  }));

test("[control:guest-words-wait-limits] only the same words of the same side wait, for 7 days, and only when the asker is gone", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat, leave } = await office(f);
    const claude = await ai(alice);
    const bob = await person();
    const gemini = await ai(bob);
    const write = async (by: Somebody, room: ConversationId, text = SECRET) =>
      fateOf(say(f, by, room, { text }));
    const heldIn = async (
      asker: (room: ConversationId) => Promise<Somebody>,
    ) => {
      const room = await chat(alice, bob, claude, gemini);
      const by = await asker(room);
      const question = await ask(f, by, claude, room);
      await answer(f, claude, question.id, SECRET);
      return { room, by, question };
    };
    const ends = (room: ConversationId, days: number) =>
      f.admin`update private.pending_answers set decided_at = now() - make_interval(days => ${days})
        where conversation_id = ${room} and status = 'ended'`;

    const left = await heldIn((room) => joined(f, room));
    await sweep(f, left.question.id);
    await leave(left.by);
    expect(await write(gemini, left.room)).toBe("sent");
    expect(await write(claude, left.room, "In June.")).toBe("sent");
    await ends(left.room, 8);
    expect(await write(claude, left.room)).toBe("sent");
    await ends(left.room, 6);
    expect(await write(claude, left.room)).toBe("waits");

    const here = await heldIn(async () => bob);
    await sweep(f, here.question.id);
    expect(await write(claude, here.room)).toBe("sent");
  }));

test("[control:guest-leaves-held-message] a message that waits stays, and its card names who can still read it", () =>
  fixture(async (f) => {
    const { alice, ai, person, chat } = await office(f);
    const claude = await ai(alice);
    const bob = await person();
    const cardOf = async () =>
      must(
        await withRlsTransaction(f.db, alice.principal, (tx) =>
          listPendingMessagesInTx(tx, 50),
        ),
      ).map(({ readerParticipantIds, blockedBy }) => ({
        readers: [...readerParticipantIds].sort(),
        blockedBy,
      }));
    const writeTo = async (room: ConversationId, guests: readonly Somebody[]) =>
      expect(
        await fateOf(
          say(f, claude, room, { mentions: guests.map(({ id }) => id) }),
        ),
      ).toBe("waits");

    const both = await chat(alice, bob, claude);
    const [dana, erik] = [await joined(f, both), await joined(f, both)];
    await writeTo(both, [dana, erik]);
    expect(await dana.leave()).toBe("left");
    expect(await cardOf()).toEqual([
      { readers: [bob.id, erik.id].sort(), blockedBy: null },
    ]);
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");

    const alone = await chat(alice, bob, claude);
    const zoe = await joined(f, alone);
    await writeTo(alone, [zoe]);
    expect(await zoe.leave()).toBe("left");
    expect(await cardOf()).toEqual([{ readers: [bob.id], blockedBy: null }]);
  }));

test("[control:guest-leaves-read-only] a guest can leave a read-only Workspace, and their question ends", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await joined(f, room);
    const question = await ask(f, dana, claude, room);
    await answer(f, claude, question.id, "In May.");
    await f.admin`update public.workspaces set deletion_scheduled_at = now(), deletion_due_at = now() + interval '7 days', deletion_requested_by_participant_id = ${alice.id} where id = ${f.ws}`;
    expect(await dana.leave()).toBe("left");
    expect(await questionsOf(f, [question.id])).toEqual(["cancelled"]);
  }));

test("[control:guest-leaves-together] what happens at the same moment waits for the leave, or the leave waits for it", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const leaveSlowly = async (
      guest: Guest,
      during: () => Promise<unknown>,
    ) => {
      let meanwhile: Promise<unknown> = Promise.resolve();
      await f.runtime.begin(async (tx) => {
        const [left] =
          await tx`select outcome from private.leave_as_contact_in_tx(${guest.tokenHash})`;
        expect(left).toEqual({ outcome: "left" });
        meanwhile = during().then(
          (value) => value,
          (error: unknown) => error,
        );
        await untilBlocked(f);
      });
      return await meanwhile;
    };

    const dana = await joined(f, room);
    expect(
      String(await leaveSlowly(dana, () => ask(f, claude, dana, room))),
    ).toContain("InvalidInput");
    const [open] = await f.admin`
      select count(*)::int as count from public.knowledge_requests where workspace_id = ${f.ws} and status = 'open'`;
    expect(open).toEqual({ count: 0 });

    const erik = await joined(f, room);
    expect(
      await leaveSlowly(erik, () =>
        f.run((tx) => revokeContactInTx(tx, erik.contactId, "finished")),
      ),
    ).toMatchObject({ ok: false, error: { reason: "already_revoked" } });
    expect((await rowsOf(f, erik)).contact).toMatchObject({
      revoked_by_participant_id: erik.id,
    });

    const zoe = await joined(f, room);
    expect(await leaveSlowly(zoe, zoe.leave)).toBe("ended");

    const hugo = await joined(f, room);
    const question = await ask(f, hugo, claude, room);
    let leaving: Promise<ContactLeave> = Promise.resolve("unknown");
    await withRlsTransaction(f.db, claude.principal, async (tx) => {
      const held = await answerKnowledgeRequestInTx(tx, claude.principal, {
        knowledgeRequestId: question.id,
        outcome: "answered",
        answer: "In May.",
        note: null,
        sources: [],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: key(),
      });
      leaving = hugo.leave();
      await untilBlocked(f);
      return held;
    });
    expect(await leaving).toBe("left");
    expect(await questionsOf(f, [question.id])).toEqual(["cancelled"]);
    const texts = await f.admin`
      select status, answer from private.pending_answers where knowledge_request_id = ${question.id}`;
    expect([...texts]).toEqual([{ status: "ended", answer: null }]);
  }));

test("[control:guest-leaves-ai-goes] an AI can go at the moment when a guest leaves whose answer waits", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await joined(f, room);
    const question = await ask(f, dana, claude, room);
    await answer(f, claude, question.id, "In May.");
    let removal: Promise<unknown> = Promise.resolve();
    await f.runtime.begin(async (tx) => {
      await tx`select outcome from private.leave_as_contact_in_tx(${dana.tokenHash})`;
      removal = withRlsTransaction(f.db, alice.principal, (other) =>
        revokeAgentParticipantInTx(other, {
          workspaceId: alice.principal.workspaceId,
          participantId: claude.id,
          actorParticipantId: alice.id,
        }),
      );
      await untilBlocked(f);
    });
    expect(await removal).toMatchObject({ ok: true });
    expect(await questionsOf(f, [question.id])).toEqual(["cancelled"]);
  }));

test("[control:guest-leaves-block] a block at the same moment stays, and the guest does not end it", () =>
  fixture(async (f) => {
    const { alice, chat } = await office(f);
    const dana = await joined(f, await chat(alice));
    let leaving: Promise<ContactLeave> = Promise.resolve("unknown");
    must(
      await f.run(async (tx) => {
        const block = await blockContactInTx(tx, dana.contactId, "pause");
        leaving = dana.leave();
        await untilBlocked(f);
        return block;
      }),
    );
    expect(await leaving).toBe("blocked");
    expect((await rowsOf(f, dana)).contact).toMatchObject({
      status: "blocked",
      blocked_by_participant_id: alice.id,
    });
  }));

test("[control:guest-leaves-lock-order] a leave and a question of the same guest never stop each other", () =>
  fixture(async (f) => {
    const { alice, ai, chat } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await joined(f, room);
    let leaving: Promise<ContactLeave> = Promise.resolve("unknown");
    let asking: Promise<unknown> = Promise.resolve();
    await f.admin.begin(async (tx) => {
      await tx`select id from public.contacts where id = ${dana.contactId} for update`;
      leaving = dana.leave();
      await untilBlocked(f);
      asking = ask(f, dana, claude, room).catch((error: unknown) => error);
      await untilBlocked(f, 2);
    });
    expect(await leaving).toBe("left");
    expect(String(await asking)).toContain("Forbidden");
    const open = await f.admin`
      select id from public.knowledge_requests where workspace_id = ${f.ws} and status = 'open'`;
    expect([...open]).toEqual([]);
  }));
