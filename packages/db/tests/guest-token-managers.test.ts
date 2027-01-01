import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  generateExternalContactToken,
  generateParticipantToken,
  parseConversationId,
  parseParticipantId,
  type ContactId,
  type ConversationId,
  type ParticipantId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  addConversationMemberInTx,
  archiveChannelInTx,
  blockContactInTx,
  createChannelInTx,
  createPgCredentialLookupStore,
  listContactsInTx,
  removeConversationMemberInTx,
  revokeContactInTx,
  rotateContactCredentialInTx,
  unblockContactInTx,
  updateChannelMemberRoleInTx,
  withRlsTransaction,
  type RlsTx,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

type Person = {
  readonly id: ParticipantId;
  readonly principal: ParticipantPrincipal;
};

async function team(f: Fixture) {
  const lookup = createPgCredentialLookupStore(f.db);

  async function person(role: "admin" | "member"): Promise<Person> {
    const id = must(parseParticipantId(randomUUID()));
    const user = randomUUID();
    await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${f.ws}, 'human', ${role}, ${user}, ${`The ${role}`})`;
    const principal = must(
      await authenticateHumanJwt(
        createTestHumanJwtVerifier(),
        lookup,
        signHumanTestJwt(user),
        f.ws,
      ),
    );
    return { id, principal };
  }

  async function ai(owner: Person): Promise<Person> {
    const id = must(parseParticipantId(randomUUID()));
    const connection = randomUUID();
    const token = generateParticipantToken();
    await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${id}, ${f.ws}, 'agent', 'member', 'Codex', ${owner.id})`;
    await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${f.ws}, ${id}, 'mcp', 'codex')`;
    await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes, created_by_participant_id) values (${f.ws}, ${id}, ${connection}, 'machine', 'nech_pat_', ${token.tokenHash}, ${["messages:read", "messages:send", "channels:write"]}, ${owner.id})`;
    const principal = must(
      await authenticateBearerToken(lookup, token.rawToken, f.ws),
    );
    return { id, principal };
  }

  async function channel(
    kind: "public_channel" | "private_channel",
    ...owners: readonly Person[]
  ): Promise<ConversationId> {
    const id = must(parseConversationId(randomUUID()));
    await f.admin`insert into public.conversations (id, workspace_id, kind) values (${id}, ${f.ws}, ${kind})`;
    await f.admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${id}, ${f.ws}, ${`room-${id}`}, 'Room')`;
    for (const owner of owners) await join(owner, id, "owner");
    return id;
  }

  async function join(
    { id }: Person,
    conversationId: ConversationId,
    role: "owner" | "member",
  ) {
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${conversationId}, ${id}, ${role})`;
  }

  const as = <T>(person: Person, action: (tx: RlsTx) => Promise<T>) =>
    withRlsTransaction(f.db, person.principal, async (tx) => ({
      ok: true,
      value: await action(tx),
    }));

  async function addGuest(
    person: Person,
    conversationId: ConversationId,
    { participantId }: Guest,
  ) {
    must(
      await withRlsTransaction(f.db, person.principal, (tx) =>
        addConversationMemberInTx(tx, person.principal, {
          conversationId,
          participantId,
        }),
      ),
    );
  }

  async function replace(person: Person, { id }: Guest) {
    const token = generateExternalContactToken();
    const result = must(
      await as(person, (tx) =>
        rotateContactCredentialInTx(tx, id, token.tokenHash, token.tokenHint),
      ),
    );
    return result.ok
      ? { answer: "replaced", token: token.rawToken }
      : { answer: result.error._tag, token: null };
  }

  async function saved({ id }: Guest) {
    const tokens =
      await f.admin`select token_hash, revoked_at from private.credentials where contact_id = ${id} order by created_at, id`;
    const events =
      await f.admin`select id from public.audit_events where workspace_id = ${f.ws} and entity_id = ${id} and event_type = 'contact.rotated'`;
    return { tokens: [...tokens], events: [...events] };
  }

  async function replaceIsRefused(person: Person, guest: Guest) {
    const before = await saved(guest);
    const { answer } = await replace(person, guest);
    expect(answer).toBe("Forbidden");
    expect(await saved(guest)).toEqual(before);
  }

  async function replaceWorks(person: Person, guest: Guest) {
    const before = await saved(guest);
    const { answer, token } = await replace(person, guest);
    expect(answer).toBe("replaced");
    const after = await saved(guest);
    expect(after.tokens).toHaveLength(before.tokens.length + 1);
    expect(after.events).toHaveLength(before.events.length + 1);
    if (token === null) throw new Error("expected a new token");
    return token;
  }

  const opens = async (token: string) =>
    must(await authenticateBearerToken(lookup, token, f.ws));

  const ada: Person = { id: f.owner, principal: f.human };
  const bob = await person("member");
  const general = await channel("public_channel", ada);
  const partners = await channel("private_channel", bob);
  return {
    ada,
    bob,
    general,
    partners,
    lookup,
    person,
    ai,
    channel,
    join,
    addGuest,
    replace,
    replaceIsRefused,
    replaceWorks,
    saved,
    opens,
  };
}
type Team = Awaited<ReturnType<typeof team>>;
type Guest = { readonly id: ContactId; readonly participantId: ParticipantId };

