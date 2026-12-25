import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerOutbox,
  computeSha256Hex,
  createSecretCipher,
  generateArtefactId,
  generateArtefactVersionId,
  hashBearerToken,
  PARTICIPANT_SCOPES,
  parseConnectionId,
  parseConversationId,
  parseIdempotencyKey,
  parseMessageId,
  parseParticipantId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type ExternalContactPrincipal,
  type HumanPrincipal,
  type MachinePrincipal,
  type ParticipantId,
} from "@nech/auth";
import {
  adminCancelRequest,
  adminUpdateParticipantProfile,
  answerKnowledgeRequest,
  appendMessage,
  appendMessageInTx,
  askKnowledge,
  cancelKnowledgeRequest,
  claimDelivery,
  createHandoff,
  createPgCredentialLookupStore,
  createRequest,
  createRlsDb,
  deleteMessage,
  editMessage,
  expandOutbox,
  findAgents,
  findKnowledgeSources,
  getKnowledgeRequest,
  getParticipant,
  listKnowledgeRequests,
  listRequests,
  loadDeliveryPayload,
  pollInbox,
  publishArtefactVersion,
  renewRequestLease,
  searchMessages,
  setConnectionSecret,
  transitionRequest,
  updateParticipantProfile,
  withRlsTransaction,
  type RlsDb,
} from "@nech/db";
import { REQUEST_ACTION_VALUES } from "@nech/domain";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function makeProfilePatch(input: {
  readonly handle?: string | undefined;
  readonly description?: string | null | undefined;
  readonly capabilities?: readonly string[] | undefined;
  readonly knowledgeDomains?: readonly string[] | undefined;
  readonly expectedRevision?: number | null | undefined;
}) {
  return {
    setHandle: input.handle !== undefined,
    handle: input.handle ?? null,
    setDescription: input.description !== undefined,
    description: input.description ?? null,
    setCapabilities: input.capabilities !== undefined,
    capabilities: input.capabilities ?? null,
    setKnowledgeDomains: input.knowledgeDomains !== undefined,
    knowledgeDomains: input.knowledgeDomains ?? null,
    expectedRevision: input.expectedRevision ?? null,
  };
}

