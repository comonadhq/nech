import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { parseContactId, parseParticipantId, type ContactId } from "@nech/auth";
import {
  addConversationMemberInTx,
  removeConversationMemberInTx,
  withRlsTransaction,
  approveContactInTx,
  blockContactInTx,
  listContactsInTx,
  redeemInvitation,
  revokeContactInTx,
  rotateContactCredentialInTx,
  setConnectLimitsInTx,
  unblockContactInTx,
  verifyRealtimeAccess,
} from "@nech/db";
import {
  first,
  fixture,
  hash,
  must,
  type Fixture,
} from "./b17-schema-counts.test";

async function move(
  f: Fixture,
  id: ContactId,
  action: "approve" | "block" | "unblock" | "revoke",
) {
  const result = await f.run((tx) => {
    switch (action) {
      case "approve":
        return approveContactInTx(tx, id);
      case "block":
        return blockContactInTx(tx, id, "pause");
      case "unblock":
        return unblockContactInTx(tx, id);
      case "revoke":
        return revokeContactInTx(tx, id, "finished");
    }
    const unhandled: never = action;
    return unhandled;
  });
  return result.ok ? result.value : result.error.reason;
}
test("[control:b17-lifecycle-sql] all thirty pairs have exact outcomes and refused commands leave the contact unchanged", () =>
  fixture(async (f) => {
    const states = [
      "none",
      "pending_approval",
      "active",
      "blocked",
      "revoked",
    ] as const;
    const actions = ["approve", "block", "unblock", "revoke"] as const;
    const no = "invalid_transition";
    const expected = {
      none: ["not_found", "not_found", "not_found", "not_found"],
      pending_approval: ["approved", no, no, "revoked"],
      active: ["not_pending", "blocked", no, "revoked"],
      blocked: ["not_pending", no, "unblocked", "revoked"],
      revoked: ["not_pending", no, no, "already_revoked"],
    };
    const saved = (id: ContactId) =>
      f.admin`select to_jsonb(c) as row from public.contacts c where c.id=${id}`;
    for (const state of states) {
      for (const requireApproval of [true, false]) {
        const pending = state === "pending_approval" || requireApproval;
        const c = await f.joinContact({ requireApproval: pending });
        expect(c.status).toBe(pending ? "pending_approval" : "active");
        if (state === "none") continue;

        if (state !== "pending_approval" && requireApproval)
          expect(await move(f, c.id, "approve")).toBe("approved");
        if (state === "blocked")
          expect(await move(f, c.id, "block")).toBe("blocked");
        if (state === "revoked")
          expect(await move(f, c.id, "revoke")).toBe("revoked");
        const before = await saved(c.id);
        expect(await redeemInvitation(f.db, c.request)).toEqual({
          ok: true,
          value: { status: "already_redeemed", contactStatus: state },
        });
        expect(
          await redeemInvitation(f.db, {
            ...c.request,
            idempotencyKey: randomUUID(),
          }),
        ).toMatchObject({ ok: false, error: { reason: "unavailable" } });
        expect(await saved(c.id)).toEqual(before);
        const access = must(
          await verifyRealtimeAccess(f.db, c.principal, [f.conv]),
        );
        expect(access.active).toBe(state === "active");
        expect(access.allowed.has(f.conv)).toBe(state === "active");
      }
      const observed = [];
      for (const action of actions) {
        const id =
          state === "none"
            ? must(parseContactId(randomUUID()))
            : (
                await f.joinContact({
                  requireApproval: state === "pending_approval",
                })
              ).id;
        if (state === "blocked")
          expect(await move(f, id, "block")).toBe("blocked");
        if (state === "revoked")
          expect(await move(f, id, "revoke")).toBe("revoked");
        const before = await saved(id);
        const answer = await move(f, id, action);
        observed.push(answer);
        if (!["approved", "blocked", "unblocked", "revoked"].includes(answer))
          expect(await saved(id)).toEqual(before);
        if (answer === "revoked") {
          const [ct] =
            await f.admin`select status,blocked_at,blocked_by_participant_id from public.contacts where id=${id}`;
          expect(ct).toEqual({
            status: "revoked",
            blocked_at: null,
            blocked_by_participant_id: null,
          });
        }
      }
      expect(observed).toEqual(expected[state]);
    }
    const legacy = await f.joinContact();
    expect(await move(f, legacy.id, "block")).toBe("blocked");
    const [revoked] =
      await f.admin`update public.contacts set revoked_at=now() where id=${legacy.id} returning status,blocked_at,blocked_by_participant_id`;
    expect(revoked).toEqual({
      status: "revoked",
      blocked_at: null,
      blocked_by_participant_id: null,
    });
    await expect(
      f.admin`update public.contacts set status='active',revoked_at=null where id=${legacy.id}`,
    ).rejects.toMatchObject({ code: "23514" });
  }));

