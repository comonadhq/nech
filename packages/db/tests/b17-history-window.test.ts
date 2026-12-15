import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { authenticateHumanJwt } from "@nech/auth";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";
import {
  EMPTY_REALTIME_OBJECT_IDS,
  createPgCredentialLookupStore,
  leaveConversationInTx,
  withRlsTransaction,
  listConversationMessages,
  listThreadMessages,
  listMessageRevisions,
  markConversationRead,
  pollInbox,
  searchMessages,
  verifyRealtimeAccess,
} from "@nech/db";
import {
  first,
  fixture,
  hash,
  must,
  type Fixture,
} from "./b17-schema-counts.test";

async function history(f: Fixture) {
  const user = randomUUID();
  await f.admin`insert into public.participants(workspace_id,kind,role,user_id,display_name) values (${f.ws},'human','member',${user},'Bea')`;
  const bea = must(
    await authenticateHumanJwt(
      createTestHumanJwtVerifier(),
      createPgCredentialLookupStore(f.db),
      signHumanTestJwt(user),
      f.ws,
    ),
  );
  await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${f.conv},${bea.participantId},'member')`;
  const hidden = await f.post(null, f.conv, [], bea),
    selected = await f.post();
  const none = await f.joinContact();
  const some = await f.joinContact({
    historyMode: "selected",
    selectedRootMessageIds: [selected.id],
  });
  const all = await f.joinContact({ historyMode: "authorised" });
  const hiddenReply = await f.post(hidden.id, f.conv, [], bea),
    selectedReply = await f.post(selected.id),
    fresh = await f.post();
  for (const msg of [hidden, selected, fresh]) {
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select outcome from private.edit_message_in_tx(${f.conv},${msg.id},'[{"type":"text","text":"history changed"}]',true,array[${none.participantId}::uuid],0)`,
          ).outcome,
        msg === hidden ? bea : f.human,
      ),
    ).toBe("ok");
  }
  expect(
    must(
      await withRlsTransaction(f.db, bea, (tx) =>
        leaveConversationInTx(tx, bea, f.conv),
      ),
    ),
  ).toEqual({ conversationId: f.conv, left: true });
  const roots = [hidden, selected, fresh];
  const messages = [hidden, selected, hiddenReply, selectedReply, fresh];
  return {
    messages,
    hidden,
    roots,
    cases: [
      {
        actor: none.principal,
        roots: [fresh],
        visible: [fresh],
        inbox: [fresh],
      },
      {
        actor: some.principal,
        roots: [selected, fresh],
        visible: [selected, selectedReply, fresh],
        inbox: [selectedReply, fresh],
      },
      {
        actor: all.principal,
        roots,
        visible: messages,
        inbox: [hiddenReply, selectedReply, fresh],
      },
    ],
  };
}