describe("B14 PostgreSQL profiles, handles, SQL inline mentions, pool claims, and Knowledge Requests", () => {
  const admin = postgres(ADMIN_URL, {
    max: 6,
    prepare: false,
    onnotice: () => {},
  });
  const jwtVerifier = createTestHumanJwtVerifier();

  const wsId = must(parseWorkspaceId(randomUUID()));
  const ownerUserId = randomUUID();
  const memberUserId = randomUUID();
  const ownerPartId = must(parseParticipantId(randomUUID()));
  const memberPartId = must(parseParticipantId(randomUUID()));
  const agentAPartId = must(parseParticipantId(randomUUID()));
  const agentBPartId = must(parseParticipantId(randomUUID()));
  const writeOnlyAgentPartId = must(parseParticipantId(randomUUID()));
  const contactPartId = must(parseParticipantId(randomUUID()));
  const formerPartId = must(parseParticipantId(randomUUID()));
  const outsiderPartId = must(parseParticipantId(randomUUID()));

  const connAId = randomUUID();
  const webhookConnAId = must(parseConnectionId(randomUUID()));
  const connBId = randomUUID();
  const connWriteOnlyId = randomUUID();
  const contactId = randomUUID();

  const agentAToken = `nech_pat_${randomUUID().replaceAll("-", "")}aaaa`;
  const agentBToken = `nech_pat_${randomUUID().replaceAll("-", "")}bbbb`;
  const writeOnlyToken = `nech_pat_${randomUUID().replaceAll("-", "")}wwww`;
  const contactToken = `nech_pat_${randomUUID().replaceAll("-", "")}cccc`;

  const mainChannelId = must(parseConversationId(randomUUID()));
  const privateSourceChannelId = must(parseConversationId(randomUUID()));
  const dmConvId = must(parseConversationId(randomUUID()));

  let rlsDb: RlsDb;
  let owner: HumanPrincipal;
  let member: HumanPrincipal;
  let agentA: MachinePrincipal;
  let agentB: MachinePrincipal;
  let writeOnlyAgent: MachinePrincipal;
  let contact: ExternalContactPrincipal;

  beforeAll(async () => {
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 10 });
    const lookup = createPgCredentialLookupStore(rlsDb);

    await admin`insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${`b14-db-${wsId.slice(0, 8)}`}, 'B14 DB Suite')`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice Owner'),
      (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Bob Member'),
      (${agentAPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Agent Alpha'),
      (${agentBPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Agent Beta'),
      (${writeOnlyAgentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Agent WriteOnly'),
      (${contactPartId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Guest Contact'),
      (${formerPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${randomUUID()}::uuid, 'Former Member'),
      (${outsiderPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${randomUUID()}::uuid, 'Outsider Peer')`;
    await admin`update public.participants set owner_participant_id = ${ownerPartId}::uuid where workspace_id = ${wsId}::uuid and id = ${agentAPartId}::uuid`;

    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url) values
      (${connAId}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, 'mcp', 'chatgpt', null),
      (${webhookConnAId}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, 'webhook', 'chatgpt', 'https://hooks.example.test/b14-alpha'),
      (${connBId}::uuid, ${wsId}::uuid, ${agentBPartId}::uuid, 'mcp', 'chatgpt', null),
      (${connWriteOnlyId}::uuid, ${wsId}::uuid, ${writeOnlyAgentPartId}::uuid, 'mcp', 'chatgpt', null)`;

    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${contactId}::uuid, ${wsId}::uuid, ${contactPartId}::uuid, 'b14-guest@external.test', array['messages:read', 'knowledge:read']::text[])`;

    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, ${connAId}::uuid, null, 'machine', ${hashBearerToken(agentAToken)}, ${[...PARTICIPANT_SCOPES]}::text[]),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${agentBPartId}::uuid, ${connBId}::uuid, null, 'machine', ${hashBearerToken(agentBToken)}, ${[...PARTICIPANT_SCOPES]}::text[]),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${writeOnlyAgentPartId}::uuid, ${connWriteOnlyId}::uuid, null, 'machine', ${hashBearerToken(writeOnlyToken)}, array['knowledge:write']::text[]),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${contactPartId}::uuid, null, ${contactId}::uuid, 'external-contact', ${hashBearerToken(contactToken)}, array['messages:read', 'knowledge:read']::text[])`;

    const dmPairKey = [ownerPartId, agentAPartId].sort().join(":");
    await admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values
      (${mainChannelId}::uuid, ${wsId}::uuid, 'public_channel', null),
      (${privateSourceChannelId}::uuid, ${wsId}::uuid, 'private_channel', null),
      (${dmConvId}::uuid, ${wsId}::uuid, 'dm', ${dmPairKey})`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${mainChannelId}::uuid, ${wsId}::uuid, 'general', 'General'),
      (${privateSourceChannelId}::uuid, ${wsId}::uuid, 'vault', 'Vault')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsId}::uuid, ${mainChannelId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
      (${wsId}::uuid, ${mainChannelId}::uuid, ${memberPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${mainChannelId}::uuid, ${agentAPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${mainChannelId}::uuid, ${agentBPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${mainChannelId}::uuid, ${writeOnlyAgentPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${mainChannelId}::uuid, ${contactPartId}::uuid, 'guest', 'authorised', 0),
      (${wsId}::uuid, ${mainChannelId}::uuid, ${formerPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${privateSourceChannelId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
      (${wsId}::uuid, ${privateSourceChannelId}::uuid, ${agentAPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${dmConvId}::uuid, ${ownerPartId}::uuid, 'member', 'authorised', 0),
      (${wsId}::uuid, ${dmConvId}::uuid, ${agentAPartId}::uuid, 'member', 'authorised', 0)`;
    await admin`insert into private.answer_permissions (workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id, granted_by_participant_id) values
      (${wsId}::uuid, ${agentAPartId}::uuid, 'members', ${mainChannelId}::uuid, null, ${ownerPartId}::uuid),
      (${wsId}::uuid, ${agentAPartId}::uuid, 'guest', ${mainChannelId}::uuid, ${contactPartId}::uuid, ${ownerPartId}::uuid)`;

    const [ownerJwt, memberJwt] = await Promise.all([
      signHumanTestJwt(ownerUserId),
      signHumanTestJwt(memberUserId),
    ]);
    const [
      ownerAuth,
      memberAuth,
      agentAAuth,
      agentBAuth,
      writeOnlyAuth,
      contactAuth,
    ] = await Promise.all([
      authenticateHumanJwt(jwtVerifier, lookup, ownerJwt, wsId),
      authenticateHumanJwt(jwtVerifier, lookup, memberJwt, wsId),
      authenticateBearerToken(lookup, agentAToken, wsId),
      authenticateBearerToken(lookup, agentBToken, wsId),
      authenticateBearerToken(lookup, writeOnlyToken, wsId),
      authenticateBearerToken(lookup, contactToken, wsId),
    ]);
    if (
      !ownerAuth.ok ||
      !memberAuth.ok ||
      !agentAAuth.ok ||
      agentAAuth.value.kind !== "machine" ||
      !agentBAuth.ok ||
      agentBAuth.value.kind !== "machine" ||
      !writeOnlyAuth.ok ||
      writeOnlyAuth.value.kind !== "machine" ||
      !contactAuth.ok ||
      contactAuth.value.kind !== "external-contact"
    ) {
      throw new Error("failed to authenticate B14 test fixtures");
    }
    owner = ownerAuth.value;
    member = memberAuth.value;
    agentA = agentAAuth.value;
    agentB = agentBAuth.value;
    writeOnlyAgent = writeOnlyAuth.value;
    contact = contactAuth.value;

    const ring = parseSecretKeyRing({
      NECH_SECRET_KEYS: `b14db:${randomBytes(32).toString("base64")}`,
      NECH_SECRET_ACTIVE_KEY_ID: "b14db",
    });
    if (!ring.ok) {
      throw new Error(ring.error.reason);
    }
    const seededSecret = await setConnectionSecret(
      rlsDb,
      owner,
      createSecretCipher(ring.value),
      {
        connectionId: webhookConnAId,
        purpose: "outbound_sign",
      },
    );
    if (!seededSecret.ok) {
      throw new Error(`setConnectionSecret failed: ${seededSecret.error._tag}`);
    }
  });

  afterAll(async () => {
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b14-scope-parity] SQL private.participant_scopes() matches PARTICIPANT_SCOPES in order and request_transitions_action_check matches all 14 REQUEST_ACTION_VALUES", async () => {
    const scopeRows = await admin<{ readonly scopes: string[] }[]>`
      select private.participant_scopes() as scopes`;
    expect(scopeRows[0]?.scopes).toEqual([...PARTICIPANT_SCOPES]);
    expect(scopeRows[0]?.scopes).toHaveLength(17);

    const checkRows = await admin<{ readonly def: string }[]>`
      select pg_get_constraintdef(c.oid) as def
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      where n.nspname = 'public'
        and t.relname = 'request_transitions'
        and c.conname = 'request_transitions_action_check'`;
    const def = checkRows[0]?.def ?? "";
    const sqlActions = Array.from(
      def.matchAll(/'([a-z_]+)'::text/g),
      (m) => m[1] ?? "",
    ).sort();
    expect(sqlActions).toEqual([...REQUEST_ACTION_VALUES].sort());
    expect(REQUEST_ACTION_VALUES).toHaveLength(14);
  });

  test("[control:b14-profile-handle] [control:b14-profile-discovery-rls] enforces handle derivation, CAS, admin-only agent rename, discovery pagination, and external-contact active co-member isolation", async () => {
    const selfProfile = await getParticipant(rlsDb, owner, ownerPartId);
    expect(selfProfile.ok).toBe(true);
    if (!selfProfile.ok) return;
    expect(selfProfile.value.handle).toBe("alice-owner");

    const humanRename = await updateParticipantProfile(
      rlsDb,
      owner,
      makeProfilePatch({
        handle: "alice-chief",
        description: "Workspace owner",
        capabilities: ["ops", "review"],
        knowledgeDomains: ["architecture"],
        expectedRevision: selfProfile.value.profileRevision,
      }),
    );
    expect(humanRename.ok).toBe(true);
    if (!humanRename.ok) return;
    expect(humanRename.value.handle).toBe("alice-chief");
    expect(humanRename.value.profileRevision).toBe(1);

    const staleCas = await updateParticipantProfile(
      rlsDb,
      owner,
      makeProfilePatch({
        description: "Stale revision",
        expectedRevision: 0,
      }),
    );
    expect(staleCas.ok).toBe(false);
    if (!staleCas.ok) {
      expect(staleCas.error._tag).toBe("Conflict");
    }

    const agentSelfRename = await updateParticipantProfile(
      rlsDb,
      agentA,
      makeProfilePatch({
        handle: "fake-alice",
      }),
    );
    expect(agentSelfRename.ok).toBe(false);
    if (!agentSelfRename.ok) {
      expect(agentSelfRename.error._tag).toBe("Forbidden");
    }

    const adminUpdate = await adminUpdateParticipantProfile(rlsDb, owner, {
      participantId: agentAPartId,
      ...makeProfilePatch({
        handle: "alpha-ops",
        description: "Handles production deployments",
        capabilities: ["deploy", "sql"],
        knowledgeDomains: ["billing", "deployments"],
      }),
    });
    expect(adminUpdate.ok).toBe(true);
    if (!adminUpdate.ok) return;
    expect(adminUpdate.value.handle).toBe("alpha-ops");
    expect(adminUpdate.value.capabilities).toEqual(["deploy", "sql"]);
    expect(adminUpdate.value.knowledgeDomains).toEqual([
      "billing",
      "deployments",
    ]);

    const takenHandle = await adminUpdateParticipantProfile(rlsDb, owner, {
      participantId: agentBPartId,
      ...makeProfilePatch({
        handle: "alpha-ops",
      }),
    });
    expect(takenHandle.ok).toBe(false);
    if (!takenHandle.ok) {
      expect(takenHandle.error._tag).toBe("HandleTaken");
    }

    await adminUpdateParticipantProfile(rlsDb, owner, {
      participantId: agentBPartId,
      ...makeProfilePatch({
        handle: "beta-billing",
        capabilities: ["sql"],
        knowledgeDomains: ["billing"],
      }),
    });

    const foundByCaps = await findAgents(rlsDb, member, {
      capabilities: ["deploy", "sql"],
      query: null,
      kinds: ["agent", "service"],
      limit: 10,
    });
    expect(foundByCaps.ok).toBe(true);
    if (!foundByCaps.ok) return;
    expect(foundByCaps.value.agents.map((a) => a.handle)).toEqual([
      "alpha-ops",
    ]);

    const page1 = await findAgents(rlsDb, member, {
      capabilities: ["sql"],
      query: null,
      kinds: ["agent"],
      limit: 1,
    });
    expect(page1.ok).toBe(true);
    if (!page1.ok) return;
    expect(page1.value.agents.map((a) => a.handle)).toEqual(["alpha-ops"]);
    expect(page1.value.hasMore).toBe(true);
    expect(page1.value.nextCursor).not.toBeNull();

    const page2 = await findAgents(rlsDb, member, {
      capabilities: ["sql"],
      query: null,
      kinds: ["agent"],
      cursor: page1.value.nextCursor ?? undefined,
      limit: 1,
    });
    expect(page2.ok).toBe(true);
    if (!page2.ok) return;
    expect(page2.value.agents.map((a) => a.handle)).toEqual(["beta-billing"]);
    expect(page2.value.hasMore).toBe(false);

    const sources = await findKnowledgeSources(rlsDb, member, {
      domains: ["billing", "unknown-domain"],
      kinds: ["agent"],
      limit: 10,
    });
    expect(sources.ok).toBe(true);
    if (!sources.ok) return;
    expect(sources.value.sources.map((s) => s.handle)).toEqual([
      "alpha-ops",
      "beta-billing",
    ]);
    expect(sources.value.sources[0]?.matchedDomains).toEqual(["billing"]);

    const formerMsg = await admin`
      insert into public.messages (
        workspace_id, conversation_id, sender_participant_id, sequence,
        kind, blocks, idempotency_key, payload_hash
      ) values (
        ${wsId}::uuid, ${mainChannelId}::uuid, ${formerPartId}::uuid, 9001,
        'message', '[{"type":"text","text":"former member hello"}]'::jsonb,
        ${`former-msg-${randomUUID()}`}, '0000000000000000000000000000000000000000000000000000000000000000'
      )`;
    expect(formerMsg).toBeDefined();

    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${mainChannelId}::uuid
         and participant_id = ${formerPartId}::uuid`;

    const contactSeesActive = await getParticipant(rlsDb, contact, ownerPartId);
    expect(contactSeesActive.ok).toBe(true);

    const contactSeesFormer = await getParticipant(
      rlsDb,
      contact,
      formerPartId,
    );
    const contactSeesOutsider = await getParticipant(
      rlsDb,
      contact,
      outsiderPartId,
    );
    const contactSeesUnknown = await getParticipant(
      rlsDb,
      contact,
      must(parseParticipantId(randomUUID())),
    );
    expect(contactSeesFormer).toEqual(contactSeesUnknown);
    expect(contactSeesOutsider).toEqual(contactSeesUnknown);
    expect(contactSeesFormer.ok).toBe(false);
    if (!contactSeesFormer.ok) {
      expect(contactSeesFormer.error._tag).toBe("ParticipantUnavailable");
    }
  });

  test("[control:b14-mention-parser] [control:b14-mention-oracle] [control:b14-mention-echo] parses inline @handle and @[nech:p:<id>] in SQL, enforces zero oracle and 49+2 syntax budget, reconciles edits, and propagates nullable handles", async () => {
    const inlineText = [
      "Hello @alpha-ops and @[nech:p:" + agentBPartId + "]!",
      "Ignore `@bob-member`, ``@bob-member``, and email user@bob-member.com.",
      "```",
      "@bob-member",
      "```",
      "",
      "    @bob-member",
      "",
      "Also @does-not-exist, @outsider-peer, and @[nech:p:" +
        outsiderPartId +
        "].",
    ].join("\n");

    const sendKey = must(parseIdempotencyKey(`m-parse-${randomUUID()}`));
    const sent = await appendMessage(rlsDb, owner, {
      conversationId: mainChannelId,
      idempotencyKey: sendKey,
      blocks: [{ type: "text", text: inlineText }],
    });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect([...sent.value.mentionParticipantIds].sort()).toEqual(
      [agentAPartId, agentBPartId].sort(),
    );

    const replayed = await appendMessage(rlsDb, owner, {
      conversationId: mainChannelId,
      idempotencyKey: sendKey,
      blocks: [{ type: "text", text: inlineText }],
    });
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    expect(replayed.value.replayed).toBe(true);
    expect([...replayed.value.mentionParticipantIds].sort()).toEqual(
      [agentAPartId, agentBPartId].sort(),
    );

    const rawStored = await admin<{ readonly blocks: unknown }[]>`
      select blocks from public.messages where id = ${sent.value.id}::uuid`;
    expect(rawStored[0]?.blocks).toEqual([{ type: "text", text: inlineText }]);

    const oraclePayloads = [
      "Check plain text",
      "Check @nonexistent-handle",
      "Check @outsider-peer",
      `Check @[nech:p:${outsiderPartId}]`,
      "Check @[nech:p:not-a-uuid]",
    ];
    for (const text of oraclePayloads) {
      const res = await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        idempotencyKey: must(parseIdempotencyKey(`oracle-${randomUUID()}`)),
        blocks: [{ type: "text", text }],
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.mentionParticipantIds).toEqual([]);
      }
    }

    const edited = await editMessage(rlsDb, owner, {
      conversationId: mainChannelId,
      messageId: sent.value.id,
      blocks: [{ type: "text", text: "Now ping @alpha-ops and @bob-member" }],
      mentionParticipantIds: [agentAPartId],
      expectedRevision: 0,
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect([...edited.value.mentionParticipantIds].sort()).toEqual(
      [agentAPartId, memberPartId].sort(),
    );

    const sourcesAfterEdit = await admin<
      {
        readonly mentioned_participant_id: string;
        readonly source: string;
      }[]
    >`
      select mentioned_participant_id, source
      from public.message_mentions
      where message_id = ${sent.value.id}::uuid
      order by source asc`;
    const sourceByPart = new Map(
      sourcesAfterEdit.map((r) => [r.mentioned_participant_id, r.source]),
    );
    expect(sourceByPart.get(agentAPartId)).toBe("explicit");
    expect(sourceByPart.get(memberPartId)).toBe("inline");

    const capWs = must(parseWorkspaceId(randomUUID()));
    const capConv = must(parseConversationId(randomUUID()));
    const capUser = randomUUID();
    const capSender = must(parseParticipantId(randomUUID()));
    const extraParts: string[] = [];
    for (let i = 0; i < 51; i += 1) {
      extraParts.push(randomUUID());
    }
    await admin`insert into public.workspaces (id, slug, name)
      values (${capWs}::uuid, ${`b14-cap-${capWs.slice(0, 8)}`}, 'B14 Cap WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
      values (${capSender}::uuid, ${capWs}::uuid, 'human', 'owner', ${capUser}::uuid, 'Cap Owner', 'cap-owner')`;
    for (let i = 0; i < extraParts.length; i += 1) {
      const pid = extraParts[i] ?? "";
      await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
        values (${pid}::uuid, ${capWs}::uuid, 'agent', 'member', null, ${`Bot ${String(i)}`}, ${`bot-${String(i)}`})`;
    }
    await admin`insert into public.conversations (id, workspace_id, kind)
      values (${capConv}::uuid, ${capWs}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${capConv}::uuid, ${capWs}::uuid, 'cap', 'Cap')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${capWs}::uuid, ${capConv}::uuid, ${capSender}::uuid, 'owner')`;
    for (const pid of extraParts) {
      await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values (${capWs}::uuid, ${capConv}::uuid, ${pid}::uuid, 'member')`;
    }
    const lookup = createPgCredentialLookupStore(rlsDb);
    const capAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      await signHumanTestJwt(capUser),
      capWs,
    );
    expect(capAuth.ok).toBe(true);
    if (!capAuth.ok) return;

    const explicit49 = extraParts
      .slice(0, 49)
      .map((id) => must(parseParticipantId(id)));
    const budgetMsg = await appendMessage(rlsDb, capAuth.value, {
      conversationId: capConv,
      idempotencyKey: must(parseIdempotencyKey(`budget-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Overflow @bot-49 and @bot-50" }],
      mentionParticipantIds: explicit49,
    });
    expect(budgetMsg.ok).toBe(true);
    if (!budgetMsg.ok) return;
    expect(budgetMsg.value.mentionParticipantIds).toHaveLength(50);
    expect(budgetMsg.value.mentionParticipantIds).toContain(
      must(parseParticipantId(extraParts[49] ?? "")),
    );
    expect(budgetMsg.value.mentionParticipantIds).not.toContain(
      must(parseParticipantId(extraParts[50] ?? "")),
    );

    const searchRes = await searchMessages(rlsDb, owner, {
      query: "alpha-ops",
      limit: 10,
    });
    expect(searchRes.ok).toBe(true);
    if (searchRes.ok) {
      const hit = searchRes.value.hits.find(
        (h) => h.messageId === sent.value.id,
      );
      expect(hit?.mentions.some((m) => m.handle === "alpha-ops")).toBe(true);
    }

    const inboxRes = await pollInbox(rlsDb, agentA, {
      afterCursor: 0n,
      limit: 20,
      unreadOnly: false,
    });
    expect(inboxRes.ok).toBe(true);
    if (inboxRes.ok) {
      const item = inboxRes.value.items.find(
        (i) => i.message.id === sent.value.id,
      );
      expect(item?.message.mentions.some((m) => m.handle === "alpha-ops")).toBe(
        true,
      );
    }

    const sentOutboxId = sent.value.outboxId;
    expect(sentOutboxId).not.toBeNull();
    if (sentOutboxId !== undefined && sentOutboxId !== null) {
      const workerDb = createRlsDb({
        connectionString:
          process.env.NECH_TEST_WORKER_DB_URL ??
          "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:55322/postgres",
        max: 2,
      });
      try {
        const workerAuth = await authorizeWorkerOutbox(
          createPgCredentialLookupStore(workerDb),
          wsId,
          sentOutboxId,
        );
        expect(workerAuth.ok).toBe(true);
        if (workerAuth.ok) {
          const expanded = await expandOutbox(
            workerDb,
            workerAuth.value,
            sentOutboxId,
          );
          expect(expanded.ok).toBe(true);
          const claimed = await claimDelivery(
            workerDb,
            workerAuth.value,
            sentOutboxId,
          );
          expect(claimed.ok).toBe(true);
          expect(claimed.ok && claimed.value.kind).toBe("claimed");
          if (claimed.ok && claimed.value.kind === "claimed") {
            const deliv = await loadDeliveryPayload(
              workerDb,
              workerAuth.value,
              claimed.value.delivery.deliveryId,
              claimed.value.delivery.leaseToken,
            );
            expect(deliv.ok).toBe(true);
            expect(deliv.ok && deliv.value?.mode === "full").toBe(true);
            if (deliv.ok && deliv.value?.mode === "full") {
              const alphaMention = deliv.value.record.mentions.find(
                (m) => m.participantId === agentAPartId,
              );
              const bobMention = deliv.value.record.mentions.find(
                (m) => m.participantId === memberPartId,
              );
              expect(alphaMention?.handle).toBe("alpha-ops");
              expect(alphaMention?.source).toBe("explicit");
              expect(bobMention?.source).toBe("inline");
            }
          }
        }
      } finally {
        await workerDb.close();
      }
    }

    const handoffCheck = await createHandoff(rlsDb, owner, {
      conversationId: mainChannelId,
      recipientParticipantId: agentAPartId,
      requestId: null,
      title: "M9 migrated handoff core check",
      objective: "Verify append_message_core_with_refs_in_tx",
      summary: "Handoff creation uses new core",
      expectedResult: "Single correlated origin message",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [],
      idempotencyKey: must(parseIdempotencyKey(`m9-ho-${randomUUID()}`)),
    });
    expect(handoffCheck.ok).toBe(true);
  });

  test("[control:b14-pool-create] [control:b14-claim-fencing] [control:b14-pool-lease-expiry] enforces channel-only pools, live create replay, original-epoch claim replay, live-lease fencing, M12a overall expiry precedence, M12b commit-before-error, and M10 adminCancel lease clear", async () => {
    const dmPool = await createRequest(rlsDb, owner, {
      conversationId: dmConvId,
      assigneeParticipantId: null,
      claimable: true,
      requiredCapabilities: [],
      title: "Invalid DM pool",
      body: "Pools are forbidden in DMs",
      input: {},
      requiresReview: false,
      expiresInSeconds: 600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`dm-pool-${randomUUID()}`)),
    });
    expect(dmPool.ok).toBe(false);
    if (!dmPool.ok) {
      expect(dmPool.error._tag).toBe("InvalidInput");
    }

    const poolCreateKey = must(parseIdempotencyKey(`pool-c-${randomUUID()}`));
    const poolCreateInput = {
      conversationId: mainChannelId,
      assigneeParticipantId: null,
      claimable: true,
      requiredCapabilities: ["deploy", "sql"],
      title: "Deploy release",
      body: "Claim with deploy+sql capabilities",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: poolCreateKey,
    };
    const poolCreated = await createRequest(rlsDb, owner, poolCreateInput);
    expect(poolCreated.ok).toBe(true);
    if (!poolCreated.ok) return;
    const reqId = poolCreated.value.request.id;
    expect(poolCreated.value.request.claimable).toBe(true);
    expect(poolCreated.value.request.assigneeParticipantId).toBeNull();

    const originMentions = await admin<{ readonly count: number }[]>`
      select count(*)::integer as count
      from public.message_mentions
      where message_id = ${poolCreated.value.messageId}::uuid`;
    expect(originMentions[0]?.count).toBe(0);

    const claimableList = await listRequests(rlsDb, agentA, {
      role: "claimable",
      matchCapabilities: true,
      limit: 20,
    });
    expect(claimableList.ok).toBe(true);
    if (claimableList.ok) {
      expect(claimableList.value.requests.some((r) => r.id === reqId)).toBe(
        true,
      );
    }

    const agentBMiss = await transitionRequest(rlsDb, agentB, {
      requestId: reqId,
      action: "claim",
      idempotencyKey: must(parseIdempotencyKey(`cap-miss-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseSeconds: 300,
    });
    expect(agentBMiss.ok).toBe(false);
    if (!agentBMiss.ok) {
      expect(agentBMiss.error._tag).toBe("ClaimCapabilityMissing");
    }

    const claim1Key = must(parseIdempotencyKey(`claim-1-${randomUUID()}`));
    const claim1 = await transitionRequest(rlsDb, agentA, {
      requestId: reqId,
      action: "claim",
      idempotencyKey: claim1Key,
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseSeconds: 300,
    });
    expect(claim1.ok && claim1.value._tag === "Transitioned").toBe(true);
    if (!claim1.ok || claim1.value._tag !== "Transitioned") return;
    expect(claim1.value.value.claimedLeaseToken).toBe(1);
    expect(claim1.value.value.request.status).toBe("accepted");
    expect(claim1.value.value.request.assigneeParticipantId).toBe(agentAPartId);

    const createReplayWhileClaimed = await createRequest(
      rlsDb,
      owner,
      poolCreateInput,
    );
    expect(createReplayWhileClaimed.ok).toBe(true);
    if (createReplayWhileClaimed.ok) {
      expect(createReplayWhileClaimed.value.replayed).toBe(true);
      expect(createReplayWhileClaimed.value.request.status).toBe("accepted");
      expect(createReplayWhileClaimed.value.request.assigneeParticipantId).toBe(
        agentAPartId,
      );
      expect(createReplayWhileClaimed.value.request.lease?.token).toBe(1);
    }

    const release1 = await transitionRequest(rlsDb, agentA, {
      requestId: reqId,
      action: "release",
      idempotencyKey: must(parseIdempotencyKey(`rel-1-${randomUUID()}`)),
      note: "Handing back",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseToken: 1,
    });
    expect(release1.ok && release1.value._tag === "Transitioned").toBe(true);
    if (!release1.ok || release1.value._tag !== "Transitioned") return;
    expect(release1.value.value.request.status).toBe("requested");
    expect(release1.value.value.request.assigneeParticipantId).toBeNull();

    const claim2 = await transitionRequest(rlsDb, agentA, {
      requestId: reqId,
      action: "claim",
      idempotencyKey: must(parseIdempotencyKey(`claim-2-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseSeconds: 300,
    });
    expect(claim2.ok && claim2.value._tag === "Transitioned").toBe(true);
    if (!claim2.ok || claim2.value._tag !== "Transitioned") return;
    expect(claim2.value.value.claimedLeaseToken).toBe(2);

    const claim1ReplayAfterEpoch2 = await transitionRequest(rlsDb, agentA, {
      requestId: reqId,
      action: "claim",
      idempotencyKey: claim1Key,
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseSeconds: 300,
    });
    expect(
      claim1ReplayAfterEpoch2.ok &&
        claim1ReplayAfterEpoch2.value._tag === "Transitioned",
    ).toBe(true);
    if (
      claim1ReplayAfterEpoch2.ok &&
      claim1ReplayAfterEpoch2.value._tag === "Transitioned"
    ) {
      expect(claim1ReplayAfterEpoch2.value.value.replayed).toBe(true);
      expect(claim1ReplayAfterEpoch2.value.value.claimedLeaseToken).toBe(1);
      expect(
        claim1ReplayAfterEpoch2.value.value.claimedLeaseExpiresAt,
      ).toBeNull();
    }

    const staleRenew = await renewRequestLease(rlsDb, agentA, {
      requestId: reqId,
      leaseToken: 1,
      leaseSeconds: 300,
    });
    expect(staleRenew.ok).toBe(false);
    if (!staleRenew.ok) {
      expect(staleRenew.error._tag).toBe("ClaimLeaseStale");
    }

    const staleRespond = await transitionRequest(rlsDb, agentA, {
      requestId: reqId,
      action: "respond",
      idempotencyKey: must(parseIdempotencyKey(`stale-resp-${randomUUID()}`)),
      note: null,
      responseText: "Stale epoch answer",
      responseData: {},
      expiresInSeconds: null,
      leaseToken: 1,
    });
    expect(staleRespond.ok).toBe(false);
    if (!staleRespond.ok) {
      expect(staleRespond.error._tag).toBe("ClaimLeaseStale");
    }

    const askInput = await transitionRequest(rlsDb, agentA, {
      requestId: reqId,
      action: "ask_input",
      idempotencyKey: must(parseIdempotencyKey(`pool-ask-${randomUUID()}`)),
      note: "Need target region?",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseToken: 2,
    });
    expect(askInput.ok).toBe(true);

    const respondWhilePaused = await transitionRequest(rlsDb, agentA, {
      requestId: reqId,
      action: "respond",
      idempotencyKey: must(parseIdempotencyKey(`pool-pause-${randomUUID()}`)),
      note: null,
      responseText: "Should be rejected while requester owes input",
      responseData: {},
      expiresInSeconds: null,
      leaseToken: 2,
    });
    expect(respondWhilePaused.ok).toBe(false);
    if (!respondWhilePaused.ok) {
      expect(respondWhilePaused.error._tag).toBe("InvalidTransition");
    }

    const provideInput = await transitionRequest(rlsDb, owner, {
      requestId: reqId,
      action: "provide_input",
      idempotencyKey: must(parseIdempotencyKey(`pool-prov-${randomUUID()}`)),
      note: "eu-west-1",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(provideInput.ok).toBe(true);

    await admin`
      update public.requests
         set claim_lease_expires_at = created_at + interval '1 microsecond'
       where id = ${reqId}::uuid`;

    const m12bClaimReject = await transitionRequest(rlsDb, agentB, {
      requestId: reqId,
      action: "claim",
      idempotencyKey: must(parseIdempotencyKey(`m12b-cap-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseSeconds: 300,
    });
    expect(m12bClaimReject.ok).toBe(false);
    if (!m12bClaimReject.ok) {
      expect(m12bClaimReject.error._tag).toBe("ClaimCapabilityMissing");
    }

    const persistedAfterM12b = await admin<
      {
        readonly status: string;
        readonly assignee_participant_id: string | null;
      }[]
    >`
      select status, assignee_participant_id
      from public.requests
      where id = ${reqId}::uuid`;
    expect(persistedAfterM12b[0]).toEqual({
      status: "requested",
      assignee_participant_id: null,
    });

    const m12aPool = await createRequest(rlsDb, owner, {
      ...poolCreateInput,
      idempotencyKey: must(parseIdempotencyKey(`m12a-c-${randomUUID()}`)),
    });
    expect(m12aPool.ok).toBe(true);
    if (!m12aPool.ok) return;
    const m12aId = m12aPool.value.request.id;
    const m12aClaim = await transitionRequest(rlsDb, agentA, {
      requestId: m12aId,
      action: "claim",
      idempotencyKey: must(parseIdempotencyKey(`m12a-cl-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseSeconds: 300,
    });
    expect(m12aClaim.ok).toBe(true);

    await admin`
      update public.requests
         set claim_lease_expires_at = created_at + interval '1 microsecond',
             expires_at = created_at + interval '2 microseconds'
       where id = ${m12aId}::uuid`;

    const staleAfterBothDue = await transitionRequest(rlsDb, agentA, {
      requestId: m12aId,
      action: "respond",
      idempotencyKey: must(parseIdempotencyKey(`m12a-resp-${randomUUID()}`)),
      note: null,
      responseText: "Late with wrong token",
      responseData: {},
      expiresInSeconds: null,
      leaseToken: 99,
    });
    expect(
      staleAfterBothDue.ok && staleAfterBothDue.value._tag === "Expired",
    ).toBe(true);

    const m12aTransitions = await admin<{ readonly action: string }[]>`
      select action
      from public.request_transitions
      where request_id = ${m12aId}::uuid
      order by seq asc`;
    expect(m12aTransitions.map((t) => t.action)).toEqual([
      "create",
      "claim",
      "expire",
    ]);

    const m10Pool = await createRequest(rlsDb, owner, {
      ...poolCreateInput,
      idempotencyKey: must(parseIdempotencyKey(`m10-c-${randomUUID()}`)),
    });
    expect(m10Pool.ok).toBe(true);
    if (!m10Pool.ok) return;
    await transitionRequest(rlsDb, agentA, {
      requestId: m10Pool.value.request.id,
      action: "claim",
      idempotencyKey: must(parseIdempotencyKey(`m10-cl-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
      leaseSeconds: 300,
    });
    const m10Cancel = await adminCancelRequest(rlsDb, owner, {
      requestId: m10Pool.value.request.id,
      reason: "Admin cancel clears lease",
      idempotencyKey: must(parseIdempotencyKey(`m10-ac-${randomUUID()}`)),
    });
    expect(m10Cancel.ok).toBe(true);
    const m10Row = await admin<
      {
        readonly status: string;
        readonly claim_lease_expires_at: Date | null;
      }[]
    >`
      select status, claim_lease_expires_at
      from public.requests
      where id = ${m10Pool.value.request.id}::uuid`;
    expect(m10Row[0]).toEqual({
      status: "cancelled",
      claim_lease_expires_at: null,
    });
  });

  test("[control:b14-knowledge-scope] [control:b14-knowledge-provenance] [control:b14-knowledge-disclosure] enforces single response, write scope checks, zero-content withheld outcomes, stable asOfAt hash, revoked sources column, and access_lost-first redaction", async () => {
    const vaultMsg = await appendMessage(rlsDb, owner, {
      conversationId: privateSourceChannelId,
      idempotencyKey: must(parseIdempotencyKey(`vault-msg-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Vault secret architectural note" }],
    });
    expect(vaultMsg.ok).toBe(true);
    if (!vaultMsg.ok) return;

    const artBody = new TextEncoder().encode("Clean private spec content");
    const vaultArt = await publishArtefactVersion(rlsDb, owner, {
      conversationId: privateSourceChannelId,
      artefactId: generateArtefactId(),
      versionId: generateArtefactVersionId(),
      isNewArtefact: true,
      requestId: null,
      sourceMessageId: null,
      title: "Vault Spec",
      description: null,
      filename: "vault-spec.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: artBody.byteLength,
      sha256: computeSha256Hex(artBody),
      idempotencyKey: must(parseIdempotencyKey(`vault-art-${randomUUID()}`)),
    });
    expect(vaultArt.ok).toBe(true);
    if (!vaultArt.ok) return;
    await admin`
      update public.artefact_versions
         set scan_status = 'clean',
             scanned_at = now()
       where id = ${vaultArt.value.version.id}::uuid`;

    const asked = await askKnowledge(rlsDb, owner, {
      conversationId: mainChannelId,
      recipientParticipantId: agentAPartId,
      question: "Where is the vault specification documented?",
      purpose: "Audit provenance redaction",
      domains: ["architecture"],
      sourcesRequested: true,
      followUpAllowed: true,
      persistencePreference: "thread",
      expiresInSeconds: 3600,
      idempotencyKey: must(parseIdempotencyKey(`k-ask-${randomUUID()}`)),
    });
    expect(asked.ok).toBe(true);
    if (!asked.ok) return;
    const krId = asked.value.request.id;

    const nonRecipientAnswer = await answerKnowledgeRequest(rlsDb, agentB, {
      knowledgeRequestId: krId,
      outcome: "unknown",
      answer: null,
      note: null,
      sources: [],
      uncertainties: [],
      asOfAt: null,
      idempotencyKey: must(parseIdempotencyKey(`k-nonrec-${randomUUID()}`)),
    });
    expect(nonRecipientAnswer.ok).toBe(false);
    if (!nonRecipientAnswer.ok) {
      expect(nonRecipientAnswer.error._tag).toBe("Forbidden");
    }

    const noReadAsk = await askKnowledge(rlsDb, owner, {
      conversationId: mainChannelId,
      recipientParticipantId: writeOnlyAgentPartId,
      question: "Can write-only cite a message without messages:read?",
      purpose: "Test M2 write scope checks",
      domains: [],
      sourcesRequested: false,
      followUpAllowed: false,
      persistencePreference: "none",
      expiresInSeconds: 3600,
      idempotencyKey: must(parseIdempotencyKey(`k-wo-ask-${randomUUID()}`)),
    });
    expect(noReadAsk.ok).toBe(true);
    if (!noReadAsk.ok) return;

    const missingMsgScope = await answerKnowledgeRequest(
      rlsDb,
      writeOnlyAgent,
      {
        knowledgeRequestId: noReadAsk.value.request.id,
        outcome: "answered",
        answer: "Trying to cite without messages:read",
        note: null,
        sources: [{ kind: "message", messageId: vaultMsg.value.id }],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: must(parseIdempotencyKey(`k-wo-m2-${randomUUID()}`)),
      },
    );
    expect(missingMsgScope.ok).toBe(false);
    if (!missingMsgScope.ok) {
      expect(missingMsgScope.error._tag).toBe("Forbidden");
    }

    const writeOnlyWithheld = await answerKnowledgeRequest(
      rlsDb,
      writeOnlyAgent,
      {
        knowledgeRequestId: noReadAsk.value.request.id,
        outcome: "restricted",
        answer: null,
        note: null,
        sources: [],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: must(parseIdempotencyKey(`k-wo-wh-${randomUUID()}`)),
      },
    );
    expect(
      writeOnlyWithheld.ok && writeOnlyWithheld.value._tag === "Answered",
    ).toBe(true);
    if (!writeOnlyWithheld.ok || writeOnlyWithheld.value._tag !== "Answered") {
      return;
    }
    expect(writeOnlyWithheld.value.value.outcome).toBe("restricted");

    const withheldMsg = await admin<{ readonly blocks: unknown }[]>`
      select blocks from public.messages where id = ${writeOnlyWithheld.value.value.messageId}::uuid`;
    const firstBlock = Array.isArray(withheldMsg[0]?.blocks)
      ? withheldMsg[0]?.blocks[0]
      : undefined;
    expect(firstBlock).toEqual({
      type: "text",
      text: "Knowledge answer: restricted",
    });

    const answerKey = must(parseIdempotencyKey(`k-ans-${randomUUID()}`));
    const answered = await answerKnowledgeRequest(rlsDb, agentA, {
      knowledgeRequestId: krId,
      outcome: "answered",
      answer: "Documented in the Vault spec.",
      note: "Verified directly.",
      sources: [
        { kind: "message", messageId: vaultMsg.value.id },
        {
          kind: "artefact_version",
          artefactVersionId: vaultArt.value.version.id,
        },
        {
          kind: "url",
          url: "https://docs.example.test/vault",
        },
      ],
      uncertainties: ["Subject to next quarterly review"],
      asOfAt: null,
      idempotencyKey: answerKey,
    });
    expect(answered.ok && answered.value._tag === "Answered").toBe(true);
    if (!answered.ok || answered.value._tag !== "Answered") return;
    const originalAsOfAt = answered.value.value.asOfAt;
    expect(originalAsOfAt).not.toBeNull();

    const answerReplay = await answerKnowledgeRequest(rlsDb, agentA, {
      knowledgeRequestId: krId,
      outcome: "answered",
      answer: "Documented in the Vault spec.",
      note: "Verified directly.",
      sources: [
        { kind: "message", messageId: vaultMsg.value.id },
        {
          kind: "artefact_version",
          artefactVersionId: vaultArt.value.version.id,
        },
        {
          kind: "url",
          url: "https://docs.example.test/vault",
        },
      ],
      uncertainties: ["Subject to next quarterly review"],
      asOfAt: null,
      idempotencyKey: answerKey,
    });
    expect(answerReplay.ok && answerReplay.value._tag === "Answered").toBe(
      true,
    );
    if (answerReplay.ok && answerReplay.value._tag === "Answered") {
      expect(answerReplay.value.value.replayed).toBe(true);
      expect(answerReplay.value.value.asOfAt?.toISOString()).toBe(
        originalAsOfAt?.toISOString(),
      );
    }

    const answerConflict = await answerKnowledgeRequest(rlsDb, agentA, {
      knowledgeRequestId: krId,
      outcome: "answered",
      answer: "Mutated answer under same key",
      note: null,
      sources: [],
      uncertainties: [],
      asOfAt: null,
      idempotencyKey: answerKey,
    });
    expect(answerConflict.ok).toBe(false);
    if (!answerConflict.ok) {
      expect(answerConflict.error._tag).toBe("IdempotencyConflict");
    }

    const secondAnswerNewKey = await answerKnowledgeRequest(rlsDb, agentA, {
      knowledgeRequestId: krId,
      outcome: "unknown",
      answer: null,
      note: null,
      sources: [],
      uncertainties: [],
      asOfAt: null,
      idempotencyKey: must(parseIdempotencyKey(`k-ans2-${randomUUID()}`)),
    });
    expect(secondAnswerNewKey.ok).toBe(false);
    if (!secondAnswerNewKey.ok) {
      expect(secondAnswerNewKey.error._tag).toBe("InvalidTransition");
    }

    const ownerView = await getKnowledgeRequest(rlsDb, owner, krId);
    expect(ownerView.ok).toBe(true);
    if (!ownerView.ok) return;
    expect(ownerView.value.response?.sources).toHaveLength(3);
    expect(ownerView.value.response?.sources[0]).toMatchObject({
      index: 0,
      redacted: false,
      kind: "message",
      messageId: vaultMsg.value.id,
      conversationId: privateSourceChannelId,
      senderParticipantId: ownerPartId,
    });
    expect(ownerView.value.response?.sources[1]).toMatchObject({
      index: 1,
      redacted: false,
      kind: "artefact_version",
      artefactId: vaultArt.value.artefact.id,
      artefactVersionId: vaultArt.value.version.id,
      versionNumber: 1,
      conversationId: privateSourceChannelId,
      filename: "vault-spec.txt",
    });
    expect(ownerView.value.response?.sources[2]).toEqual({
      index: 2,
      redacted: false,
      kind: "url",
      url: "https://docs.example.test/vault",
      verified: false,
    });

    const deletedVaultMsg = await deleteMessage(rlsDb, owner, {
      conversationId: privateSourceChannelId,
      messageId: vaultMsg.value.id,
    });
    expect(deletedVaultMsg.ok).toBe(true);
    await admin`
      update public.artefact_versions
         set revoked_at = now(),
             revoked_by_participant_id = ${ownerPartId}::uuid
       where id = ${vaultArt.value.version.id}::uuid`;

    const memberRedactedView = await getKnowledgeRequest(rlsDb, member, krId);
    expect(memberRedactedView.ok).toBe(true);
    if (!memberRedactedView.ok) return;
    expect(memberRedactedView.value.response?.sources).toEqual([
      { index: 0, redacted: true, reason: "access_lost" },
      { index: 1, redacted: true, reason: "access_lost" },
      {
        index: 2,
        redacted: false,
        kind: "url",
        url: "https://docs.example.test/vault",
        verified: false,
      },
    ]);

    const ownerDefectView = await getKnowledgeRequest(rlsDb, owner, krId);
    expect(ownerDefectView.ok).toBe(true);
    if (ownerDefectView.ok) {
      expect(ownerDefectView.value.response?.sources[0]).toEqual({
        index: 0,
        redacted: true,
        reason: "deleted",
      });
      expect(ownerDefectView.value.response?.sources[1]).toEqual({
        index: 1,
        redacted: true,
        reason: "revoked",
      });
    }

    let rawColumnErrorCode: string | null = null;
    await withRlsTransaction(rlsDb, owner, async (tx) => {
      try {
        await tx.execute(
          sql`select sources from public.knowledge_responses where knowledge_request_id = ${krId}::uuid`,
        );
      } catch (err) {
        if (typeof err === "object" && err !== null) {
          if ("code" in err && typeof err.code === "string") {
            rawColumnErrorCode = err.code;
          } else if (
            "cause" in err &&
            typeof err.cause === "object" &&
            err.cause !== null &&
            "code" in err.cause &&
            typeof err.cause.code === "string"
          ) {
            rawColumnErrorCode = err.cause.code;
          }
        }
      }
      return { ok: true, value: undefined };
    });
    expect<string | null>(rawColumnErrorCode).toBe("42501");

    const listed = await listKnowledgeRequests(rlsDb, owner, {
      role: "requester",
      status: "responded",
      limit: 20,
    });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.requests.some((r) => r.id === krId)).toBe(true);
    }

    const openForCancel = await askKnowledge(rlsDb, owner, {
      conversationId: mainChannelId,
      recipientParticipantId: agentAPartId,
      question: "Will cancel this question",
      purpose: "Test cancel idempotency",
      domains: [],
      sourcesRequested: false,
      followUpAllowed: false,
      persistencePreference: "none",
      expiresInSeconds: 3600,
      idempotencyKey: must(parseIdempotencyKey(`k-c-ask-${randomUUID()}`)),
    });
    expect(openForCancel.ok).toBe(true);
    if (!openForCancel.ok) return;
    const c1 = await cancelKnowledgeRequest(
      rlsDb,
      owner,
      openForCancel.value.request.id,
    );
    const c2 = await cancelKnowledgeRequest(
      rlsDb,
      owner,
      openForCancel.value.request.id,
    );
    expect(
      c1.ok &&
        c1.value._tag === "Cancelled" &&
        c2.ok &&
        c2.value._tag === "Cancelled",
    ).toBe(true);
    if (
      c1.ok &&
      c1.value._tag === "Cancelled" &&
      c2.ok &&
      c2.value._tag === "Cancelled"
    ) {
      expect(c1.value.value.replayed).toBe(false);
      expect(c2.value.value.replayed).toBe(true);
      expect(c1.value.value.status).toBe("cancelled");
    }
  });

  test("[control:b14-no-deadlock] concurrent participant inserts, profile renames, pool claims, and knowledge answers commit with 0 PostgreSQL 40P01 deadlocks and 0 handle collisions", async () => {
    const racePool = await createRequest(rlsDb, owner, {
      conversationId: mainChannelId,
      assigneeParticipantId: null,
      claimable: true,
      requiredCapabilities: ["sql"],
      title: "Race pool",
      body: "Concurrent claims",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`race-p-${randomUUID()}`)),
    });
    expect(racePool.ok).toBe(true);
    if (!racePool.ok) return;

    const raceKr = await askKnowledge(rlsDb, owner, {
      conversationId: mainChannelId,
      recipientParticipantId: agentAPartId,
      question: "Concurrent answer vs cancel race",
      purpose: "Deadlock stress",
      domains: [],
      sourcesRequested: false,
      followUpAllowed: false,
      persistencePreference: "none",
      expiresInSeconds: 3600,
      idempotencyKey: must(parseIdempotencyKey(`race-k-${randomUUID()}`)),
    });
    expect(raceKr.ok).toBe(true);
    if (!raceKr.ok) return;

    const results = await Promise.allSettled([
      transitionRequest(rlsDb, agentA, {
        requestId: racePool.value.request.id,
        action: "claim",
        idempotencyKey: must(parseIdempotencyKey(`rc-a-${randomUUID()}`)),
        note: null,
        responseText: null,
        responseData: null,
        expiresInSeconds: null,
        leaseSeconds: 300,
      }),
      transitionRequest(rlsDb, agentB, {
        requestId: racePool.value.request.id,
        action: "claim",
        idempotencyKey: must(parseIdempotencyKey(`rc-b-${randomUUID()}`)),
        note: null,
        responseText: null,
        responseData: null,
        expiresInSeconds: null,
        leaseSeconds: 300,
      }),
      answerKnowledgeRequest(rlsDb, agentA, {
        knowledgeRequestId: raceKr.value.request.id,
        outcome: "answered",
        answer: "Concurrent answer",
        note: null,
        sources: [],
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: must(parseIdempotencyKey(`ra-1-${randomUUID()}`)),
      }),
      cancelKnowledgeRequest(rlsDb, owner, raceKr.value.request.id),
      updateParticipantProfile(
        rlsDb,
        owner,
        makeProfilePatch({
          handle: `alice-r1-${randomUUID().slice(0, 6)}`,
        }),
      ),
      updateParticipantProfile(
        rlsDb,
        member,
        makeProfilePatch({
          handle: `bob-r1-${randomUUID().slice(0, 6)}`,
        }),
      ),
      admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
        values (${randomUUID()}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Clone Bot')`,
      admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
        values (${randomUUID()}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Clone Bot')`,
      admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
        values (${randomUUID()}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Clone Bot')`,
    ]);

    for (const res of results) {
      expect(res.status).toBe("fulfilled");
      if (
        res.status === "fulfilled" &&
        res.value !== null &&
        typeof res.value === "object" &&
        "ok" in res.value &&
        !res.value.ok
      ) {
        const { error } = res.value;
        expect(error._tag).not.toBe("PolicyBudgetExceeded");
        expect(error.reason).not.toContain("40P01");
        expect(error.reason).not.toContain("deadlock");
      }
    }

    const claimSuccesses = results
      .slice(0, 2)
      .filter(
        (r) =>
          r.status === "fulfilled" &&
          r.value !== null &&
          typeof r.value === "object" &&
          "ok" in r.value &&
          r.value.ok === true,
      );
    expect(claimSuccesses).toHaveLength(1);

    const krSuccesses = results
      .slice(2, 4)
      .filter(
        (r) =>
          r.status === "fulfilled" &&
          r.value !== null &&
          typeof r.value === "object" &&
          "ok" in r.value &&
          r.value.ok === true,
      );
    expect(krSuccesses).toHaveLength(1);

    const cloneHandles = await admin<{ readonly handle: string }[]>`
      select handle
      from public.participants
      where workspace_id = ${wsId}::uuid
        and display_name = 'Clone Bot'
      order by handle asc`;
    expect(new Set(cloneHandles.map((r) => r.handle)).size).toBe(3);
  });

  test(
    "F1 regression: handles worst-case 15999-char backtick mention payloads in linear time, rejects unauthenticated/missing-target edits before parsing, and sets statement_timeout and lock_timeout",
    async () => {
      const [agentProfile, bobProfile] = await Promise.all([
        getParticipant(rlsDb, owner, agentAPartId),
        getParticipant(rlsDb, owner, memberPartId),
      ]);
      expect(agentProfile.ok).toBe(true);
      expect(bobProfile.ok).toBe(true);
      if (!agentProfile.ok || !bobProfile.ok) return;
      const alphaHandle = agentProfile.value.handle;
      const bobHandle = bobProfile.value.handle;

      let pathological = "";
      for (let len = 1; pathological.length < 15_900; len += 1) {
        const piece = `${"`".repeat(len)}x`;
        if (pathological.length + piece.length > 15_900) break;
        pathological += piece;
      }
      const alternating = "`a".repeat(3_950);
      const payloadText = `${alternating} @${alphaHandle} \`@${bobHandle}\``;
      expect(payloadText.length).toBeLessThanOrEqual(16_000);

      const startAppend = performance.now();
      const appended = await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        idempotencyKey: must(parseIdempotencyKey(`f1-dos-${randomUUID()}`)),
        blocks: [
          { type: "text", text: payloadText },
          { type: "text", text: `${pathological} @${alphaHandle}` },
          { type: "text", text: payloadText },
          { type: "text", text: pathological },
          { type: "text", text: payloadText },
          { type: "text", text: pathological },
        ],
      });
      const appendMs = performance.now() - startAppend;
      expect(appended.ok).toBe(true);
      expect(appendMs).toBeLessThan(500);
      if (appended.ok) {
        expect(appended.value.mentionParticipantIds).toEqual([agentAPartId]);
      }

      const startBadEdit = performance.now();
      const missingEdit = await editMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        messageId: must(parseMessageId(randomUUID())),
        blocks: [
          { type: "text", text: payloadText },
          { type: "text", text: payloadText },
        ],
      });
      const editMs = performance.now() - startBadEdit;
      expect(missingEdit.ok).toBe(false);
      expect(editMs).toBeLessThan(250);
      if (!missingEdit.ok) {
        expect(missingEdit.error._tag).toBe("MessageUnavailable");
      }

      const timeouts = await withRlsTransaction(rlsDb, owner, async (tx) => {
        const res = await appendMessageInTx(tx, owner, {
          conversationId: mainChannelId,
          idempotencyKey: must(parseIdempotencyKey(`f1-to-${randomUUID()}`)),
          blocks: [{ type: "text", text: "timeout probe" }],
        });
        expect(res.ok).toBe(true);
        const rows = await tx.execute(
          sql`select current_setting('statement_timeout') as st, current_setting('lock_timeout') as lt`,
        );
        const first = rows[0];
        const st =
          typeof first === "object" && first !== null && "st" in first
            ? String(first.st)
            : "";
        const lt =
          typeof first === "object" && first !== null && "lt" in first
            ? String(first.lt)
            : "";
        return { ok: true as const, value: { st, lt } };
      });
      expect(timeouts.ok).toBe(true);
      if (timeouts.ok) {
        expect(timeouts.value.st).toBe("5s");
        expect(timeouts.value.lt).toBe("2s");
      }
    },
    { timeout: 5_000 },
  );

  test(
    "F4 regression: skips code blocks in lists, blockquotes, and after headings/thematic breaks, and handles tabs, escapes, URLs, and adjacent ID tokens in linear time",
    async () => {
      const [agentProfile, bobProfile] = await Promise.all([
        getParticipant(rlsDb, owner, agentAPartId),
        getParticipant(rlsDb, owner, memberPartId),
      ]);
      expect(agentProfile.ok).toBe(true);
      expect(bobProfile.ok).toBe(true);
      if (!agentProfile.ok || !bobProfile.ok) return;
      const alphaHandle = agentProfile.value.handle;
      const bobHandle = bobProfile.value.handle;

      const cases: readonly {
        readonly name: string;
        readonly text: string;
        readonly expectedIds: readonly ParticipantId[];
      }[] = [
        {
          name: "fenced code block inside unordered list",
          text: `- \`\`\`\n  @${bobHandle}\n  \`\`\``,
          expectedIds: [],
        },
        {
          name: "fenced code block inside ordered list",
          text: `1. \`\`\`\n   @${bobHandle}\n   \`\`\``,
          expectedIds: [],
        },
        {
          name: "indented code block inside list item",
          text: `- intro\n\n      @${bobHandle}`,
          expectedIds: [],
        },
        {
          name: "fenced code block inside blockquote",
          text: `> \`\`\`\n> @${bobHandle}\n> \`\`\``,
          expectedIds: [],
        },
        {
          name: "indented code block inside blockquote",
          text: `>     @${bobHandle}`,
          expectedIds: [],
        },
        {
          name: "nested blockquote and list fenced code block",
          text: `> - \`\`\`\n>   @${bobHandle}\n>   \`\`\`\n> @${bobHandle}`,
          expectedIds: [memberPartId],
        },
        {
          name: "indented code block directly after ATX heading",
          text: `# Title @${alphaHandle}\n    @${bobHandle}`,
          expectedIds: [agentAPartId],
        },
        {
          name: "indented code block directly after thematic break",
          text: `---\n    @${bobHandle}`,
          expectedIds: [],
        },
        {
          name: "closing fence followed by tab closes fence",
          text: `\`\`\`\n@${bobHandle}\n\`\`\`\t\n@${alphaHandle}`,
          expectedIds: [agentAPartId],
        },
        {
          name: "adjacent ID tokens both resolve",
          text: `@[nech:p:${agentAPartId}]@[nech:p:${memberPartId}]`,
          expectedIds: [agentAPartId, memberPartId],
        },
        {
          name: "backslash-escaped mention is ignored while double-backslash mention resolves",
          text: `\\@${bobHandle} \\\\@${alphaHandle}`,
          expectedIds: [agentAPartId],
        },
        {
          name: "escaped backtick does not open a code span",
          text: `\\\` @${alphaHandle} \\\``,
          expectedIds: [agentAPartId],
        },
        {
          name: "URL path, autolink, and markdown link target do not create mentions",
          text: `See https://example.com/@${bobHandle} <https://example.com/@${bobHandle}> [profile](https://example.com/@${bobHandle}) and @${alphaHandle}`,
          expectedIds: [agentAPartId],
        },
      ];

      for (const vector of cases) {
        const res = await appendMessage(rlsDb, owner, {
          conversationId: mainChannelId,
          idempotencyKey: must(parseIdempotencyKey(`f4-${randomUUID()}`)),
          blocks: [{ type: "text", text: vector.text }],
        });
        expect(res.ok, vector.name).toBe(true);
        if (res.ok) {
          expect(
            [...res.value.mentionParticipantIds].sort(),
            vector.name,
          ).toEqual([...vector.expectedIds].sort());
        }
      }

      const startStress = performance.now();
      const stressRes = await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        idempotencyKey: must(parseIdempotencyKey(`f4-stress-${randomUUID()}`)),
        blocks: [
          { type: "text", text: `${"> ".repeat(3_900)}@${alphaHandle}` },
          { type: "text", text: `${"- ".repeat(3_900)}@${alphaHandle}` },
          { type: "text", text: `${"\\`".repeat(3_900)} @${alphaHandle}` },
        ],
      });
      const stressMs = performance.now() - startStress;
      expect(stressRes.ok).toBe(true);
      expect(stressMs).toBeLessThan(500);
      if (stressRes.ok) {
        expect(stressRes.value.mentionParticipantIds).toEqual([agentAPartId]);
      }
    },
    { timeout: 10_000 },
  );

  test(
    "D1 regression: computes tab indentation in linear time across 4x15999-tab payloads, list gaps, and blockquotes",
    async () => {
      const agentProfile = await getParticipant(rlsDb, owner, agentAPartId);
      expect(agentProfile.ok).toBe(true);
      if (!agentProfile.ok) return;
      const alphaHandle = agentProfile.value.handle;

      const tabBlock = `${"\t".repeat(15_950)}@${alphaHandle}`;
      const listTabBlock = `-${"\t".repeat(15_950)}@${alphaHandle}`;
      const bqTabBlock = `>${"\t".repeat(15_950)}@${alphaHandle}`;

      const startAppend = performance.now();
      const appended = await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        idempotencyKey: must(parseIdempotencyKey(`d1-tabs-${randomUUID()}`)),
        blocks: [
          { type: "text", text: tabBlock },
          { type: "text", text: tabBlock },
          { type: "text", text: listTabBlock },
          { type: "text", text: bqTabBlock },
        ],
      });
      const appendMs = performance.now() - startAppend;
      expect(appended.ok).toBe(true);
      expect(appendMs).toBeLessThan(500);
      if (!appended.ok) return;
      expect(appended.value.mentionParticipantIds).toEqual([]);

      const startEdit = performance.now();
      const edited = await editMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        messageId: appended.value.id,
        blocks: [
          { type: "text", text: tabBlock },
          { type: "text", text: listTabBlock },
          { type: "text", text: bqTabBlock },
          { type: "text", text: `ok @${alphaHandle}` },
        ],
      });
      const editMs = performance.now() - startEdit;
      expect(edited.ok).toBe(true);
      expect(editMs).toBeLessThan(500);
      if (edited.ok) {
        expect(edited.value.mentionParticipantIds).toEqual([agentAPartId]);
      }
    },
    { timeout: 10_000 },
  );

  test("D2 regression: code lines starting with > or >>> do not close fenced code blocks", async () => {
    const [agentProfile, bobProfile] = await Promise.all([
      getParticipant(rlsDb, owner, agentAPartId),
      getParticipant(rlsDb, owner, memberPartId),
    ]);
    expect(agentProfile.ok).toBe(true);
    expect(bobProfile.ok).toBe(true);
    if (!agentProfile.ok || !bobProfile.ok) return;
    const alphaHandle = agentProfile.value.handle;
    const bobHandle = bobProfile.value.handle;

    const cases: readonly {
      readonly name: string;
      readonly text: string;
      readonly expectedIds: readonly ParticipantId[];
    }[] = [
      {
        name: "list fence with > npm test line",
        text: `- Run:\n  \`\`\`\n  > npm test\n  @${bobHandle}\n  \`\`\``,
        expectedIds: [],
      },
      {
        name: "ordered list fence with Python REPL >>> lines",
        text: `1. \`\`\`\n   >>> print("hi")\n   @${bobHandle}\n   @${alphaHandle}\n   \`\`\``,
        expectedIds: [],
      },
      {
        name: "top-level fence containing > ```",
        text: `\`\`\`\n> \`\`\`\n@${bobHandle}\n\`\`\``,
        expectedIds: [],
      },
      {
        name: "real mention after list fence containing > ```",
        text: `- \`\`\`\n  > \`\`\`\n  @${bobHandle}\n  \`\`\`\n@${alphaHandle}`,
        expectedIds: [agentAPartId],
      },
      {
        name: "blockquote fence containing extra > ```",
        text: `> \`\`\`\n> > \`\`\`\n> @${bobHandle}\n> \`\`\`\n@${alphaHandle}`,
        expectedIds: [agentAPartId],
      },
      {
        name: "blockquote list fence containing > npm test",
        text: `> - \`\`\`\n>   > npm test\n>   @${bobHandle}\n>   \`\`\`\n> @${alphaHandle}`,
        expectedIds: [agentAPartId],
      },
      {
        name: "unclosed blockquote fence still closes when blockquote ends",
        text: `> \`\`\`\n> @${bobHandle}\n@${alphaHandle}`,
        expectedIds: [agentAPartId],
      },
      {
        name: "unclosed list fence still closes when list item ends",
        text: `- \`\`\`\n  @${bobHandle}\n- @${alphaHandle}`,
        expectedIds: [agentAPartId],
      },
    ];

    for (const vector of cases) {
      const res = await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        idempotencyKey: must(parseIdempotencyKey(`d2-${randomUUID()}`)),
        blocks: [{ type: "text", text: vector.text }],
      });
      expect(res.ok, vector.name).toBe(true);
      if (res.ok) {
        expect(
          [...res.value.mentionParticipantIds].sort(),
          vector.name,
        ).toEqual([...vector.expectedIds].sort());
      }
    }
  });
});