test("[control:b17-rotation] rotation fences the previous bearer and preserves the invitation TTL", () =>
  fixture(async (f) => {
    const c = await f.joinContact({ credentialTtlSeconds: 86400 });
    const next = hash();
    const rotated = must(
      await f.run((tx) => rotateContactCredentialInTx(tx, c.id, next, "hint")),
    );
    const [row] =
      await f.admin`select count(*)::int as total,count(*) filter(where revoked_at is null)::int as live,
 bool_and(token_hash=${next}) filter(where revoked_at is null) as fresh from private.credentials where contact_id=${c.id}`;
    expect(row).toEqual({ total: 2, live: 1, fresh: true });
    expect(rotated.credentialExpiresAt instanceof Date).toBe(true);
    expect(
      must(await verifyRealtimeAccess(f.db, c.principal, [f.conv])).active,
    ).toBe(false);
    expect(
      await f.runtime`select credential_id from private.lookup_credential(${c.request.credentialTokenHash})`,
    ).toHaveLength(0);
    expect(
      await f.runtime`select credential_id from private.lookup_credential(${next})`,
    ).toHaveLength(1);
    expect(await move(f, c.id, "revoke")).toBe("revoked");
    expect(
      await f.run((tx) =>
        rotateContactCredentialInTx(tx, c.id, hash(), "hint"),
      ),
    ).toMatchObject({ ok: false, error: { reason: "contact_revoked" } });
  }));

test("[control:b17-lock-order] issuer profile, redemption, approval, send, limits and revocation serialize", () =>
  fixture(async (f) => {
    async function waiter(blocker: number, command: string) {
      const deadline = performance.now() + 2000;
      while (performance.now() < deadline) {
        const [row] = await f.admin<
          { pid: number }[]
        >`select pid from pg_stat_activity
          where ${blocker}::integer=any(pg_blocking_pids(pid)) and query like ${"%" + command + "%"}`;
        if (row) return row.pid;
      }
      throw new Error("missing blocked command " + command);
    }
    for (const profileFirst of [true, false]) {
      const { request } = await f.invite();
      const change = () =>
        f.tenant(
          async (tx) =>
            first(
              await tx`select outcome from private.update_participant_profile_in_tx(true,${profileFirst ? "ada-one" : "ada-next"},false,null,false,null,false,null)`,
            ).outcome,
        );
      let redemption: ReturnType<typeof redeemInvitation> | undefined;
      let update: ReturnType<typeof change> | undefined;
      await f.admin.begin(async (tx) => {
        const { pid } = first(
          await tx<{ pid: number }[]>`select pg_backend_pid() as pid`,
        );
        if (profileFirst) {
          await tx`select pg_advisory_xact_lock(9092,hashtext(${f.ws}))`;
          update = change();
          const profilePid = await waiter(
            pid,
            "update_participant_profile_in_tx",
          );
          redemption = redeemInvitation(f.db, request);
          await waiter(profilePid, "redeem_invitation_in_tx");
        } else {
          await tx`select id from public.conversations where id=${f.conv} for no key update`;
          redemption = redeemInvitation(f.db, request);
          const redeemPid = await waiter(pid, "redeem_invitation_in_tx");
          expect(
            first(
              await tx`select exists(select 1 from pg_locks where pid=${redeemPid} and locktype='advisory'
             and classid=9092 and objid=hashtext(${f.ws})::oid and granted) as held`,
            ).held,
          ).toBe(true);
          update = change();
          await waiter(redeemPid, "update_participant_profile_in_tx");
        }
      });
      expect(await redemption).toMatchObject({
        ok: true,
        value: { status: "redeemed" },
      });
      expect(await update).toBe("ok");
    }
    const c = await f.joinContact({ requireApproval: true });
    const active = await f.joinContact();
    const [approval, posted, limit, rotation, block, revoke, profile] =
      await Promise.all([
        move(f, c.id, "approve"),
        f.post(),
        f.run((tx) => setConnectLimitsInTx(tx, 20, 40)),
        f.run((tx) =>
          rotateContactCredentialInTx(tx, active.id, hash(), "hint"),
        ),
        move(f, active.id, "block"),
        move(f, active.id, "revoke"),
        f.tenant(
          async (tx) =>
            first(
              await tx`select outcome from private.update_participant_profile_in_tx(true,'ada-two',false,null,false,null,false,null)`,
            ).outcome,
        ),
      ]);
    expect([approval, posted.sequence, limit.ok, revoke, profile]).toEqual([
      "approved",
      "1",
      true,
      "revoked",
      "ok",
    ]);
    expect(["blocked", "invalid_transition"]).toContain(block);
    expect(rotation.ok ? "rotated" : rotation.error.reason).toMatch(
      /^(rotated|contact_revoked)$/,
    );
    const records = must(await f.run(listContactsInTx));
    expect(records.find((r) => r.id === active.id)?.status).toBe("revoked");
    expect(
      await f.admin`select id from private.credentials where contact_id=${active.id} and revoked_at is null`,
    ).toHaveLength(0);
  }));

