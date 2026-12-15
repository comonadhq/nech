import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  getConnectLimitsInTx,
  listInvitationsInTx,
  previewInvitation,
  redeemInvitation,
  revokeInvitationInTx,
  setConnectLimitsInTx,
} from "@nech/db";
import { first, fixture, hash, must } from "./b17-schema-counts.test";

test("[control:b17-quota] eight concurrent admissions share a cap and a refusal keeps the invitation live", () =>
  fixture(async (f) => {
    expect(must(await f.run(getConnectLimitsInTx))).toEqual({
      contacts: 0,
      pendingInvitations: 0,
      maxContacts: 25,
      maxPendingInvitations: 50,
      ceilingContacts: 25,
      ceilingPendingInvitations: 50,
    });
    must(await f.run((tx) => setConnectLimitsInTx(tx, 2, 8)));
    const invitations = await Promise.all(
      Array.from({ length: 8 }, () => f.invite()),
    );
    const results = await Promise.all(
      invitations.map(({ request }) => redeemInvitation(f.db, request)),
    );
    expect(
      results.filter((r) => r.ok && r.value.status === "redeemed"),
    ).toHaveLength(2);
    expect(
      results.filter((r) => !r.ok && r.error.reason === "quota_exceeded"),
    ).toHaveLength(6);
    const remaining = must(
      await f.run((tx) => listInvitationsInTx(tx, new Date())),
    ).filter((i) => i.status === "live");
    expect(remaining).toHaveLength(6);
    expect(must(await f.run(getConnectLimitsInTx)).contacts).toBe(2);
  }));