async function guestOfBoth(f: Fixture, t: Team) {
  const guest = await f.joinContact({ conversationId: t.general });
  await t.addGuest(t.bob, t.partners, guest);
  return guest;
}

const withTeam = (run: (f: Fixture, t: Team) => Promise<void>) =>
  fixture(async (f) => run(f, await team(f)));

test("[control:guest-token-managers] a person who manages each Channel of a guest replaces its token", () =>
  withTeam(async (f, t) => {
    const one = await f.joinContact({ conversationId: t.general });
    await t.replaceWorks(t.ada, one);

    const cleo = await t.person("admin");
    const second = await t.channel("public_channel", t.bob);
    const twoPublic = await f.joinContact({ conversationId: t.general });
    await t.addGuest(t.bob, second, twoPublic);
    await t.replaceWorks(cleo, twoPublic);

    const both = await guestOfBoth(f, t);
    await t.join(t.bob, t.general, "owner");
    await t.replaceWorks(t.bob, both);
    await t.join(t.ada, t.partners, "owner");
    await t.replaceWorks(t.ada, both);
  }));

test("[control:guest-token-after-leave] after a guest leaves a Channel, its new token reads only the other Channels", () =>
  withTeam(async (f, t) => {
    const guest = await guestOfBoth(f, t);
    await f.post(null, t.partners, [], t.bob.principal);
    must(
      await withRlsTransaction(f.db, t.bob.principal, (tx) =>
        removeConversationMemberInTx(tx, t.bob.principal, {
          conversationId: t.partners,
          participantId: guest.participantId,
        }),
      ),
    );
    const token = await t.replaceWorks(t.ada, guest);
    await f.post(null, t.general);
    const read = await f.tenant(
      async (tx) => [
        ...(await tx`select distinct conversation_id from public.messages`),
      ],
      await t.opens(token),
    );
    expect(read).toEqual([{ conversation_id: t.general }]);
  }));

test("[control:guest-token-private-channel] an owner or admin who does not manage a private Channel of the guest does not replace its token", () =>
  withTeam(async (f, t) => {
    const guest = await guestOfBoth(f, t);
    await t.replaceIsRefused(t.ada, guest);
    await t.replaceIsRefused(await t.person("admin"), guest);
    await t.replaceIsRefused(t.bob, guest);
    await t.join(t.ada, t.partners, "member");
    await t.replaceIsRefused(t.ada, guest);
  }));

test("[control:guest-token-public-channel] the owner of a private Channel does not replace the token of its guest in a public Channel of a different manager", () =>
  withTeam(async (f, t) => {
    await t.join(t.bob, f.conv, "owner");
    const guest = await f.joinContact();
    await t.replaceWorks(t.bob, guest);
    await t.addGuest(t.ada, t.general, guest);
    await t.replaceIsRefused(t.bob, guest);
    await t.replaceWorks(t.ada, guest);
  }));

test("[control:guest-token-first-channel] a guest that left its first Channel keeps the managers of its other Channels", () =>
  withTeam(async (f, t) => {
    const guest = await guestOfBoth(f, t);
    must(
      await withRlsTransaction(f.db, t.ada.principal, (tx) =>
        removeConversationMemberInTx(tx, t.ada.principal, {
          conversationId: t.general,
          participantId: guest.participantId,
        }),
      ),
    );
    await t.replaceIsRefused(t.ada, guest);
    await t.replaceIsRefused(t.bob, guest);
    await t.join(t.bob, t.general, "owner");
    await t.replaceWorks(t.bob, guest);
  }));

test("[control:guest-token-archived] an archived Channel counts", () =>
  withTeam(async (f, t) => {
    const guest = await guestOfBoth(f, t);
    must(
      await withRlsTransaction(f.db, t.bob.principal, (tx) =>
        archiveChannelInTx(tx, t.bob.principal, t.partners),
      ),
    );
    await t.replaceIsRefused(t.ada, guest);
    await t.join(t.bob, t.general, "owner");
    await t.replaceWorks(t.bob, guest);
  }));