test("[control:b17-legacy-identifiers] an empty and a 201 character legacy identifier can still be blocked and revoked", () =>
  fixture(async (f) => {
    for (const identifier of ["", "x".repeat(201)]) {
      const id = must(parseContactId(randomUUID())),
        pid = randomUUID();
      await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values (${pid},${f.ws},'external_contact','contact','Legacy')`;
      await f.admin`insert into public.contacts(id,workspace_id,participant_id,external_identifier) values (${id},${f.ws},${pid},${identifier})`;
      expect(await move(f, id, "block")).toBe("blocked");
      expect(await move(f, id, "unblock")).toBe("unblocked");
      expect(await move(f, id, "revoke")).toBe("revoked");
    }
  }));

test.each(["join", "revoke"])(
  "guest membership ends after concurrent revocation with %s first",
  (firstAction) =>
    fixture(async (f) => {
      const c = await f.joinContact(),
        channel = await f.channel();
      const join = async () => {
        const result = await withRlsTransaction(f.db, f.human, (tx) =>
          addConversationMemberInTx(tx, f.human, {
            conversationId: channel,
            participantId: c.participantId,
          }),
        );
        return result.ok ? "joined" : result.error._tag;
      };
      const revoke = () => move(f, c.id, "revoke");
      let other: Promise<string> | undefined;
      let blocked = false;
      await f.tenant(async (tx) => {
        const { pid } = first(
          await tx<{ pid: number }[]>`select pg_backend_pid() as pid`,
        );
        if (firstAction === "join") {
          await tx`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${channel},${c.participantId},'guest')`;
        } else {
          expect(
            first(
              await tx`select outcome from private.revoke_contact_in_tx(${c.id},'finished')`,
            ).outcome,
          ).toBe("revoked");
        }
        let finished = false;
        other = (firstAction === "join" ? revoke() : join()).finally(() => {
          finished = true;
        });
        const deadline = performance.now() + 2000;
        while (!finished && !blocked && performance.now() < deadline) {
          blocked =
            first(
              await f.admin`select exists(select 1 from pg_stat_activity where ${pid}::int=any(pg_blocking_pids(pid))) as waiting`,
            ).waiting === true;
        }
        if (blocked && firstAction === "revoke") {
          await tx`select id from public.conversations where id=${channel} for no key update nowait`;
        }
      });
      const outcome = await other;
      const [state] =
        await f.admin`select ct.status,count(*)::int as memberships,count(*) filter(where cm.revoked_at is null)::int as active from public.contacts ct join public.conversation_members cm using (workspace_id,participant_id) where ct.id=${c.id} group by ct.status`;
      expect(state).toEqual({
        status: "revoked",
        memberships: firstAction === "join" ? 2 : 1,
        active: 0,
      });
      expect(blocked).toBe(true);
      expect(outcome).toBe(firstAction === "join" ? "revoked" : "Forbidden");
    }),
);

test("re-adding a removed guest returns Conflict while an internal member rejoins", () =>
  fixture(async (f) => {
    const c = await f.joinContact({ historyMode: "authorised" });
    const peerId = must(parseParticipantId(randomUUID()));
    await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${peerId},${f.ws},'human','member',${randomUUID()},'Peer')`;
    const addedPeer = await withRlsTransaction(f.db, f.human, (tx) =>
      addConversationMemberInTx(tx, f.human, {
        conversationId: f.conv,
        participantId: peerId,
      }),
    );
    expect(addedPeer.ok).toBe(true);
    for (const participantId of [c.participantId, peerId]) {
      const removed = await withRlsTransaction(f.db, f.human, (tx) =>
        removeConversationMemberInTx(tx, f.human, {
          conversationId: f.conv,
          participantId,
        }),
      );
      expect(removed.ok).toBe(true);
    }
    const readdedGuest = await withRlsTransaction(f.db, f.human, (tx) =>
      addConversationMemberInTx(tx, f.human, {
        conversationId: f.conv,
        participantId: c.participantId,
      }),
    );
    expect(readdedGuest).toEqual({
      ok: false,
      error: {
        _tag: "Conflict",
        reason: "removed guest memberships cannot be reactivated",
      },
    });
    const [guestRow] = await f.admin<
      {
        revoked_at: Date | null;
        history_mode: string;
        history_floor_sequence: string;
      }[]
    >`select revoked_at,history_mode,history_floor_sequence::text from public.conversation_members where workspace_id=${f.ws} and conversation_id=${f.conv} and participant_id=${c.participantId}`;
    expect(guestRow?.revoked_at).not.toBeNull();
    expect(guestRow?.history_mode).toBe("authorised");
    expect(guestRow?.history_floor_sequence).toBe("0");
    const readdedPeer = await withRlsTransaction(f.db, f.human, (tx) =>
      addConversationMemberInTx(tx, f.human, {
        conversationId: f.conv,
        participantId: peerId,
      }),
    );
    expect(readdedPeer.ok).toBe(true);
  }));