test("[control:b17-window-messages] roots control replies, sender profiles, revisions, mentions, search and realtime", () =>
  fixture(async (f) => {
    const data = await history(f);
    const messageIds = data.messages.map((m) => m.id);
    const departed =
      await f.admin`select distinct p.handle from public.participants p
      join public.conversation_members cm on cm.workspace_id=p.workspace_id and cm.participant_id=p.id
      join public.messages m on m.workspace_id=cm.workspace_id and m.conversation_id=cm.conversation_id and m.sender_participant_id=p.id
      where cm.conversation_id=${f.conv} and cm.removal_reason='voluntary_leave'`;
    expect(departed.map((row) => row.handle)).toEqual(["bea"]);
    for (const { actor, roots, visible } of data.cases) {
      const direct = await f.tenant(
        async (tx) => ({
          handles: (
            await tx`select handle from public.participants where handle in ('ada','bea') order by handle`
          ).map((row) => row.handle),
          revisions: (
            await tx`select message_id from public.message_revisions where conversation_id=${f.conv} order by message_id`
          ).map((row) => row.message_id),
          mentions: (
            await tx`select message_id from public.message_mentions where conversation_id=${f.conv} order by message_id`
          ).map((row) => row.message_id),
        }),
        actor,
      );
      const rootIds = roots.map((root) => root.id).sort();
      expect(direct).toEqual({
        handles: rootIds.includes(data.hidden.id) ? ["ada", "bea"] : ["ada"],
        revisions: rootIds,
        mentions: rootIds,
      });
      const feed = must(
        await listConversationMessages(f.db, actor, {
          conversationId: f.conv,
          limit: 20,
        }),
      );
      expect(feed.messages.map((m) => m.id).sort()).toEqual(
        roots.map((m) => m.id).sort(),
      );
      for (const root of data.roots) {
        const thread = await listThreadMessages(f.db, actor, f.conv, root.id);
        const revisions = await listMessageRevisions(
          f.db,
          actor,
          f.conv,
          root.id,
        );
        if (!roots.includes(root)) {
          expect(thread).toMatchObject({
            ok: false,
            error: { _tag: "MessageUnavailable" },
          });
          expect(revisions).toMatchObject({
            ok: false,
            error: { _tag: "MessageUnavailable" },
          });
          continue;
        }
        const { root: row, replies } = must(thread);
        expect(must(revisions).revisions).toHaveLength(1);
        expect(row).toMatchObject({
          senderDisplayName: root.id === data.hidden.id ? "Bea" : "Ada",
          senderHandle: root.id === data.hidden.id ? "bea" : "ada",
          revisionCount: 1,
          mentions: [{ source: "explicit" }],
        });
        expect(row.replyCount).toBe(root === data.roots[2] ? 0 : 1);
        expect(row.latestReply?.messageId).toBe(replies[0]?.id);
      }
      const hits = must(
        await searchMessages(f.db, actor, {
          query: "history",
          conversationId: f.conv,
          limit: 20,
        }),
      ).hits;
      expect(hits.map((h) => h.messageId).sort()).toEqual(
        visible.map((m) => m.id).sort(),
      );
      expect(
        must(
          await verifyRealtimeAccess(f.db, actor, [f.conv], {
            ...EMPTY_REALTIME_OBJECT_IDS,
            messageIds,
          }),
        ).visible.messageIds,
      ).toEqual(visible.map((m) => m.id));
    }
  }));

test("[control:b17-window-inbox] old threads never increase inbox, unread or mention counts outside the window", () =>
  fixture(async (f) => {
    const data = await history(f);
    for (const { actor, inbox } of data.cases) {
      const poll = async () =>
        must(
          await pollInbox(f.db, actor, {
            afterCursor: 0n,
            limit: 20,
            unreadOnly: true,
          }),
        ).items.map((i) => i.message.id);
      expect(await poll()).toEqual(inbox.map((m) => m.id));
      const before = must(
        await markConversationRead(f.db, actor, {
          conversationId: f.conv,
          lastReadSequence: 2n,
        }),
      );
      expect([before.unreadCount, before.unreadMentionCount]).toEqual([
        inbox.length,
        actor === data.cases[0]?.actor ? 1 : 0,
      ]);
      const after = must(
        await markConversationRead(f.db, actor, { conversationId: f.conv }),
      );
      expect([
        after.unreadCount,
        after.unreadMentionCount,
        after.markedInboxCount,
      ]).toEqual([0, 0, inbox.length]);
      expect(await poll()).toEqual([]);
    }
  }));

