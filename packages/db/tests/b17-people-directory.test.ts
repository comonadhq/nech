import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  hashBearerToken,
  parseConversationId,
  parseParticipantId,
  parseWorkspaceId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  listConversationMessages,
  loadWorkspaceShell,
  searchMessages,
  type RlsDb,
} from "@nech/db";
import postgres from "postgres";
import {
  ADMIN_URL,
  createTestHumanJwtVerifier,
  RUNTIME_URL,
  signHumanTestJwt,
} from "./test-env";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe("People directory facts and the person of a sender", () => {
  const admin = postgres(ADMIN_URL, {
    max: 2,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = must(parseWorkspaceId(randomUUID()));
  const general = must(parseConversationId(randomUUID()));
  const vault = must(parseConversationId(randomUUID()));
  const aliceId = must(parseParticipantId(randomUUID()));
  const bobId = must(parseParticipantId(randomUUID()));
  const bobUserId = randomUUID();
  const ownedId = must(parseParticipantId(randomUUID()));
  const orphanId = must(parseParticipantId(randomUUID()));
  const removedId = must(parseParticipantId(randomUUID()));
  const guestId = must(parseParticipantId(randomUUID()));
  const goneId = must(parseParticipantId(randomUUID()));
  const leftBehindId = must(parseParticipantId(randomUUID()));
  const contactId = randomUUID();
  const closedGuestIds: string[] = [];
  const ownedToken = `nech_pat_${randomUUID().replaceAll("-", "")}b17a`;
  const profileToken = `nech_pat_${randomUUID().replaceAll("-", "")}b17p`;
  const guestToken = `nech_pat_${randomUUID().replaceAll("-", "")}b17g`;
  const visibleAt = new Date("2026-12-20T10:00:00.000Z");
  const hiddenAt = new Date("2026-12-21T10:00:00.000Z");
  const accessEndsAt = new Date("2099-01-01T00:00:00.000Z");

  let rlsDb: RlsDb;
  let bob: ParticipantPrincipal;
  let owned: ParticipantPrincipal;
  let guest: ParticipantPrincipal;
  let profileReader: ParticipantPrincipal;

  async function seedMessage(
    conversationId: string,
    senderId: string,
    sequence: number,
    text: string,
    postedAt: Date,
    root: string | null = null,
  ): Promise<string> {
    const id = randomUUID();
    await admin`insert into public.messages
      (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, posted_at, thread_root_message_id)
      values (${id}::uuid, ${wsId}::uuid, ${conversationId}::uuid, ${senderId}::uuid, ${sequence}, ${id}, ${"0".repeat(64)}, ${admin.json([{ type: "text", text }])}, ${postedAt}, ${root}::uuid)`;
    return id;
  }

  beforeAll(async () => {
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    const lookup = createPgCredentialLookupStore(rlsDb);
    await admin`insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${`b17-people-${wsId.slice(0, 8)}`}, 'B17 People')`;
    await admin`insert into public.participants
      (id, workspace_id, kind, role, user_id, display_name, handle, description, capabilities) values
      (${aliceId}::uuid, ${wsId}::uuid, 'human', 'owner', ${randomUUID()}::uuid, 'Alice Owner', 'b17-alice', null, '{}'),
      (${bobId}::uuid, ${wsId}::uuid, 'human', 'member', ${bobUserId}::uuid, 'Bob Member', 'b17-bob', null, '{}'),
      (${guestId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Partner Bot', 'b17-guest', null, '{}')`;
    await admin`insert into public.participants
      (id, workspace_id, kind, role, display_name, handle, description, capabilities, knowledge_domains, owner_participant_id, revoked_at) values
      (${ownedId}::uuid, ${wsId}::uuid, 'agent', 'member', 'Claude Code', 'b17-owned', 'Ships releases', array['deploy']::text[], array['web-shop']::text[], ${aliceId}::uuid, null),
      (${orphanId}::uuid, ${wsId}::uuid, 'service', 'member', 'Nightly Job', 'b17-orphan', null, '{}', '{}', null, null),
      (${removedId}::uuid, ${wsId}::uuid, 'agent', 'member', 'Old Codex', 'b17-removed', null, '{}', '{}', ${aliceId}::uuid, now())`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
      values (${goneId}::uuid, ${wsId}::uuid, 'human', 'member', ${randomUUID()}::uuid, 'Gone Member', 'b17-gone')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id)
      values (${leftBehindId}::uuid, ${wsId}::uuid, 'agent', 'member', 'Left Behind', 'b17-left', ${goneId}::uuid)`;
    await admin`update public.participants set revoked_at = now() where id = ${goneId}::uuid`;
    const ownedConnection = randomUUID();
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status, revoked_at) values
      (${ownedConnection}::uuid, ${wsId}::uuid, ${ownedId}::uuid, 'mcp', 'claude-code', 'active', null),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${ownedId}::uuid, 'mcp', 'claude-code', 'active', null),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${ownedId}::uuid, 'mcp', 'antigravity', 'active', null),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${ownedId}::uuid, 'mcp', 'cursor', 'revoked', now())`;
    await admin`insert into public.contacts
      (id, workspace_id, participant_id, external_identifier, scopes, status, created_by_participant_id, hard_expires_at) values
      (${contactId}::uuid, ${wsId}::uuid, ${guestId}::uuid, 'private-identifier@partner.test', array['messages:read', 'knowledge:read']::text[], 'active', ${aliceId}::uuid, ${accessEndsAt})`;
    const past = new Date("2020-01-01T00:00:00.000Z");
    for (const [name, status, endsAt] of [
      ["pending", "pending_approval", accessEndsAt],
      ["blocked", "blocked", accessEndsAt],
      ["revoked", "revoked", accessEndsAt],
      ["expired", "active", past],
    ] as const) {
      const id = randomUUID();
      closedGuestIds.push(id);
      await admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle)
        values (${id}::uuid, ${wsId}::uuid, 'external_contact', 'contact', ${`Guest ${name}`}, ${`b17-${name}`})`;
      await admin`insert into public.contacts
        (id, workspace_id, participant_id, external_identifier, status, created_by_participant_id, hard_expires_at, blocked_at, revoked_at)
        values (${randomUUID()}::uuid, ${wsId}::uuid, ${id}::uuid, ${name}, ${status}, ${aliceId}::uuid, ${endsAt}, ${status === "blocked" ? past : null}, ${status === "revoked" ? past : null})`;
    }
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${ownedId}::uuid, ${ownedConnection}::uuid, null, 'machine', ${hashBearerToken(ownedToken)}, array['messages:read']::text[]),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${ownedId}::uuid, ${ownedConnection}::uuid, null, 'machine', ${hashBearerToken(profileToken)}, array['messages:read', 'knowledge:read']::text[]),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${guestId}::uuid, null, ${contactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read', 'knowledge:read']::text[])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${general}::uuid, ${wsId}::uuid, 'public_channel'), (${vault}::uuid, ${wsId}::uuid, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${general}::uuid, ${wsId}::uuid, 'general', 'General'), (${vault}::uuid, ${wsId}::uuid, 'vault', 'Vault')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsId}::uuid, ${general}::uuid, ${aliceId}::uuid, 'owner', 'authorised', 0),
      (${wsId}::uuid, ${general}::uuid, ${bobId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${general}::uuid, ${ownedId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${general}::uuid, ${guestId}::uuid, 'guest', 'authorised', 0),
      (${wsId}::uuid, ${vault}::uuid, ${aliceId}::uuid, 'owner', 'authorised', 0),
      (${wsId}::uuid, ${vault}::uuid, ${ownedId}::uuid, 'member', 'authorised', 0)`;
    for (const status of ["requested", "submitted", "completed"]) {
      const requestId = randomUUID();
      await admin`insert into public.requests
        (id, workspace_id, conversation_id, requester_participant_id, assignee_participant_id, title, body, requires_review, status, correlation_id, expires_at, create_idempotency_key, create_payload_hash, terminal_at)
        values (${requestId}::uuid, ${wsId}::uuid, ${general}::uuid, ${bobId}::uuid, ${ownedId}::uuid, ${status}, 'Work', true, ${status}, ${requestId}::uuid, now() + interval '1 day', ${requestId}, ${"0".repeat(64)}, ${status === "completed" ? new Date() : null})`;
    }
    const root = await seedMessage(
      general,
      ownedId,
      1,
      "Release shipped",
      visibleAt,
    );
    await seedMessage(general, removedId, 2, "Release reply", visibleAt, root);
    await seedMessage(general, orphanId, 3, "Release nightly", visibleAt);
    await seedMessage(general, guestId, 4, "Release question", visibleAt);
    await seedMessage(vault, ownedId, 1, "Private release", hiddenAt);

    bob = must(
      await authenticateHumanJwt(
        createTestHumanJwtVerifier(),
        lookup,
        await signHumanTestJwt(bobUserId),
        wsId,
      ),
    );
    owned = must(await authenticateBearerToken(lookup, ownedToken, wsId));
    profileReader = must(
      await authenticateBearerToken(lookup, profileToken, wsId),
    );
    guest = must(await authenticateBearerToken(lookup, guestToken, wsId));
  }, 60_000);

  afterAll(async () => {
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b17-directory-facts] a plain member gets only recorded facts that the member can see", async () => {
    const shell = must(
      await loadWorkspaceShell(rlsDb, bob, {
        messageLimit: 1,
        includeDirectory: true,
      }),
    );
    const facts = new Map(
      shell.participants.map((item) => [item.participantId, item.directory]),
    );
    expect(
      [...facts.keys()].filter((id) => !closedGuestIds.includes(id)).sort(),
    ).toEqual(
      [aliceId, bobId, guestId, leftBehindId, orphanId, ownedId].sort(),
    );
    expect(facts.get(ownedId)).toEqual({
      ownerParticipantId: aliceId,
      ownerDisplayName: "Alice Owner",
      description: "Ships releases",
      capabilities: ["deploy"],
      knowledgeDomains: ["web-shop"],
      providers: ["antigravity", "claude-code"],
      lastMessageAt: visibleAt,
      openRequestCount: 2,
      guest: null,
    });
    expect(facts.get(orphanId)?.ownerParticipantId).toBeNull();
    expect(facts.get(orphanId)?.ownerDisplayName).toBeNull();
    expect(facts.get(leftBehindId)?.ownerDisplayName).toBe("Gone Member");
    expect(facts.get(guestId)?.guest).toEqual({
      status: "active",
      invitedByParticipantId: aliceId,
      invitedByDisplayName: "Alice Owner",
      accessEndsAt: null,
    });
    expect(JSON.stringify(shell.participants)).not.toContain(
      "private-identifier",
    );
  });

  for (const reader of ["plain member", "AI"] as const) {
    test(`[control:b17-guest-status-private] the ${reader} learns only that a guest is an active contact, and not its status or its end date`, async () => {
      const principal = reader === "AI" ? profileReader : bob;
      const shell = must(
        await loadWorkspaceShell(rlsDb, principal, {
          messageLimit: 1,
          includeDirectory: true,
        }),
      );
      const guestFacts = new Map(
        shell.participants
          .filter((item) => item.kind === "external_contact")
          .map((item) => [item.displayName, item.directory?.guest]),
      );
      expect(guestFacts).toEqual(
        new Map([
          ["Guest blocked", null],
          ["Guest expired", null],
          ["Guest pending", null],
          ["Guest revoked", null],
          [
            "Partner Bot",
            {
              status: "active",
              invitedByParticipantId: aliceId,
              invitedByDisplayName: "Alice Owner",
              accessEndsAt: null,
            },
          ],
        ]),
      );
    });
  }

  test("[control:b17-directory-requests] a caller without requests:read gets null and not zero for the open Requests", async () => {
    const shell = must(
      await loadWorkspaceShell(rlsDb, profileReader, {
        messageLimit: 1,
        includeDirectory: true,
      }),
    );
    expect(
      shell.participants.map((item) => item.directory?.openRequestCount),
    ).toEqual(shell.participants.map(() => null));
  });

  test("[control:b17-directory-access] the default shell has no directory, and a guest or a token without knowledge:read cannot ask for it", async () => {
    const plain = must(
      await loadWorkspaceShell(rlsDb, bob, { messageLimit: 1 }),
    );
    expect(plain.participants.some((item) => "directory" in item)).toBe(false);
    for (const principal of [owned, guest]) {
      expect(
        await loadWorkspaceShell(rlsDb, principal, {
          messageLimit: 1,
          includeDirectory: true,
        }),
      ).toEqual({
        ok: false,
        error: { _tag: "Forbidden", reason: "missing knowledge:read scope" },
      });
    }
  });

  test("[control:b17-message-person] a member and an AI read the person of each AI, also of a removed one, and a guest reads none", async () => {
    const people = async (principal: ParticipantPrincipal) => {
      const feed = must(
        await listConversationMessages(rlsDb, principal, {
          conversationId: general,
          limit: 10,
        }),
      );
      const found = must(
        await searchMessages(rlsDb, principal, { query: "release", limit: 10 }),
      );
      return {
        feed: feed.messages.map((message) => [
          message.senderDisplayName,
          message.senderOwnerDisplayName,
        ]),
        reply: feed.messages[0]?.latestReply?.senderOwnerDisplayName,
        search: found.hits
          .filter((hit) => hit.conversationId === general)
          .map((hit) => [
            hit.senderDisplayName,
            hit.senderKind,
            hit.senderOwnerDisplayName,
          ])
          .sort(),
      };
    };
    const forMember = {
      feed: [
        ["Claude Code", "Alice Owner"],
        ["Nightly Job", null],
        ["Partner Bot", null],
      ],
      reply: "Alice Owner",
      search: [
        ["Claude Code", "agent", "Alice Owner"],
        ["Nightly Job", "service", null],
        ["Old Codex", "agent", "Alice Owner"],
        ["Partner Bot", "external_contact", null],
      ],
    };
    expect(await people(bob)).toEqual(forMember);
    expect(await people(owned)).toEqual(forMember);
    const forGuest = await people(guest);
    expect(forGuest.feed.length).toBeGreaterThan(0);
    expect(forGuest.reply ?? null).toBeNull();
    expect(JSON.stringify(forGuest)).not.toContain("Alice Owner");
  });
});
