import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseParticipantId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  createConnection,
  createPgCredentialLookupStore,
  describeAgentInTx,
  updateParticipantProfile,
  withRlsTransaction,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

async function joinMember(f: Fixture, name: string) {
  const user = randomUUID();
  const id = must(parseParticipantId(randomUUID()));
  await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
    values (${id}, ${f.ws}, 'human', 'member', ${user}, ${name})`;
  const principal = must(
    await authenticateHumanJwt(
      createTestHumanJwtVerifier(),
      createPgCredentialLookupStore(f.db),
      signHumanTestJwt(user, 3600),
      f.ws,
    ),
  );
  return { id, principal };
}

test("[control:ai-topics-owner] the person of an AI saves what others can ask it, and no other member can", () =>
  fixture(async (f) => {
    const mia = await joinMember(f, "Mia");
    const tom = await joinMember(f, "Tom");
    const { participantId } = must(
      await createConnection(f.db, mia.principal, {
        participant: {
          mode: "create",
          displayName: "Claude",
          participantKind: "agent",
        },
        transport: "mcp",
        provider: "claude",
        joinGeneral: false,
      }),
    );
    const save = (
      principal: ParticipantPrincipal,
      description: string | null,
      knowledgeDomains: readonly string[],
      expectedRevision: number,
    ) =>
      withRlsTransaction(f.db, principal, (tx) =>
        describeAgentInTx(tx, principal, {
          participantId,
          description,
          knowledgeDomains,
          expectedRevision,
        }),
      );

    expect(
      await save(tom.principal, "I am the AI of Tom.", ["mail"], 0),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });

    const saved = must(
      await save(
        mia.principal,
        "  I can read the school mail of Mia.  ",
        ["school-run", "calendar", "calendar"],
        0,
      ),
    );
    expect(saved).toMatchObject({
      participantId,
      displayName: "Claude",
      description: "I can read the school mail of Mia.",
      knowledgeDomains: ["calendar", "school-run"],
      profileRevision: 1,
    });

    expect(
      must(
        await save(
          mia.principal,
          "I can read the school mail of Mia.",
          ["school-run", "calendar"],
          1,
        ),
      ).profileRevision,
    ).toBe(1);

    expect(await save(mia.principal, "Older text.", [], 0)).toMatchObject({
      ok: false,
      error: { _tag: "Conflict" },
    });
    for (const [description, topics] of [
      ["   ", ["calendar"]],
      ["Good text.", ["two words"]],
      ["Good text.", Array.from({ length: 33 }, (_, index) => `t${index}`)],
    ] as const) {
      expect(await save(mia.principal, description, topics, 1)).toMatchObject({
        ok: false,
        error: { _tag: "InvalidInput" },
      });
    }

    expect(
      must(await save(f.human, "An owner of the Workspace wrote this.", [], 1)),
    ).toMatchObject({ knowledgeDomains: [], profileRevision: 2 });

    expect(must(await save(mia.principal, null, [], 2))).toMatchObject({
      description: null,
      knowledgeDomains: [],
      profileRevision: 3,
    });

    const audit = await f.admin<
      { actor: string; via_owner: boolean; via_admin: boolean }[]
    >`select actor_participant_id as actor, (metadata->>'via_owner')::boolean as via_owner, (metadata->>'via_admin')::boolean as via_admin
        from public.audit_events
       where event_type = 'participant.profile_updated' and entity_id = ${participantId}
       order by (metadata->>'profile_revision')::int`;
    expect([...audit]).toEqual([
      { actor: mia.id, via_owner: true, via_admin: false },
      { actor: f.owner, via_owner: false, via_admin: true },
      { actor: mia.id, via_owner: true, via_admin: false },
    ]);
  }));

test("[control:ai-topics-other-profiles] nobody describes a person or a revoked AI with this door", () =>
  fixture(async (f) => {
    const mia = await joinMember(f, "Mia");
    const describePerson = await withRlsTransaction(f.db, f.human, (tx) =>
      describeAgentInTx(tx, f.human, {
        participantId: mia.id,
        description: "A text about a person.",
        knowledgeDomains: [],
        expectedRevision: 0,
      }),
    );
    expect(describePerson).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
    const own = must(
      await updateParticipantProfile(f.db, mia.principal, {
        setHandle: false,
        handle: null,
        setDescription: false,
        description: null,
        setCapabilities: false,
        capabilities: null,
        setKnowledgeDomains: true,
        knowledgeDomains: ["school-run"],
        expectedRevision: null,
      }),
    );
    expect(own).toMatchObject({
      description: null,
      knowledgeDomains: ["school-run"],
    });

    const { participantId } = must(
      await createConnection(f.db, mia.principal, {
        participant: {
          mode: "create",
          displayName: "Muse",
          participantKind: "agent",
        },
        transport: "mcp",
        provider: "muse",
        joinGeneral: false,
      }),
    );
    await f.admin`update public.participants set revoked_at = now() where id = ${participantId}`;
    expect(
      await withRlsTransaction(f.db, mia.principal, (tx) =>
        describeAgentInTx(tx, mia.principal, {
          participantId,
          description: "It is gone.",
          knowledgeDomains: [],
          expectedRevision: 0,
        }),
      ),
    ).toMatchObject({ ok: false, error: { _tag: "ParticipantUnavailable" } });
  }));