test("[control:guest-token-ai-owner] a Channel that only an AI owns counts until the AI makes a person an owner", () =>
  withTeam(async (f, t) => {
    const guest = await f.joinContact({ conversationId: t.general });
    const codex = await t.ai(t.bob);
    const { conversationId } = must(
      await withRlsTransaction(f.db, codex.principal, (tx) =>
        createChannelInTx(tx, codex.principal, {
          slug: `ai-${codex.id}`,
          name: "Room of the AI",
          purpose: "",
          kind: "private_channel",
          memberParticipantIds: [guest.participantId],
        }),
      ),
    );
    await t.replaceIsRefused(t.ada, guest);
    must(
      await withRlsTransaction(f.db, codex.principal, (tx) =>
        addConversationMemberInTx(tx, codex.principal, {
          conversationId,
          participantId: t.ada.id,
          role: "owner",
        }),
      ),
    );
    await t.replaceWorks(t.ada, guest);
  }));

test("[control:guest-token-list] the list of contacts gives the same answer as the replacement", () =>
  withTeam(async (f, t) => {
    const cleo = await t.person("admin");
    const ownerOfFirst = await t.person("member");
    await t.join(ownerOfFirst, t.general, "owner");
    const second = await t.channel("public_channel", t.bob);
    await t.join(t.bob, f.conv, "owner");

    const guests = {
      onePublic: await f.joinContact({ conversationId: t.general }),
      onePrivate: await f.joinContact(),
      twoPublic: await f.joinContact({ conversationId: t.general }),
      publicAndPrivate: await guestOfBoth(f, t),
      waiting: await f.joinContact({
        conversationId: t.general,
        requireApproval: true,
      }),
    };
    await t.addGuest(t.bob, second, guests.twoPublic);

    async function answers(person: Person) {
      const listed = must(await f.run(listContactsInTx, person.principal));
      const result: Record<string, boolean | "not listed"> = {};
      for (const [name, guest] of Object.entries(guests)) {
        const field =
          listed.find(({ id }) => id === guest.id)?.canReplaceCredential ??
          "not listed";
        const { answer } = await t.replace(person, guest);
        expect({ name, replaced: answer === "replaced" }).toEqual({
          name,
          replaced: field === true,
        });
        result[name] = field;
      }
      return result;
    }

    expect(await answers(t.ada)).toEqual({
      onePublic: true,
      onePrivate: true,
      twoPublic: true,
      publicAndPrivate: false,
      waiting: true,
    });
    expect(await answers(cleo)).toEqual({
      onePublic: true,
      onePrivate: false,
      twoPublic: true,
      publicAndPrivate: false,
      waiting: true,
    });
    expect(await answers(ownerOfFirst)).toEqual({
      onePublic: true,
      onePrivate: "not listed",
      twoPublic: false,
      publicAndPrivate: false,
      waiting: true,
    });
    expect(await answers(t.bob)).toEqual({
      onePublic: "not listed",
      onePrivate: true,
      twoPublic: "not listed",
      publicAndPrivate: "not listed",
      waiting: "not listed",
    });
  }));

test("[control:guest-revoke] an owner or admin revokes, blocks and unblocks a guest in each case, and an owner of its first Channel revokes it", () =>
  withTeam(async (f, t) => {
    const admin = await t.person("admin");
    const ownerOfFirst = await t.person("member");
    await t.join(ownerOfFirst, t.general, "owner");
    const codex = await t.ai(t.bob);
    const ownedByAi = await t.channel("private_channel", codex);
    const archived = await t.channel("private_channel", t.bob);

    const inBoth = await guestOfBoth(f, t);
    const withAi = await f.joinContact({ conversationId: t.general });
    await t.addGuest(codex, ownedByAi, withAi);
    const inArchive = await f.joinContact({ conversationId: t.general });
    await t.addGuest(t.bob, archived, inArchive);
    must(
      await withRlsTransaction(f.db, t.bob.principal, (tx) =>
        archiveChannelInTx(tx, t.bob.principal, archived),
      ),
    );

    for (const { id } of [inBoth, withAi, inArchive]) {
      for (const [change, outcome] of [
        [(tx: RlsTx) => blockContactInTx(tx, id, "pause"), "blocked"],
        [(tx: RlsTx) => unblockContactInTx(tx, id), "unblocked"],
        [(tx: RlsTx) => revokeContactInTx(tx, id, "finished"), "revoked"],
      ] as const) {
        expect<string>(must(await f.run(change, admin.principal))).toBe(
          outcome,
        );
      }
      expect([
        ...(await f.admin`select c.id from private.credentials c where c.contact_id = ${id} and c.revoked_at is null
          union all select m.conversation_id from public.conversation_members m join public.contacts ct using (workspace_id, participant_id) where ct.id = ${id} and m.revoked_at is null`),
      ]).toEqual([]);
    }

    const next = await guestOfBoth(f, t);
    expect(
      must(
        await f.run(
          (tx) => revokeContactInTx(tx, next.id, "finished"),
          ownerOfFirst.principal,
        ),
      ),
    ).toBe("revoked");
  }));

