import { expect, test } from "bun:test";
import { authenticateBearerToken } from "@nech/auth";
import {
  createConnection,
  createPgCredentialLookupStore,
  issueCredential,
  renameAgentInTx,
  withRlsTransaction,
} from "@nech/db";
import { fixture, first, must } from "./b17-schema-counts.test";

test("[control:nickname-cas] two concurrent renames commit once, preserve access and audit only the change flags", () =>
  fixture(async (f) => {
    const created = must(
      await createConnection(f.db, f.human, {
        participant: {
          mode: "create",
          displayName: "Before",
          participantKind: "agent",
        },
        transport: "mcp",
        provider: "claude-code",
        joinGeneral: false,
        channelIds: [f.conv],
      }),
    );
    const { participantId, connectionId } = created;
    const credential = must(
      await issueCredential(f.db, f.human, {
        connectionId,
        scopes: ["messages:read"],
        expiresAt: null,
      }),
    );
    const snapshot = async () =>
      first(
        await f.admin`select p.handle,p.owner_participant_id,c.id,c.provider,m.conversation_id from public.participants p join public.connections c on c.participant_id=p.id join public.conversation_members m on m.participant_id=p.id where p.id=${participantId} and m.revoked_at is null and c.revoked_at is null`,
      );
    const before = await snapshot();
    expect(before).toMatchObject({
      provider: "claude-code",
      owner_participant_id: f.owner,
      id: connectionId,
      conversation_id: f.conv,
    });
    const rename = (displayName: string, expectedRevision: number) =>
      withRlsTransaction(f.db, f.human, (tx) =>
        renameAgentInTx(tx, f.human, {
          participantId,
          displayName,
          expectedRevision,
        }),
      );
    const results = await Promise.all([rename("Mac", 0), rename("Linux", 0)]);
    expect(results.map((r) => (r.ok ? "ok" : r.error._tag)).sort()).toEqual([
      "Conflict",
      "ok",
    ]);
    const winner = must(first(results.filter((r) => r.ok)));
    expect(winner.profileRevision).toBe(1);
    expect(must(await rename(" " + winner.displayName + " ", 1))).toEqual(
      winner,
    );
    for (const bad of [
      "bad\tname",
      "bad\u0080name",
      "bad\u0085name",
      "bad\u009fname",
    ]) {
      expect(await rename(bad, 1)).toMatchObject({
        ok: false,
        error: { _tag: "InvalidInput" },
      });
    }
    expect(await snapshot()).toEqual(before);
    expect(
      must(
        await authenticateBearerToken(
          createPgCredentialLookupStore(f.db),
          credential.rawToken,
          f.ws,
        ),
      ).participantId,
    ).toBe(participantId);
    expect([
      ...(await f.admin`select metadata from public.audit_events where event_type='participant.profile_updated' and entity_id=${participantId}`),
    ]).toEqual([
      {
        metadata: {
          via_owner: true,
          via_admin: false,
          display_name_changed: true,
          handle_changed: false,
          profile_revision: 1,
        },
      },
    ]);
    await f.admin`update public.participants set revoked_at=now() where id=${participantId}`;
    expect(await rename("Again", 1)).toMatchObject({
      ok: false,
      error: { _tag: "ParticipantUnavailable" },
    });
  }));
