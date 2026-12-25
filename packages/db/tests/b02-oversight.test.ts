import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  computePkceS256Challenge,
  generateStreamTicket,
  parseArtefactId,
  parseConnectionId,
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  parseWorkspaceId,
  type Result,
} from "@nech/auth";
import {
  adminUpdateParticipantProfile,
  consumeStreamTicket,
  createConnection,
  createOversightStore,
  createPgCredentialLookupStore,
  createRlsDb,
  exchangeCode,
  getWorkspaceConnection,
  issueCode,
  issueCredential,
  issueStreamTicketInTx,
  listConnectionCredentials,
  listOversightConversationsInTx,
  listSigningSecrets,
  listWorkspaceConnections,
  openOversightConversation,
  openOversightConversationInTx,
  registerOAuthClient,
  revokeConnection,
  revokeCredential,
  verifyRealtimeAccess,
  withRlsTransaction,
} from "@nech/db";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { parseUuidArray } from "../src/rls";
import { withMigrationDatabase } from "./support/temp-db";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function must<T>(result: Result<T, unknown>): T {
  if (!result.ok) {
    throw new Error(`unexpected failure: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

describe("B02 Agent Ownership, Agent Oversight, and member MCP OAuth SQL", () => {
  test("[control:ov-sql-mig21] Migration 21 backfills agent ownership cleanly and supports idempotent double-apply", async () => {
    await withMigrationDatabase(async (db, _name, files, apply) => {
      expect(files).toHaveLength(45);
      const mig21Index = files.indexOf("20261222000100_agent_oversight.sql");
      expect(mig21Index).toBe(20);
      const mig21 = files[mig21Index];
      if (mig21 === undefined) return;

      for (const file of files.slice(0, mig21Index)) {
        await apply(file);
      }

      const wsId = randomUUID();
      const humanA = randomUUID();
      const humanB = randomUUID();
      const agentOAuth = randomUUID();
      const agentCreated = randomUUID();
      const agentLegacy = randomUUID();
      const connOAuth = randomUUID();
      const connCreated = randomUUID();
      const oauthClient = randomUUID();

      await db`insert into public.workspaces (id, slug, name) values (${wsId}, ${"mig21-" + wsId.slice(0, 8)}, 'Mig21 Workspace')`;
      await db`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${humanA}, ${wsId}, 'human', 'owner', ${randomUUID()}, 'Human A'),
        (${humanB}, ${wsId}, 'human', 'admin', ${randomUUID()}, 'Human B'),
        (${agentOAuth}, ${wsId}, 'agent', 'member', null, 'Agent OAuth'),
        (${agentCreated}, ${wsId}, 'agent', 'member', null, 'Agent Created'),
        (${agentLegacy}, ${wsId}, 'agent', 'member', null, 'Agent Legacy')`;
      await db`insert into public.connections (id, workspace_id, participant_id, transport, provider, created_by_participant_id) values
        (${connOAuth}, ${wsId}, ${agentOAuth}, 'mcp', 'chatgpt', ${humanA}),
        (${connCreated}, ${wsId}, ${agentCreated}, 'mcp', 'chatgpt', ${humanA})`;
      await db`insert into private.oauth_clients (id, client_name, redirect_uris, grant_types, response_types, token_endpoint_auth_method, scopes) values
        (${oauthClient}, 'Backfill Client', array['https://client.example/cb'], array['authorization_code'], array['code'], 'none', array['messages:read'])`;
      await db`insert into private.oauth_authorization_codes (
        code_hash, workspace_id, connection_id, client_id, approved_by_participant_id,
        redirect_uri, resource, code_challenge, scopes, expires_at
      ) values (
        ${"a".repeat(64)}, ${wsId}, ${connOAuth}, ${oauthClient}, ${humanB},
        'https://client.example/cb', 'https://api.nech.test/mcp', ${"b".repeat(43)},
        array['messages:read'], now() + interval '30 seconds'
      )`;

      await apply(mig21);
      await apply(mig21);

      const owners = await db<
        { readonly id: string; readonly owner_participant_id: string | null }[]
      >`
        select id::text as id, owner_participant_id::text as owner_participant_id
        from public.participants
        where workspace_id = ${wsId}::uuid
          and kind = 'agent'
        order by display_name asc`;
      const byId = new Map(
        owners.map((row) => [row.id, row.owner_participant_id]),
      );
      expect(byId.get(agentOAuth)).toBe(humanB);
      expect(byId.get(agentCreated)).toBe(humanA);
      expect(byId.get(agentLegacy)).toBeNull();
    });
  }, 60_000);

  test("[control:b02-oversight-sql-restore] [control:ov-kind-and-tx-db] [control:ov-cross-ws-db] failed oversight probes write zero receipts or audits, restore nech.principal_kind, and concurrent opens deduplicate under Read-Only Lock", async () => {
    const admin = postgres(ADMIN_URL, {
      max: 8,
      prepare: false,
      onnotice: () => {},
    });
    const rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    const lookup = createPgCredentialLookupStore(rlsDb);
    const verifier = createTestHumanJwtVerifier();

    const wsA = must(parseWorkspaceId(randomUUID()));
    const wsB = must(parseWorkspaceId(randomUUID()));
    const ownerUserA = randomUUID();
    const memberUserA = randomUUID();
    const ownerUserB = randomUUID();
    const ownerPartA = must(parseParticipantId(randomUUID()));
    const memberPartA = must(parseParticipantId(randomUUID()));
    const peerAgentA = must(parseParticipantId(randomUUID()));
    const ownerPartB = must(parseParticipantId(randomUUID()));
    const foreignConv = must(parseConversationId(randomUUID()));
    const memberConv = must(parseConversationId(randomUUID()));
    const agentDm = must(parseConversationId(randomUUID()));

    try {
      await admin`insert into public.workspaces (id, slug, name) values
        (${wsA}, ${"b02-a-" + wsA.slice(0, 8)}, 'B02 A'),
        (${wsB}, ${"b02-b-" + wsB.slice(0, 8)}, 'B02 B')`;
      await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${ownerPartA}, ${wsA}, 'human', 'owner', ${ownerUserA}, 'Owner A'),
        (${memberPartA}, ${wsA}, 'human', 'member', ${memberUserA}, 'Member A'),
        (${peerAgentA}, ${wsA}, 'agent', 'member', null, 'Peer Agent'),
        (${ownerPartB}, ${wsB}, 'human', 'owner', ${ownerUserB}, 'Owner B')`;

      const ownerA = must(
        await authenticateHumanJwt(
          verifier,
          lookup,
          await signHumanTestJwt(ownerUserA),
          wsA,
        ),
      );
      const memberA = must(
        await authenticateHumanJwt(
          verifier,
          lookup,
          await signHumanTestJwt(memberUserA),
          wsA,
        ),
      );
      const ownerB = must(
        await authenticateHumanJwt(
          verifier,
          lookup,
          await signHumanTestJwt(ownerUserB),
          wsB,
        ),
      );

      const memberConn = must(
        await createConnection(rlsDb, memberA, {
          participant: {
            mode: "create",
            displayName: "Member Bot",
            participantKind: "agent",
          },
          transport: "mcp",
          provider: "chatgpt",
        }),
      );
      expect(memberConn.ownerParticipantId).toBe(memberA.participantId);

      const ownedAgentId = memberConn.participantId;
      const pairKey = [ownedAgentId, peerAgentA].sort().join(":");
      await admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values
        (${agentDm}, ${wsA}, 'dm', ${pairKey}),
        (${memberConv}, ${wsA}, 'private_channel', null),
        (${foreignConv}, ${wsB}, 'private_channel', null)`;
      await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
        (${memberConv}, ${wsA}, ${"mem-" + wsA.slice(0, 8)}, 'Member Room'),
        (${foreignConv}, ${wsB}, ${"for-" + wsB.slice(0, 8)}, 'Foreign Room')`;
      await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsA}, ${agentDm}, ${ownedAgentId}, 'member'),
        (${wsA}, ${agentDm}, ${peerAgentA}, 'member'),
        (${wsA}, ${memberConv}, ${memberPartA}, 'owner'),
        (${wsA}, ${memberConv}, ${ownedAgentId}, 'member'),
        (${wsB}, ${foreignConv}, ${ownerPartB}, 'owner')`;

      const dmMsgId = must(parseMessageId(randomUUID()));
      await admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, search_vector, search_vector_overflow) values
        (${dmMsgId}, ${wsA}, ${agentDm}, ${ownedAgentId}, 1, 'dm-m1', ${"a".repeat(64)}, '[{"type":"text","text":"oversight needle alpha"}]'::jsonb, to_tsvector('english', 'oversight needle alpha'), '{}'::tsvector[])`;
      await admin`update public.conversations set last_sequence = 1 where id = ${agentDm}::uuid`;

      const artId = must(parseArtefactId(randomUUID()));
      const artVerId = randomUUID();
      await admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, restricted_to_participant_id) values
        (${artId}, ${wsA}, ${agentDm}, ${ownedAgentId}, 'Shared Spec', 1, null)`;
      await admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash) values
        (${artVerId}, ${wsA}, ${agentDm}, ${artId}, 1, ${ownedAgentId}, 'spec.txt', 'text/plain', 'text/plain', 12, ${"c".repeat(64)}, 'artefacts', ${`${wsA}/${artId}/${artVerId}`}, 'clean', now(), 'av-1', ${"d".repeat(64)})`;

      const restoreProbe = must(
        await withRlsTransaction(rlsDb, ownerA, async (tx) => {
          const nonOwned = await openOversightConversationInTx(
            tx,
            ownerA,
            agentDm,
          );
          const foreign = await openOversightConversationInTx(
            tx,
            ownerA,
            foreignConv,
          );
          const kindRows = await tx.execute(
            sql`select current_setting('nech.principal_kind', true) as kind`,
          );
          const firstRow = kindRows[0];
          const kind = isRecord(firstRow) ? firstRow.kind : undefined;
          return {
            ok: true as const,
            value: { nonOwned, foreign, kind },
          };
        }),
      );
      expect(restoreProbe.nonOwned.ok).toBe(false);
      if (!restoreProbe.nonOwned.ok) {
        expect(restoreProbe.nonOwned.error._tag).toBe(
          "ConversationUnavailable",
        );
      }
      expect(restoreProbe.foreign.ok).toBe(false);
      if (!restoreProbe.foreign.ok) {
        expect(restoreProbe.foreign.error._tag).toBe("ConversationUnavailable");
      }
      expect(restoreProbe.kind).toBe("human");

      const crossWorkspaceProbe = await openOversightConversation(
        rlsDb,
        ownerB,
        agentDm,
      );
      expect(crossWorkspaceProbe.ok).toBe(false);
      if (!crossWorkspaceProbe.ok) {
        expect(crossWorkspaceProbe.error._tag).toBe("ConversationUnavailable");
      }

      const [zeroReceipts] = await admin<{ count: number }[]>`
        select count(*)::int as count from private.oversight_read_receipts where workspace_id = ${wsA}::uuid`;
      const [zeroAudits] = await admin<{ count: number }[]>`
        select count(*)::int as count from public.audit_events
        where workspace_id = ${wsA}::uuid and event_type like 'oversight.%'`;
      expect(zeroReceipts?.count).toBe(0);
      expect(zeroAudits?.count).toBe(0);

      const store = createOversightStore(rlsDb);
      const memberRead = must(
        await store.openConversation(memberA, memberConv),
      );
      expect(memberRead.conversation.accessScope).toBe("member");
      const [auditsAfterMemberRead] = await admin<{ count: number }[]>`
        select count(*)::int as count from public.audit_events
        where workspace_id = ${wsA}::uuid and event_type = 'oversight.conversation_viewed'`;
      expect(auditsAfterMemberRead?.count).toBe(0);

      const concurrentOpens = await Promise.all(
        Array.from({ length: 8 }, () =>
          openOversightConversation(rlsDb, memberA, agentDm),
        ),
      );
      for (const opened of concurrentOpens) {
        expect(opened.ok).toBe(true);
      }
      const [dedupAudits] = await admin<{ count: number }[]>`
        select count(*)::int as count from public.audit_events
        where workspace_id = ${wsA}::uuid
          and event_type = 'oversight.conversation_viewed'
          and actor_participant_id = ${memberPartA}::uuid`;
      expect(dedupAudits?.count).toBe(1);

      const kindAfterSuccess = must(
        await withRlsTransaction(rlsDb, memberA, async (tx) => {
          const listed = await listOversightConversationsInTx(tx, memberA, {
            kind: "dm",
            includeMemberConversations: false,
            limit: 15,
          });
          const kindRows = await tx.execute(
            sql`select current_setting('nech.principal_kind', true) as kind`,
          );
          const firstRow = kindRows[0];
          return {
            ok: true as const,
            value: {
              listed,
              kind: isRecord(firstRow) ? firstRow.kind : undefined,
            },
          };
        }),
      );
      expect(kindAfterSuccess.listed.ok).toBe(true);
      if (kindAfterSuccess.listed.ok) {
        expect(kindAfterSuccess.listed.value.conversations).toHaveLength(1);
      }
      expect(kindAfterSuccess.kind).toBe("human");

      await admin`update public.workspaces
        set deletion_scheduled_at = date_trunc('second', now()),
            deletion_due_at = date_trunc('second', now()) + interval '7 days',
            deletion_requested_by_participant_id = ${ownerPartA}::uuid
        where id = ${wsA}::uuid`;

      const lockedMsgs = must(
        await store.listMessages(memberA, {
          conversationId: agentDm,
          limit: 20,
        }),
      );
      expect(lockedMsgs.accessScope).toBe("agent_owner");
      expect(lockedMsgs.messages).toHaveLength(1);

      const lockedEntities = must(
        await store.listEntities(memberA, {
          conversationId: agentDm,
          limit: 20,
        }),
      );
      expect(lockedEntities.artefacts).toHaveLength(1);

      const lockedSearch = must(
        await store.searchMessages(memberA, { query: "needle", limit: 10 }),
      );
      expect(lockedSearch.hits).toHaveLength(1);

      const lockedDownload = must(
        await store.resolveDownload(memberA, { artefactId: artId }),
      );
      expect(lockedDownload.filename).toBe("spec.txt");

      await admin`update private.oversight_read_receipts
        set last_audited_at = now() - interval '16 minutes'
        where workspace_id = ${wsA}::uuid
          and viewer_participant_id = ${memberPartA}::uuid
          and conversation_id = ${agentDm}::uuid`;
      const postWindowConcurrentOpens = await Promise.all([
        openOversightConversation(rlsDb, memberA, agentDm),
        openOversightConversation(rlsDb, memberA, agentDm),
        openOversightConversation(rlsDb, memberA, agentDm),
        openOversightConversation(rlsDb, memberA, agentDm),
      ]);
      for (const opened of postWindowConcurrentOpens) {
        expect(opened.ok).toBe(true);
      }
      const [postWindowAudits] = await admin<{ count: number }[]>`
        select count(*)::int as count from public.audit_events
        where workspace_id = ${wsA}::uuid
          and event_type = 'oversight.conversation_viewed'
          and actor_participant_id = ${memberPartA}::uuid`;
      expect(postWindowAudits?.count).toBe(2);

      expect(parseUuidArray(["not-a-uuid"])).toBeUndefined();
      expect(parseUuidArray("{not-a-uuid}")).toBeUndefined();
      expect(parseUuidArray(`{${agentDm}}`)).toEqual([agentDm]);

      const realtimeBefore = must(
        await verifyRealtimeAccess(rlsDb, memberA, [agentDm], undefined, {
          includeOversight: true,
        }),
      );
      expect(realtimeBefore.active).toBe(true);
      expect(realtimeBefore.oversightAllowed?.has(agentDm)).toBe(true);

      await admin`update public.workspaces
        set deletion_scheduled_at = null,
            deletion_due_at = null,
            deletion_requested_by_participant_id = null
        where id = ${wsA}::uuid`;

      const transferred = must(
        await adminUpdateParticipantProfile(rlsDb, ownerA, {
          participantId: ownedAgentId,
          setHandle: false,
          handle: null,
          setDescription: false,
          description: null,
          setCapabilities: false,
          capabilities: null,
          setKnowledgeDomains: false,
          knowledgeDomains: null,
          expectedRevision: null,
          setOwnerParticipantId: true,
          ownerParticipantId: ownerPartA,
        }),
      );
      expect(transferred.ownerParticipantId).toBe(ownerPartA);

      const realtimeAfter = must(
        await verifyRealtimeAccess(rlsDb, memberA, [agentDm], undefined, {
          includeOversight: true,
        }),
      );
      expect(realtimeAfter.oversightAllowed?.has(agentDm)).toBe(false);

      const newOwnerRead = await openOversightConversation(
        rlsDb,
        ownerA,
        agentDm,
      );
      expect(newOwnerRead.ok).toBe(true);

      const oldOwnerRead = await openOversightConversation(
        rlsDb,
        memberA,
        agentDm,
      );
      expect(oldOwnerRead.ok).toBe(false);

      const ticket = generateStreamTicket();
      const issuedTicket = must(
        await withRlsTransaction(rlsDb, ownerA, (tx) =>
          issueStreamTicketInTx(tx, {
            tokenHash: ticket.tokenHash,
            conversationId: null,
            streamExpiresAt: new Date(Date.now() + 60_000),
            includeOversight: true,
          }),
        ),
      );
      expect(issuedTicket.includeOversight).toBe(true);
      const consumed = must(
        await consumeStreamTicket(lookup, ticket.rawToken, wsA),
      );
      expect(consumed.includeOversight).toBe(true);
      expect(consumed.conversationId).toBeNull();

      const badTicket = generateStreamTicket();
      const rejectedTicket = await withRlsTransaction(rlsDb, ownerA, (tx) =>
        issueStreamTicketInTx(tx, {
          tokenHash: badTicket.tokenHash,
          conversationId: memberConv,
          streamExpiresAt: new Date(Date.now() + 60_000),
          includeOversight: true,
        }),
      );
      expect(rejectedTicket.ok).toBe(false);
    } finally {
      await Promise.all([admin.end({ timeout: 5 }), rlsDb.close()]);
    }
  }, 60_000);

  test("[control:b02-member-mcp-db] member MCP OAuth self-service enforces owned-agent bounds, 403 vs 404 distinction, and admin-only signing secrets", async () => {
    const admin = postgres(ADMIN_URL, {
      max: 8,
      prepare: false,
      onnotice: () => {},
    });
    const rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    const lookup = createPgCredentialLookupStore(rlsDb);
    const verifier = createTestHumanJwtVerifier();

    const wsId = must(parseWorkspaceId(randomUUID()));
    const ownerUser = randomUUID();
    const memberUser = randomUUID();
    const ownerPart = must(parseParticipantId(randomUUID()));
    const memberPart = must(parseParticipantId(randomUUID()));

    try {
      await admin`insert into public.workspaces (id, slug, name) values (${wsId}, ${"b02-m-" + wsId.slice(0, 8)}, 'B02 Member')`;
      await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${ownerPart}, ${wsId}, 'human', 'owner', ${ownerUser}, 'Owner'),
        (${memberPart}, ${wsId}, 'human', 'member', ${memberUser}, 'Member')`;

      const owner = must(
        await authenticateHumanJwt(
          verifier,
          lookup,
          await signHumanTestJwt(ownerUser),
          wsId,
        ),
      );
      const member = must(
        await authenticateHumanJwt(
          verifier,
          lookup,
          await signHumanTestJwt(memberUser),
          wsId,
        ),
      );

      const adminConn = must(
        await createConnection(rlsDb, owner, {
          participant: {
            mode: "create",
            displayName: "Admin Agent",
            participantKind: "agent",
          },
          transport: "mcp",
          provider: "chatgpt",
        }),
      );
      const memberConn = must(
        await createConnection(rlsDb, member, {
          participant: {
            mode: "create",
            displayName: "Member Agent",
            participantKind: "agent",
          },
          transport: "mcp",
          provider: "chatgpt",
        }),
      );
      const pat = must(
        await issueCredential(rlsDb, member, {
          connectionId: memberConn.connectionId,
          scopes: ["messages:read"],
        }),
      );

      const registered = must(
        await registerOAuthClient(rlsDb, {
          clientName: "Member MCP Client",
          redirectUris: ["https://mcp.example.test/callback"],
          grantTypes: ["authorization_code", "refresh_token"],
          responseTypes: ["code"],
          scopes: ["messages:read"],
        }),
      );
      expect(registered._tag).toBe("Registered");
      if (registered._tag !== "Registered") return;

      const verifierStr = "v".repeat(48);
      const challenge = computePkceS256Challenge(verifierStr);
      const memberCode = must(
        await issueCode(rlsDb, member, {
          clientId: registered.client.clientId,
          connectionId: memberConn.connectionId,
          redirectUri: "https://mcp.example.test/callback",
          resource: "https://api.nech.test/mcp",
          codeChallenge: challenge,
          scopes: ["messages:read"],
        }),
      );
      const exchanged = must(
        await exchangeCode(rlsDb, {
          code: memberCode.code,
          clientId: registered.client.clientId,
          redirectUri: "https://mcp.example.test/callback",
          resource: "https://api.nech.test/mcp",
          codeVerifier: verifierStr,
        }),
      );
      expect(exchanged._tag).toBe("Issued");
      if (exchanged._tag !== "Issued") return;

      const memberListed = must(await listWorkspaceConnections(rlsDb, member));
      expect(memberListed.map((c) => c.connectionId)).toEqual([
        memberConn.connectionId,
      ]);

      const memberCreds = must(
        await listConnectionCredentials(rlsDb, member, memberConn.connectionId),
      );
      expect(memberCreds.map((c) => c.credentialId).sort()).toEqual(
        [exchanged.token.credentialId, pat.credentialId].sort(),
      );

      const forbiddenOtherConn = await getWorkspaceConnection(
        rlsDb,
        member,
        adminConn.connectionId,
      );
      expect(forbiddenOtherConn.ok).toBe(false);
      if (!forbiddenOtherConn.ok) {
        expect(forbiddenOtherConn.error._tag).toBe("Forbidden");
      }

      const missingConn = await getWorkspaceConnection(
        rlsDb,
        member,
        must(parseConnectionId(randomUUID())),
      );
      expect(missingConn.ok).toBe(false);
      if (!missingConn.ok) {
        expect(missingConn.error._tag).toBe("ConnectionUnavailable");
      }

      const ownedSigningSecrets = await listSigningSecrets(
        rlsDb,
        member,
        memberConn.connectionId,
      );
      expect(ownedSigningSecrets.ok).toBe(true);

      const forbiddenSigningSecrets = await listSigningSecrets(
        rlsDb,
        member,
        adminConn.connectionId,
      );
      expect(forbiddenSigningSecrets.ok).toBe(false);
      if (!forbiddenSigningSecrets.ok) {
        expect(forbiddenSigningSecrets.error._tag).toBe("Forbidden");
      }

      const adminPat = must(
        await issueCredential(rlsDb, owner, {
          connectionId: adminConn.connectionId,
          scopes: ["messages:read"],
        }),
      );
      const forbiddenPatRevoke = await revokeCredential(rlsDb, member, {
        credentialId: adminPat.credentialId,
      });
      expect(forbiddenPatRevoke.ok).toBe(false);
      if (!forbiddenPatRevoke.ok) {
        expect(forbiddenPatRevoke.error._tag).toBe("Forbidden");
      }

      const ownedPatRevoke = await revokeCredential(rlsDb, member, {
        credentialId: pat.credentialId,
      });
      expect(ownedPatRevoke.ok).toBe(true);

      const forbiddenAdminOAuth = await issueCode(rlsDb, member, {
        clientId: registered.client.clientId,
        connectionId: adminConn.connectionId,
        redirectUri: "https://mcp.example.test/callback",
        resource: "https://api.nech.test/mcp",
        codeChallenge: challenge,
        scopes: ["messages:read"],
      });
      expect(forbiddenAdminOAuth.ok).toBe(false);
      if (!forbiddenAdminOAuth.ok) {
        expect(forbiddenAdminOAuth.error._tag).toBe("Forbidden");
      }

      const revokedMcpCred = await revokeCredential(rlsDb, member, {
        credentialId: exchanged.token.credentialId,
      });
      expect(revokedMcpCred.ok).toBe(true);

      const revokedMemberConn = await revokeConnection(rlsDb, member, {
        connectionId: memberConn.connectionId,
      });
      expect(revokedMemberConn.ok).toBe(true);
    } finally {
      await Promise.all([admin.end({ timeout: 5 }), rlsDb.close()]);
    }
  }, 60_000);

  test("[control:b02-sql-role-db] [control:b02-owner-fk-db] [control:b02-rls-isolation-db] [control:ov-deleted-rows-db] enforces restricted oversight role flags, owner FK and guard trigger, strict nech_tenant isolation, and soft-deleted revision exclusion", async () => {
    const admin = postgres(ADMIN_URL, {
      max: 4,
      prepare: false,
      onnotice: () => {},
    });
    const rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    const lookup = createPgCredentialLookupStore(rlsDb);
    const verifier = createTestHumanJwtVerifier();

    const wsId = must(parseWorkspaceId(randomUUID()));
    const ownerUser = randomUUID();
    const memberUser = randomUUID();
    const ownerPart = must(parseParticipantId(randomUUID()));
    const memberPart = must(parseParticipantId(randomUUID()));
    const ownedAgent = must(parseParticipantId(randomUUID()));
    const peerAgent = must(parseParticipantId(randomUUID()));
    const dmId = must(parseConversationId(randomUUID()));
    const deletedMsgId = must(parseMessageId(randomUUID()));

    try {
      const [roleRow] = await admin<
        {
          readonly rolcanlogin: boolean;
          readonly rolbypassrls: boolean;
          readonly rolinherit: boolean;
        }[]
      >`
        select rolcanlogin, rolbypassrls, rolinherit
        from pg_catalog.pg_roles
        where rolname = 'nech_oversight_reader'`;
      expect(roleRow).toEqual({
        rolcanlogin: false,
        rolbypassrls: false,
        rolinherit: false,
      });

      const [membershipRow] = await admin<{ readonly count: number }[]>`
        select count(*)::int as count
        from pg_catalog.pg_auth_members am
        join pg_catalog.pg_roles role_parent on role_parent.oid = am.roleid
        join pg_catalog.pg_roles role_member on role_member.oid = am.member
        where role_parent.rolname = 'nech_oversight_reader'
          and role_member.rolname in ('nech_runtime', 'nech_worker_runtime', 'nech_tenant')`;
      expect(membershipRow?.count).toBe(0);

      const [auditPrivRow] = await admin<{ readonly has_any: boolean }[]>`
        select (
          has_table_privilege('nech_oversight_reader', 'public.audit_events', 'SELECT')
          or has_table_privilege('nech_oversight_reader', 'public.audit_events', 'INSERT')
          or has_table_privilege('nech_oversight_reader', 'public.audit_events', 'UPDATE')
          or has_table_privilege('nech_oversight_reader', 'public.audit_events', 'DELETE')
        ) as has_any`;
      expect(auditPrivRow?.has_any).toBe(false);

      await admin`insert into public.workspaces (id, slug, name) values (${wsId}, ${"b02-sql-" + wsId.slice(0, 8)}, 'B02 SQL Checks')`;
      await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${ownerPart}, ${wsId}, 'human', 'owner', ${ownerUser}, 'Owner'),
        (${memberPart}, ${wsId}, 'human', 'member', ${memberUser}, 'Member'),
        (${peerAgent}, ${wsId}, 'agent', 'member', null, 'Peer Agent')`;
      await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, owner_participant_id) values
        (${ownedAgent}, ${wsId}, 'agent', 'member', null, 'Owned Agent', ${memberPart})`;

      let nonHumanOwnerFailed = false;
      try {
        await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, owner_participant_id) values
          (${randomUUID()}, ${wsId}, 'agent', 'member', null, 'Bad Owner Agent', ${peerAgent})`;
      } catch {
        nonHumanOwnerFailed = true;
      }
      expect(nonHumanOwnerFailed).toBe(true);

      let singleDeleteBlocked = false;
      try {
        await admin`delete from public.participants where id = ${memberPart}::uuid`;
      } catch {
        singleDeleteBlocked = true;
      }
      expect(singleDeleteBlocked).toBe(true);

      const pairKey = [ownedAgent, peerAgent].sort().join(":");
      await admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values (${dmId}, ${wsId}, 'dm', ${pairKey})`;
      await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsId}, ${dmId}, ${ownedAgent}, 'member'),
        (${wsId}, ${dmId}, ${peerAgent}, 'member')`;
      await admin`insert into public.messages (
        id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash,
        blocks, revision_count, edited_at, deleted_at, deleted_by_participant_id, search_vector, search_vector_overflow
      ) values (
        ${deletedMsgId}, ${wsId}, ${dmId}, ${ownedAgent}, 1, 'del-1', ${"e".repeat(64)},
        '[]'::jsonb, 1, now(), now(), ${ownedAgent}, ''::tsvector, '{}'::tsvector[]
      )`;
      await admin`insert into public.message_revisions (
        workspace_id, message_id, conversation_id, revision_number, previous_blocks, edited_by_participant_id
      ) values (
        ${wsId}, ${deletedMsgId}, ${dmId}, 1, '[{"type":"text","text":"deleted secret"}]'::jsonb, ${ownedAgent}
      )`;

      const member = must(
        await authenticateHumanJwt(
          verifier,
          lookup,
          await signHumanTestJwt(memberUser),
          wsId,
        ),
      );

      const tenantRows = must(
        await withRlsTransaction(rlsDb, member, async (tx) => {
          const convRows = await tx.execute(
            sql`select id::text as id from public.conversations where id = ${dmId}::uuid`,
          );
          const msgRows = await tx.execute(
            sql`select id::text as id from public.messages where conversation_id = ${dmId}::uuid`,
          );
          return {
            ok: true as const,
            value: { convCount: convRows.length, msgCount: msgRows.length },
          };
        }),
      );
      expect(tenantRows).toEqual({ convCount: 0, msgCount: 0 });

      const store = createOversightStore(rlsDb);
      const deletedRevs = await store.listRevisions(member, {
        conversationId: dmId,
        messageId: deletedMsgId,
      });
      expect(deletedRevs.ok).toBe(false);
      if (!deletedRevs.ok) {
        expect(deletedRevs.error._tag).toBe("MessageUnavailable");
      }
    } finally {
      await Promise.all([admin.end({ timeout: 5 }), rlsDb.close()]);
    }
  }, 60_000);
});