test("[control:guest-token-block-order] a block, a new token and an unblock leave only the new token", () =>
  withTeam(async (f, t) => {
    const guest = await f.joinContact({ conversationId: t.general });
    const admin = await t.person("admin");
    must(
      await f.run(
        (tx) => blockContactInTx(tx, guest.id, "a copy of the token is lost"),
        admin.principal,
      ),
    );
    const token = await t.replaceWorks(t.ada, guest);
    must(
      await f.run((tx) => unblockContactInTx(tx, guest.id), admin.principal),
    );
    expect(
      await authenticateBearerToken(t.lookup, guest.token, f.ws),
    ).toMatchObject({ ok: false });
    expect(await t.opens(token)).toMatchObject({ contactId: guest.id });
  }));

test("[control:guest-token-database-error] an error of the database keeps the present token and writes no Audit Event", () =>
  withTeam(async (f, t) => {
    const guest = await f.joinContact({ conversationId: t.general });
    const taken = await f.joinContact({ conversationId: t.general });
    const before = await t.saved(guest);
    const failed = await f
      .run((tx) =>
        rotateContactCredentialInTx(
          tx,
          guest.id,
          taken.request.credentialTokenHash,
          "hint",
        ),
      )
      .then(
        (result) => result.ok,
        () => false,
      );
    expect(failed).toBe(false);
    expect(await t.saved(guest)).toEqual(before);
    expect(
      await f.runtime`select credential_id from private.lookup_credential(${guest.request.credentialTokenHash})`,
    ).toHaveLength(1);
  }));

async function whileOpen<T>(
  f: Fixture,
  person: Person,
  change: (tx: RlsTx) => Promise<unknown>,
  replacement: () => Promise<T>,
) {
  const changed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const open = withRlsTransaction(f.db, person.principal, async (tx) => {
    const value = await change(tx);
    changed.resolve();
    await release.promise;
    return { ok: true, value };
  });
  await Promise.race([changed.promise, open]);
  let finished = false;
  const pending = replacement().finally(() => {
    finished = true;
  });
  let waited = false;
  const deadline = performance.now() + 2000;
  while (!finished && !waited && performance.now() < deadline) {
    const [row] =
      await f.admin`select exists (select 1 from pg_stat_activity where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0 and query like '%rotate_contact_credential_in_tx%') as waits`;
    waited = row?.waits === true;
  }
  release.resolve();
  must(await open);
  return { ...(await pending), waited };
}

test("[control:guest-token-race-join] a guest that joins a Channel during the replacement counts there", () =>
  withTeam(async (f, t) => {
    const guest = await f.joinContact({ conversationId: t.general });
    const before = await t.saved(guest);
    const result = await whileOpen(
      f,
      t.bob,
      async (tx) =>
        must(
          await addConversationMemberInTx(tx, t.bob.principal, {
            conversationId: t.partners,
            participantId: guest.participantId,
          }),
        ),
      () => t.replace(t.ada, guest),
    );
    expect(result).toEqual({ answer: "Forbidden", token: null, waited: true });
    expect(await t.saved(guest)).toEqual(before);
  }));

test("[control:guest-token-race-new-channel] a Channel that starts with the guest during the replacement counts", () =>
  withTeam(async (f, t) => {
    const guest = await f.joinContact({ conversationId: t.general });
    const before = await t.saved(guest);
    const result = await whileOpen(
      f,
      t.bob,
      async (tx) =>
        must(
          await createChannelInTx(tx, t.bob.principal, {
            slug: `new-${guest.id}`,
            name: "New room",
            purpose: "",
            kind: "private_channel",
            memberParticipantIds: [guest.participantId],
          }),
        ),
      () => t.replace(t.ada, guest),
    );
    expect(result).toEqual({ answer: "Forbidden", token: null, waited: true });
    expect(await t.saved(guest)).toEqual(before);
  }));

test("[control:guest-token-race-role] a person who loses the owner role of a Channel during the replacement does not manage it", () =>
  withTeam(async (f, t) => {
    const cleo = await t.person("member");
    await t.join(t.bob, t.general, "owner");
    await t.join(cleo, t.partners, "owner");
    const guest = await guestOfBoth(f, t);
    const before = await t.saved(guest);
    const result = await whileOpen(
      f,
      cleo,
      async (tx) =>
        must(
          await updateChannelMemberRoleInTx(tx, cleo.principal, {
            conversationId: t.partners,
            participantId: t.bob.id,
            role: "member",
          }),
        ),
      () => t.replace(t.bob, guest),
    );
    expect(result).toEqual({ answer: "Forbidden", token: null, waited: true });
    expect(await t.saved(guest)).toEqual(before);
  }));