test("[control:b17-limits-change] lowering limits retains existing grants and refuses new admissions until capacity returns", () =>
  fixture(async (f) => {
    const live = await f.invite();
    await f.joinContact({ requireApproval: true });
    const issue = () =>
      f.tenant(
        async (tx) =>
          first(
            await tx`select outcome from private.create_invitation_in_tx(${f.conv},${hash()},array['messages:read'],'none','{}',true,null,60,null)`,
          ).outcome,
      );
    let creations: Promise<unknown[]> | undefined;
    let redemptions:
      Promise<Awaited<ReturnType<typeof redeemInvitation>>[]> | undefined;
    const limits = must(
      await f.run(async (tx) => {
        const reduced = await setConnectLimitsInTx(tx, 0, 0);
        if (!reduced.ok) return reduced;
        creations = Promise.all(Array.from({ length: 8 }, issue));
        redemptions = Promise.all(
          Array.from({ length: 8 }, () => redeemInvitation(f.db, live.request)),
        );
        const deadline = performance.now() + 2000;
        let queued = 0;
        while (queued < 9 && performance.now() < deadline) {
          queued = first(
            await f.admin<
              { total: number }[]
            >`select count(*)::int as total from pg_locks
          where locktype='advisory' and classid=9170 and objid=hashtext(${f.ws})::oid and not granted`,
          ).total;
        }
        expect(queued).toBe(9);
        return reduced;
      }),
    );
    expect(await creations).toEqual(
      Array.from({ length: 8 }, () => "quota_exceeded"),
    );
    expect(
      (await redemptions)?.map((r) => (r.ok ? r.value.status : r.error.reason)),
    ).toEqual(Array.from({ length: 8 }, () => "quota_exceeded"));
    expect(must(await f.run(getConnectLimitsInTx))).toEqual(limits);
    expect([limits.contacts, limits.pendingInvitations]).toEqual([1, 1]);
    expect(
      await f.run((tx) => setConnectLimitsInTx(tx, 26, null)),
    ).toMatchObject({ ok: false, error: { reason: "above_ceiling" } });
    expect(
      await f.run((tx) => setConnectLimitsInTx(tx, -1, null)),
    ).toMatchObject({ ok: false, error: { reason: "invalid_input" } });
    expect(await redeemInvitation(f.db, live.request)).toMatchObject({
      ok: false,
      error: { reason: "quota_exceeded" },
    });
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select outcome from private.create_invitation_in_tx(${f.conv},${hash()},array['messages:read'],'none','{}',true,null,60,null)`,
          ).outcome,
      ),
    ).toBe("quota_exceeded");
    must(await f.run((tx) => setConnectLimitsInTx(tx, 2, null)));
    expect(await redeemInvitation(f.db, live.request)).toMatchObject({
      ok: true,
      value: { status: "redeemed" },
    });
  }));

test("[control:b17-redeem-atomic] cancellation leaves the invitation live and eight concurrent redemptions mint one credential", () =>
  fixture(async (f) => {
    const { request: r } = await f.invite();
    const manifest = must(await previewInvitation(f.db, r.tokenHash));
    expect(manifest).toMatchObject({
      inviter: { handle: "ada" },
      workspace: { name: "Acme" },
      conversation: { kind: "private_channel", name: "Partners" },
    });
    expect(JSON.stringify(manifest)).not.toContain(r.tokenHash);
    await expect(
      f.runtime.begin(async (tx) => {
        const [row] =
          await tx`select outcome from private.redeem_invitation_in_tx(${r.tokenHash},${r.idempotencyKey},${r.payloadHash},${r.displayName},null,${r.externalIdentifier},null,null,null,${hash()},'hint')`;
        expect(row?.outcome).toBe("redeemed");
        throw new Error("cancel before commit");
      }),
    ).rejects.toThrow("cancel before commit");
    expect(await previewInvitation(f.db, r.tokenHash)).toMatchObject({
      ok: true,
    });
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        redeemInvitation(f.db, { ...r, credentialTokenHash: hash() }),
      ),
    );
    expect(
      results.filter((x) => x.ok && x.value.status === "redeemed"),
    ).toHaveLength(1);
    expect(
      results.filter((x) => x.ok && x.value.status === "already_redeemed"),
    ).toHaveLength(7);
    const [counts] =
      await f.admin`select count(*)::int as credentials,count(distinct ct.id)::int as contacts,min(p.handle) as handle
 from private.credentials c join public.contacts ct on c.contact_id=ct.id join public.participants p on ct.participant_id=p.id where c.workspace_id=${f.ws}`;
    expect(counts).toEqual({
      credentials: 1,
      contacts: 1,
      handle: "support-bot",
    });
    expect(await previewInvitation(f.db, r.tokenHash)).toMatchObject({
      ok: false,
      error: { reason: "unavailable" },
    });
  }));

test("[control:b17-redeem-replay] a matching replay returns only status after expiry and waits for the quota lock before the expiry decision", () =>
  fixture(async (f) => {
    const c = await f.joinContact({ requireApproval: true });
    await f.admin`update public.invitations set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where id=${c.invitationId}`;
    expect(await redeemInvitation(f.db, c.request)).toEqual({
      ok: true,
      value: { status: "already_redeemed", contactStatus: "pending_approval" },
    });
    for (const request of [
      { ...c.request, payloadHash: hash() },
      { ...c.request, idempotencyKey: randomUUID() },
    ]) {
      expect(await redeemInvitation(f.db, request)).toMatchObject({
        ok: false,
        error: { reason: "unavailable" },
      });
    }
    const revoked = await f.invite();
    expect(
      must(await f.run((tx) => revokeInvitationInTx(tx, revoked.invitationId))),
    ).toBe("revoked");
    expect(await redeemInvitation(f.db, revoked.request)).toMatchObject({
      ok: false,
      error: { reason: "unavailable" },
    });
    const expiring = await f.invite();
    let waiting: ReturnType<typeof redeemInvitation> | undefined;
    await f.admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(9170,hashtext(${f.ws}))`;
      await f.admin`update public.invitations set expires_at=clock_timestamp()+interval '300 milliseconds' where id=${expiring.invitationId}`;
      waiting = redeemInvitation(f.db, expiring.request);
      let sawWait = false;
      const deadline = performance.now() + 2000;
      let expired = false;
      while (!expired && performance.now() < deadline) {
        const [check] =
          await tx`select exists(select 1 from pg_locks where locktype='advisory' and classid=9170 and not granted and objid=hashtext(${f.ws})::oid) as waiting,clock_timestamp()>=expires_at as expired from public.invitations where id=${expiring.invitationId}`;
        if (check?.waiting === true && check.expired === false) sawWait = true;
        expired = check?.expired === true;
      }
      expect({ sawWait, expired }).toEqual({ sawWait: true, expired: true });
    });
    expect(await waiting).toMatchObject({
      ok: false,
      error: { reason: "unavailable" },
    });
    expect(must(await f.run(getConnectLimitsInTx)).contacts).toBe(1);
  }));

test("[control:b17-redeem-issuer] issuer loss and an archive win over a full workspace", () =>
  fixture(async (f) => {
    const { request } = await f.invite();
    must(await f.run((tx) => setConnectLimitsInTx(tx, 0, null)));
    expect(await redeemInvitation(f.db, request)).toMatchObject({
      ok: false,
      error: { reason: "quota_exceeded" },
    });
    await f.admin`update public.conversation_members set role='member' where conversation_id=${f.conv}`;
    expect(await redeemInvitation(f.db, request)).toMatchObject({
      ok: false,
      error: { reason: "unavailable" },
    });
    await f.admin`update public.conversation_members set role='owner' where conversation_id=${f.conv}`;
    let pending: ReturnType<typeof redeemInvitation> | undefined;
    await f.admin.begin(async (tx) => {
      await tx`update public.conversations set archived_at=clock_timestamp() where id=${f.conv}`;
      pending = redeemInvitation(f.db, request);
    });
    expect(await pending).toMatchObject({
      ok: false,
      error: { reason: "unavailable" },
    });
    expect(must(await f.run(getConnectLimitsInTx)).contacts).toBe(0);
  }));