test("[control:b17-window-probes] hidden ids and unknown ids give the same eight refusals without new messages", () =>
  fixture(async (f) => {
    const root = await f.post();
    const assignee = await f.joinContact({ historyMode: "authorised" });
    const req = await f.tenant(async (tx) =>
      first(
        await tx<
          { request_id: string; outcome: string }[]
        >`select outcome,request_id from private.create_request_in_tx(${f.conv},${assignee.participantId},'Review','Read','{}',false,3600,${root.id},null,${randomUUID()})`,
      ),
    );
    expect(req.outcome).toBe("ok");
    const c = await f.joinContact();
    function probe(id: string, requestId: string) {
      return f.tenant(async (tx) => {
        const items = JSON.stringify([
          { itemKind: "message", sourceConversationId: f.conv, messageId: id },
        ]);
        return first(
          await tx`select
 (select outcome from private.append_message_in_tx(${f.conv},${randomUUID()},${hash()},'[{"type":"text","text":"probe"}]',${id},false,null,null,null,null)) as reply,
 (select outcome from private.edit_message_in_tx(${f.conv},${id},'[{"type":"text","text":"probe"}]',false,null,null)) as edit,
 (select outcome from private.delete_message_in_tx(${f.conv},${id})) as deletion,
 (select outcome from private.create_request_in_tx(${f.conv},${f.owner},'Review','Read','{}',false,3600,${id},null,${randomUUID()})) as request,
 (select outcome from private.renew_request_lease_in_tx(${requestId},1,60)) as lease,
 (select outcome from private.publish_artefact_version_in_tx(${randomUUID()},${randomUUID()},true,${f.conv},null,${id},'Title',null,'data.txt','text/plain','text/plain',1,repeat('a',64),${randomUUID()})) as publish,
 (select outcome from private.preflight_publish_artefact_in_tx(${f.conv},null,true,null,${id},'Title',null,'data.txt','text/plain','text/plain',1,repeat('a',64),${randomUUID()})) as preflight,
 (select outcome from private.create_handoff_in_tx(${f.conv},${f.owner},null,'Title','Plan','Summary','Result','[]','[]','[]','[]',${items}::text::jsonb,${randomUUID()})) as handoff`,
        );
      }, c.principal);
    }
    const missing = await probe(randomUUID(), randomUUID());
    expect(missing).toEqual({
      reply: "invalid_thread_root",
      edit: "message_unavailable",
      deletion: "message_unavailable",
      request: "invalid_thread_root",
      lease: "request_unavailable",
      publish: "message_unavailable",
      preflight: "message_unavailable",
      handoff: "message_unavailable",
    });
    expect(await probe(root.id, req.request_id)).toEqual(missing);
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select outcome from private.create_request_in_tx(${f.conv},${c.participantId},'Review','Read','{}',false,3600,${root.id},null,${randomUUID()})`,
          ).outcome,
      ),
    ).toBe("invalid_assignee");
    expect(
      await f.admin`select id from public.messages where workspace_id=${f.ws}`,
    ).toHaveLength(2);
  }));

test("[control:b17-guest-window-trigger] an open post sets the second channel floor and a guest cannot rejoin or lower it", () =>
  fixture(async (f) => {
    const c = await f.joinContact(),
      channel = await f.channel();
    await expect(
      f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${channel},${c.participantId},'guest')`,
    ).rejects.toMatchObject({ code: "22023" });
    const join = () =>
      f.tenant(async (tx) =>
        first(
          await tx`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role,history_mode,history_floor_sequence)
 values (${f.ws},${channel},${c.participantId},'guest','authorised',0) returning history_mode,history_floor_sequence::int`,
        ),
      );
    let waiting: ReturnType<typeof join> | undefined;
    await f.tenant(async (tx) => {
      const row = first(
        await tx`select outcome,sequence::int,pg_backend_pid() as pid from private.append_message_in_tx(${channel},${randomUUID()},${hash()},'[{"type":"text","text":"private"}]',null,false,null,null,null,null)`,
      );
      expect(row).toMatchObject({ outcome: "ok", sequence: 1 });
      waiting = join();
      const deadline = performance.now() + 2000;
      let blocked = false;
      while (!blocked && performance.now() < deadline) {
        blocked =
          first(
            await f.admin`select exists(select 1 from pg_stat_activity where ${row.pid}::integer=any(pg_blocking_pids(pid))) as waiting`,
          ).waiting === true;
      }
      expect(blocked).toBe(true);
    });
    expect(await waiting).toEqual({
      history_mode: "none",
      history_floor_sequence: 1,
    });
    const fresh = await f.post(null, channel);
    expect(
      must(
        await listConversationMessages(f.db, c.principal, {
          conversationId: channel,
          limit: 10,
        }),
      ).messages.map((m) => m.id),
    ).toEqual([fresh.id]);
    await expect(
      f.admin`update public.conversation_members set history_floor_sequence=0 where conversation_id=${channel} and participant_id=${c.participantId}`,
    ).rejects.toMatchObject({ code: "23514" });
    await f.admin`update public.conversation_members set revoked_at=now(),removal_reason='admin_removed' where conversation_id=${channel} and participant_id=${c.participantId}`;
    await expect(
      f.admin`update public.conversation_members set revoked_at=null,removal_reason=null where conversation_id=${channel} and participant_id=${c.participantId}`,
    ).rejects.toMatchObject({ code: "23514" });
  }));
