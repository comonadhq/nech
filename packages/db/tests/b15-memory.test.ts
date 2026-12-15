import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerHandoffExport,
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  hashBearerToken,
  PARTICIPANT_SCOPES,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  type ExternalContactPrincipal,
  type HumanPrincipal,
  type IdempotencyKey,
  type MachinePrincipal,
  type MemoryId,
  type MessageId,
  type ParticipantId,
} from "@nech/auth";
import {
  appendMessage,
  askKnowledge,
  claimHandoffExport,
  completeHandoffExport,
  createHandoff,
  createMemory,
  createMemoryInTx,
  createPgCredentialLookupStore,
  createRlsDb,
  deleteMessage,
  editMessage,
  findMemoryExtractionAndLoadMessages,
  findMemoryExtractionAndLoadMessagesInTx,
  getMemory,
  listMemories,
  listMemoryConflicts,
  listMemoryVersions,
  loadHandoffExportContext,
  publishArtefactVersion,
  recordMemoryExtraction,
  recordMemoryExtractionInTx,
  requestHandoffExport,
  searchMemories,
  transitionMemory,
  transitionMemoryInTx,
  withRlsTransaction,
  type MemoryActionDb,
  type MemoryDbFailure,
  type RlsDb,
  type SearchMemoriesDbResult,
} from "@nech/db";
import {
  decodeMemorySearchCursor,
  encodeMemorySearchCursor,
  MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
  MEMORY_ACTION_VALUES,
  MEMORY_CONFLICT_PROMPT_V1,
  MEMORY_EXTRACTION_PROMPT_V1,
  MEMORY_KIND_VALUES,
  MEMORY_ORIGIN_VALUES,
  MEMORY_SCOPE_VALUES,
  MEMORY_STATUS_VALUES,
  memoryCreateStatus,
  nextMemoryState,
} from "@nech/domain";

const MEMORY_AUTHORITY_VALUES = ["governance", "human", "machine"] as const;
import { sql } from "drizzle-orm";
import postgres from "postgres";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
  WORKER_RUNTIME_URL,
} from "./test-env";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) {
    throw new Error(
      typeof result.error === "string"
        ? result.error
        : JSON.stringify(result.error),
    );
  }
  return result.value;
}

function makeKey(prefix: string): IdempotencyKey {
  return must(parseIdempotencyKey(`${prefix}-${randomUUID()}`));
}

const VALID_EXTRACTION_USAGE = {
  promptVersion: MEMORY_EXTRACTION_PROMPT_V1.version,
  promptSha256: MEMORY_EXTRACTION_PROMPT_V1.sha256,
  provider: "offline",
  model: "deterministic-v1",
  status: "ok" as const,
  errorCode: null,
  inputTokens: 20,
  outputTokens: 10,
  latencyMs: 3,
};

const VALID_DETECTION_USAGE = {
  promptVersion: MEMORY_CONFLICT_PROMPT_V1.version,
  promptSha256: MEMORY_CONFLICT_PROMPT_V1.sha256,
  provider: "offline",
  model: "deterministic-v1",
  status: "ok" as const,
  errorCode: null,
  inputTokens: 15,
  outputTokens: 5,
  latencyMs: 2,
  outputItemCount: 0,
};

function makeEmptyTransition(
  memoryId: MemoryId,
  action: MemoryActionDb,
  expectedVersion: number,
  overrides: {
    readonly title?: string | null | undefined;
    readonly summary?: string | null | undefined;
    readonly body?: string | null | undefined;
    readonly tags?: readonly string[] | null | undefined;
    readonly knowledgeDomains?: readonly string[] | null | undefined;
    readonly sources?:
      | readonly (
          | { readonly kind: "message"; readonly messageId: MessageId }
          | {
              readonly kind: "artefact_version";
              readonly artefactVersionId: ReturnType<
                typeof generateArtefactVersionId
              >;
            }
          | {
              readonly kind: "knowledge_request";
              readonly knowledgeRequestId: import("@nech/auth").KnowledgeRequestId;
            }
          | { readonly kind: "url"; readonly url: string }
        )[]
      | null
      | undefined;
    readonly relatedMemoryId?: MemoryId | null | undefined;
    readonly resolution?: "kept" | "updated" | null | undefined;
    readonly reason?: string | null | undefined;
    readonly claim?: string | null | undefined;
    readonly note?: string | null | undefined;
    readonly idempotencyKey?: ReturnType<typeof makeKey> | undefined;
    readonly expectedReplacedVersion?: number | null | undefined;
  } = {},
) {
  return {
    memoryId,
    action,
    expectedVersion,
    title: overrides.title ?? null,
    summary: overrides.summary ?? null,
    body: overrides.body ?? null,
    tags: overrides.tags ?? null,
    knowledgeDomains: overrides.knowledgeDomains ?? null,
    sources: overrides.sources ?? null,
    relatedMemoryId: overrides.relatedMemoryId ?? null,
    resolution: overrides.resolution ?? null,
    reason: overrides.reason ?? null,
    claim: overrides.claim ?? null,
    note: overrides.note ?? null,
    idempotencyKey: overrides.idempotencyKey ?? makeKey(`tr-${action}`),
    expectedReplacedVersion: overrides.expectedReplacedVersion ?? null,
  };
}

async function waitForRowLockWait(
  admin: postgres.Sql,
  timeoutMs = 1200,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await admin<{ readonly cnt: string }[]>`
      select count(*)::text as cnt
      from pg_catalog.pg_stat_activity
      where datname = current_database()
        and pid <> pg_backend_pid()
        and wait_event_type = 'Lock'
        and wait_event in ('transactionid', 'tuple')
    `;
    if (Number(rows[0]?.cnt ?? "0") >= 1) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function countParticipantPersonalRows(
  admin: postgres.Sql,
  workspaceId: string,
  participantId: string,
): Promise<{
  readonly records: number;
  readonly versions: number;
  readonly conflicts: number;
}> {
  const recRows = await admin<{ readonly cnt: string }[]>`
    select count(*)::text as cnt
    from public.memory_records
    where workspace_id = ${workspaceId}::uuid
      and scope = 'personal'
      and owner_participant_id = ${participantId}::uuid
  `;
  const verRows = await admin<{ readonly cnt: string }[]>`
    select count(*)::text as cnt
    from public.memory_versions
    where workspace_id = ${workspaceId}::uuid
      and scope = 'personal'
      and anchor_id = ${participantId}::uuid
  `;
  const confRows = await admin<{ readonly cnt: string }[]>`
    select count(*)::text as cnt
    from public.memory_conflicts
    where workspace_id = ${workspaceId}::uuid
      and scope = 'personal'
      and anchor_id = ${participantId}::uuid
  `;
  return {
    records: Number(recRows[0]?.cnt ?? "0"),
    versions: Number(verRows[0]?.cnt ?? "0"),
    conflicts: Number(confRows[0]?.cnt ?? "0"),
  };
}

describe("B15 PostgreSQL Memory Records, conflicts, FTS, erasure, and concurrency", () => {
  const admin = postgres(ADMIN_URL, {
    max: 12,
    prepare: false,
    onnotice: () => {},
  });
  const jwtVerifier = createTestHumanJwtVerifier();

  const wsId = must(parseWorkspaceId(randomUUID()));
  const ownerUserId = randomUUID();
  const adminUserId = randomUUID();
  const memberUserId = randomUUID();
  const outsiderUserId = randomUUID();

  const ownerPartId = must(parseParticipantId(randomUUID()));
  const adminPartId = must(parseParticipantId(randomUUID()));
  const memberPartId = must(parseParticipantId(randomUUID()));
  const outsiderPartId = must(parseParticipantId(randomUUID()));
  const agentAPartId = must(parseParticipantId(randomUUID()));
  const agentBPartId = must(parseParticipantId(randomUUID()));
  const contactPartId = must(parseParticipantId(randomUUID()));

  const connAId = randomUUID();
  const connBId = randomUUID();
  const contactId = randomUUID();

  const agentAToken = `nech_pat_${randomUUID().replaceAll("-", "")}aaaa`;
  const agentBToken = `nech_pat_${randomUUID().replaceAll("-", "")}bbbb`;
  const noMemReadToken = `nech_pat_${randomUUID().replaceAll("-", "")}nomr`;
  const noMsgReadToken = `nech_pat_${randomUUID().replaceAll("-", "")}noms`;
  const noArtReadToken = `nech_pat_${randomUUID().replaceAll("-", "")}noar`;
  const noKnowReadToken = `nech_pat_${randomUUID().replaceAll("-", "")}nokn`;
  const contactToken = `nech_pat_${randomUUID().replaceAll("-", "")}cccc`;

  const mainChannelId = must(parseConversationId(randomUUID()));
  const secondChannelId = must(parseConversationId(randomUUID()));
  const privateChannelId = must(parseConversationId(randomUUID()));

  let rlsDb: RlsDb;
  let workerDb: RlsDb;
  let owner: HumanPrincipal;
  let wsAdmin: HumanPrincipal;
  let member: HumanPrincipal;
  let agentA: MachinePrincipal;
  let agentB: MachinePrincipal;
  let agentNoMemRead: MachinePrincipal;
  let agentNoMsgRead: MachinePrincipal;
  let agentNoArtRead: MachinePrincipal;
  let agentNoKnowRead: MachinePrincipal;
  let contact: ExternalContactPrincipal;

  async function seedEphemeralHuman(label: string): Promise<{
    readonly userId: string;
    readonly participantId: ParticipantId;
    readonly principal: HumanPrincipal;
  }> {
    const uId = randomUUID();
    const pId = must(parseParticipantId(randomUUID()));
    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${pId}::uuid, ${wsId}::uuid, 'human', 'member', ${uId}::uuid, ${label})
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsId}::uuid, ${mainChannelId}::uuid, ${pId}::uuid, 'member')
    `;
    const lookupStore = createPgCredentialLookupStore(rlsDb);
    const jwt = await signHumanTestJwt(uId);
    const principal = must(
      await authenticateHumanJwt(jwtVerifier, lookupStore, jwt, wsId),
    );
    return { userId: uId, participantId: pId, principal };
  }

  beforeAll(async () => {
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 16 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 6 });
    const slug = `b15-${wsId.slice(0, 8)}`;

    await admin`
      insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${slug}, 'B15 Memory Test Workspace')
    `;

    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values
        (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Owner Human'),
        (${adminPartId}::uuid, ${wsId}::uuid, 'human', 'admin', ${adminUserId}::uuid, 'Admin Human'),
        (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Member Human'),
        (${outsiderPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${outsiderUserId}::uuid, 'Outsider Human'),
        (${agentAPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Agent A'),
        (${agentBPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Agent B'),
        (${contactPartId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Guest Contact')
    `;

    await admin`
      insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url)
      values
        (${connAId}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, 'mcp', 'chatgpt', null),
        (${connBId}::uuid, ${wsId}::uuid, ${agentBPartId}::uuid, 'mcp', 'chatgpt', null)
    `;

    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
      values (
        ${contactId}::uuid, ${wsId}::uuid, ${contactPartId}::uuid,
        ${`guest-${slug}@external.test`},
        array['messages:read', 'messages:send', 'handoffs:read', 'handoffs:write']::text[]
      )
    `;

    const allScopes = [...PARTICIPANT_SCOPES];
    await admin`
      insert into private.credentials (
        id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes
      )
      values
        (${randomUUID()}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, ${connAId}::uuid, null, 'machine', ${hashBearerToken(agentAToken)}, ${allScopes}::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${agentBPartId}::uuid, ${connBId}::uuid, null, 'machine', ${hashBearerToken(agentBToken)}, ${allScopes}::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, ${connAId}::uuid, null, 'machine', ${hashBearerToken(noMemReadToken)}, array['messages:read', 'memory:write']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, ${connAId}::uuid, null, 'machine', ${hashBearerToken(noMsgReadToken)}, array['memory:read', 'memory:write', 'artefacts:read', 'knowledge:read']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, ${connAId}::uuid, null, 'machine', ${hashBearerToken(noArtReadToken)}, array['memory:read', 'memory:write', 'messages:read', 'knowledge:read']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${agentAPartId}::uuid, ${connAId}::uuid, null, 'machine', ${hashBearerToken(noKnowReadToken)}, array['memory:read', 'memory:write', 'messages:read', 'artefacts:read']::text[]),
        (${randomUUID()}::uuid, ${wsId}::uuid, ${contactPartId}::uuid, null, ${contactId}::uuid, 'external-contact', ${hashBearerToken(contactToken)}, array['messages:read', 'messages:send', 'handoffs:read', 'handoffs:write']::text[])
    `;

    await admin`
      insert into public.conversations (id, workspace_id, kind, dm_pair_key)
      values
        (${mainChannelId}::uuid, ${wsId}::uuid, 'public_channel', null),
        (${secondChannelId}::uuid, ${wsId}::uuid, 'private_channel', null),
        (${privateChannelId}::uuid, ${wsId}::uuid, 'private_channel', null)
    `;

    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values
        (${mainChannelId}::uuid, ${wsId}::uuid, 'main', 'Main'),
        (${secondChannelId}::uuid, ${wsId}::uuid, 'second', 'Second'),
        (${privateChannelId}::uuid, ${wsId}::uuid, 'private-only', 'Private')
    `;

    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values
        (${wsId}::uuid, ${mainChannelId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${adminPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${memberPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${agentAPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${agentBPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${contactPartId}::uuid, 'guest', 'authorised', 0),
        (${wsId}::uuid, ${secondChannelId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${secondChannelId}::uuid, ${memberPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${secondChannelId}::uuid, ${agentAPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${privateChannelId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0)
    `;

    const lookupStore = createPgCredentialLookupStore(rlsDb);
    owner = must(
      await authenticateHumanJwt(
        jwtVerifier,
        lookupStore,
        await signHumanTestJwt(ownerUserId),
        wsId,
      ),
    );
    wsAdmin = must(
      await authenticateHumanJwt(
        jwtVerifier,
        lookupStore,
        await signHumanTestJwt(adminUserId),
        wsId,
      ),
    );
    member = must(
      await authenticateHumanJwt(
        jwtVerifier,
        lookupStore,
        await signHumanTestJwt(memberUserId),
        wsId,
      ),
    );

    const authMachine = async (tok: string): Promise<MachinePrincipal> => {
      const res = must(await authenticateBearerToken(lookupStore, tok, wsId));
      if (res.kind !== "machine") throw new Error("expected machine");
      return res;
    };
    agentA = await authMachine(agentAToken);
    agentB = await authMachine(agentBToken);
    agentNoMemRead = await authMachine(noMemReadToken);
    agentNoMsgRead = await authMachine(noMsgReadToken);
    agentNoArtRead = await authMachine(noArtReadToken);
    agentNoKnowRead = await authMachine(noKnowReadToken);

    const contactRes = must(
      await authenticateBearerToken(lookupStore, contactToken, wsId),
    );
    if (contactRes.kind !== "external-contact") {
      throw new Error("expected external contact");
    }
    contact = contactRes;
  });

  afterAll(async () => {
    await rlsDb.close();
    await workerDb.close();
    await admin.end();
  });

  test("[control:b15-governance-matrix] SQL private.memory_create_status and private.memory_transition_verdict match TypeScript on all 705 cases", async () => {
    let createCount = 0;
    for (const kind of MEMORY_KIND_VALUES) {
      for (const scope of MEMORY_SCOPE_VALUES) {
        for (const authority of MEMORY_AUTHORITY_VALUES) {
          for (const requestedStatus of ["active", "proposed"] as const) {
            for (const origin of MEMORY_ORIGIN_VALUES) {
              const tsVerdict = memoryCreateStatus({
                kind,
                scope,
                authority,
                requestedStatus,
                origin,
              });
              const rows = await admin<{ readonly verdict: string }[]>`
                select private.memory_create_status(
                  ${kind}, ${scope}, ${authority}, ${requestedStatus}, ${origin}
                ) as verdict
              `;
              const sqlVerdict = rows[0]?.verdict;
              const expectedSql = tsVerdict.allowed
                ? tsVerdict.status
                : tsVerdict.errorCode;
              expect(sqlVerdict).toBe(expectedSql);
              createCount += 1;
            }
          }
        }
      }
    }
    expect(createCount).toBe(180);

    let transitionCount = 0;
    for (const fromStatus of MEMORY_STATUS_VALUES) {
      for (const action of MEMORY_ACTION_VALUES) {
        for (const kind of MEMORY_KIND_VALUES) {
          for (const authority of MEMORY_AUTHORITY_VALUES) {
            const tsVerdict = nextMemoryState({
              fromStatus,
              action,
              kind,
              authority,
            });
            const rows = await admin<{ readonly verdict: string }[]>`
              select private.memory_transition_verdict(
                ${fromStatus}, ${action}, ${kind}, ${authority}
              ) as verdict
            `;
            const sqlVerdict = rows[0]?.verdict;
            const expectedSql = tsVerdict.allowed
              ? tsVerdict.toStatus
              : tsVerdict.errorCode;
            expect(sqlVerdict).toBe(expectedSql);
            transitionCount += 1;
          }
        }
      }
    }
    expect(transitionCount).toBe(525);
    expect(createCount + transitionCount).toBe(705);
  });

  test("[control:b15-governance] scope authority, machine governance proposals, human-only confirm/reject, and external-contact denial", async () => {
    const memberWsDecision = must(
      await createMemory(rlsDb, member, {
        scope: "workspace",
        conversationId: null,
        kind: "decision",
        requestedStatus: "active",
        content: {
          title: "Member workspace decision",
          summary: null,
          body: "Needs admin confirmation",
          tags: ["governance"],
          knowledgeDomains: ["platform"],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("gov-member-ws"),
      }),
    );
    expect(memberWsDecision.record.status).toBe("proposed");

    const memberSelfConfirm = await transitionMemory(
      rlsDb,
      member,
      makeEmptyTransition(memberWsDecision.record.id, "confirm", 1),
    );
    expect(memberSelfConfirm.ok).toBe(false);
    if (!memberSelfConfirm.ok) {
      expect(memberSelfConfirm.error._tag).toBe("Forbidden");
    }

    const agentConfirm = await transitionMemory(
      rlsDb,
      agentA,
      makeEmptyTransition(memberWsDecision.record.id, "confirm", 1),
    );
    expect(agentConfirm.ok).toBe(false);
    if (!agentConfirm.ok) {
      expect(agentConfirm.error._tag).toBe("HumanConfirmationRequired");
    }

    const adminConfirmed = must(
      await transitionMemory(
        rlsDb,
        wsAdmin,
        makeEmptyTransition(memberWsDecision.record.id, "confirm", 1),
      ),
    );
    expect(adminConfirmed.record.status).toBe("active");
    expect(adminConfirmed.record.confirmedByParticipantId).toBe(adminPartId);

    const agentEditGov = await transitionMemory(
      rlsDb,
      agentA,
      makeEmptyTransition(memberWsDecision.record.id, "update", 2, {
        title: "Unauthorized edit",
      }),
    );
    expect(agentEditGov.ok).toBe(false);
    if (!agentEditGov.ok) {
      expect(agentEditGov.error._tag).toBe("HumanConfirmationRequired");
    }

    const agentArchiveGov = await transitionMemory(
      rlsDb,
      agentA,
      makeEmptyTransition(memberWsDecision.record.id, "archive", 2),
    );
    expect(agentArchiveGov.ok).toBe(false);
    if (!agentArchiveGov.ok) {
      expect(agentArchiveGov.error._tag).toBe("HumanConfirmationRequired");
    }

    const agentPersonalGov = await createMemory(rlsDb, agentA, {
      scope: "personal",
      conversationId: null,
      kind: "instruction",
      requestedStatus: "active",
      content: {
        title: "Forbidden agent personal instruction",
        summary: null,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
      sources: [],
      replacesMemoryId: null,
      idempotencyKey: makeKey("gov-agent-pers"),
    });
    expect(agentPersonalGov.ok).toBe(false);
    if (!agentPersonalGov.ok) {
      expect(agentPersonalGov.error._tag).toBe("HumanConfirmationRequired");
    }

    const agentPersonalProposed = await createMemory(rlsDb, agentA, {
      scope: "personal",
      conversationId: null,
      kind: "fact",
      requestedStatus: "proposed",
      content: {
        title: "Forbidden agent personal proposal",
        summary: null,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
      sources: [],
      replacesMemoryId: null,
      idempotencyKey: makeKey("gov-agent-pers-prop"),
    });
    expect(agentPersonalProposed.ok).toBe(false);

    const writeOnlyRes = await createMemory(rlsDb, agentNoMemRead, {
      scope: "conversation",
      conversationId: mainChannelId,
      kind: "fact",
      requestedStatus: "active",
      content: {
        title: "Write-only denied",
        summary: null,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
      sources: [],
      replacesMemoryId: null,
      idempotencyKey: makeKey("gov-write-only"),
    });
    expect(writeOnlyRes.ok).toBe(false);
    if (!writeOnlyRes.ok) {
      expect(writeOnlyRes.error._tag).toBe("Forbidden");
    }

    const contactCreate = await createMemory(rlsDb, contact, {
      scope: "conversation",
      conversationId: mainChannelId,
      kind: "fact",
      requestedStatus: "active",
      content: {
        title: "External contact denied",
        summary: null,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
      sources: [],
      replacesMemoryId: null,
      idempotencyKey: makeKey("gov-contact"),
    });
    expect(contactCreate.ok).toBe(false);
    if (!contactCreate.ok) {
      expect(contactCreate.error._tag).toBe("Forbidden");
    }
  });

  test("[control:b15-personal-isolation] personal memories are readable and searchable only by active owner; owner and admin read zero", async () => {
    const secretToken = `perssecret${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const memberPersonal = must(
      await createMemory(rlsDb, member, {
        scope: "personal",
        conversationId: null,
        kind: "preference",
        requestedStatus: "active",
        content: {
          title: `Private diary ${secretToken}`,
          summary: `Only member sees ${secretToken}`,
          body: `Personal note ${secretToken}`,
          tags: ["personal-tag"],
          knowledgeDomains: ["personal-domain"],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("pers-iso"),
      }),
    );

    const disputedPersonal = must(
      await transitionMemory(
        rlsDb,
        member,
        makeEmptyTransition(memberPersonal.record.id, "dispute", 1, {
          reason: "Personal review",
          claim: `Conflict on ${secretToken}`,
        }),
      ),
    );
    expect(disputedPersonal.record.status).toBe("disputed");

    const ownerRead = await getMemory(rlsDb, member, memberPersonal.record.id);
    expect(ownerRead.ok).toBe(true);

    for (const intruder of [owner, wsAdmin, agentA, contact] as const) {
      const got = await getMemory(rlsDb, intruder, memberPersonal.record.id);
      expect(got.ok).toBe(false);
      if (!got.ok) {
        expect(["MemoryUnavailable", "Forbidden"]).toContain(got.error._tag);
      }

      if (intruder.kind !== "external-contact") {
        const listed = must(
          await listMemories(rlsDb, intruder, {
            filters: {
              scope: "personal",
              conversationId: null,
              kinds: null,
              statuses: ["active", "disputed"],
              tags: null,
              knowledgeDomains: null,
            },
            limit: 50,
            cursor: null,
          }),
        );
        expect(
          listed.records.some((r) => r.id === memberPersonal.record.id),
        ).toBe(false);

        const searched = must(
          await searchMemories(rlsDb, intruder, {
            text: secretToken,
            filters: {
              scope: null,
              conversationId: null,
              kinds: null,
              statuses: ["active", "disputed"],
              tags: null,
              knowledgeDomains: null,
            },
            limit: 20,
            cursor: null,
          }),
        );
        expect(searched.hits).toHaveLength(0);

        const versions = await listMemoryVersions(rlsDb, intruder, {
          memoryId: memberPersonal.record.id,
          limit: 20,
          beforeVersion: null,
        });
        expect(versions.ok).toBe(false);

        const conflicts = must(
          await listMemoryConflicts(rlsDb, intruder, {
            memoryId: memberPersonal.record.id,
            status: null,
            scope: null,
            conversationId: null,
            limit: 20,
            cursor: null,
          }),
        );
        expect(conflicts.conflicts).toHaveLength(0);
      }
    }
  });

  test("[control:b15-personal-erasure] revocation erases personal chains and conflicts in READ COMMITTED only, audits with empty metadata, and leaves shared rows intact", async () => {
    const victim = await seedEphemeralHuman("erasure-victim");

    const sharedRec = must(
      await createMemory(rlsDb, victim.principal, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Shared fact surviving erasure",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("erase-shared"),
      }),
    );

    const p1 = must(
      await createMemory(rlsDb, victim.principal, {
        scope: "personal",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Personal chain root",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("erase-p1"),
      }),
    );
    const p2 = must(
      await createMemory(rlsDb, victim.principal, {
        scope: "personal",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Personal chain replacement",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("erase-p2"),
      }),
    );
    must(
      await transitionMemory(
        rlsDb,
        victim.principal,
        makeEmptyTransition(p1.record.id, "supersede", 1, {
          relatedMemoryId: p2.record.id,
        }),
      ),
    );
    must(
      await transitionMemory(
        rlsDb,
        victim.principal,
        makeEmptyTransition(p2.record.id, "dispute", 1, {
          reason: "Before revoke",
          claim: "Personal dispute before revoke",
        }),
      ),
    );
    must(
      await createMemory(rlsDb, victim.principal, {
        scope: "personal",
        conversationId: null,
        kind: "fact",
        requestedStatus: "proposed",
        content: {
          title: "Personal proposal",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("erase-p3"),
      }),
    );

    const beforeCounts = await countParticipantPersonalRows(
      admin,
      wsId,
      victim.participantId,
    );
    expect(beforeCounts.records).toBe(3);
    expect(beforeCounts.versions).toBe(5);
    expect(beforeCounts.conflicts).toBe(1);

    let rrErrorCode: string | null = null;
    try {
      await admin.begin("isolation level repeatable read", async (tx) => {
        await tx`
          update public.participants
          set revoked_at = now()
          where workspace_id = ${wsId}::uuid
            and id = ${victim.participantId}::uuid
        `;
      });
    } catch (err: unknown) {
      if (typeof err === "object" && err !== null && "code" in err) {
        rrErrorCode = String(err.code);
      }
    }
    expect(rrErrorCode).toBe("55000");

    await admin`
      update public.participants
      set revoked_at = now()
      where workspace_id = ${wsId}::uuid
        and id = ${victim.participantId}::uuid
    `;

    const afterCounts = await countParticipantPersonalRows(
      admin,
      wsId,
      victim.participantId,
    );
    expect(afterCounts.records).toBe(0);
    expect(afterCounts.versions).toBe(0);
    expect(afterCounts.conflicts).toBe(0);

    const auditRows = await admin<
      {
        readonly event_type: string;
        readonly metadata: Record<string, unknown>;
      }[]
    >`
      select event_type, metadata
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'memory.personal_erased'
        and entity_id = ${victim.participantId}::uuid
    `;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.metadata).toEqual({});

    const survivingShared = await getMemory(rlsDb, owner, sharedRec.record.id);
    expect(survivingShared.ok).toBe(true);
  });

  test("[control:b15-version-cas] [control:b15-version-chain] CAS rejects stale expectedVersion and expectedReplacedVersion with exact details and maintains contiguous chain", async () => {
    const rec = must(
      await createMemory(rlsDb, owner, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "CAS baseline",
          summary: "v1",
          body: "body v1",
          tags: ["cas"],
          knowledgeDomains: ["core"],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("cas-base"),
      }),
    );

    const [u1, u2] = await Promise.all([
      transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(rec.record.id, "update", 1, { title: "Race A" }),
      ),
      transitionMemory(
        rlsDb,
        member,
        makeEmptyTransition(rec.record.id, "update", 1, { title: "Race B" }),
      ),
    ]);
    const outcomes = [u1, u2];
    const wins = outcomes.filter((o) => o.ok);
    const losses = outcomes.filter((o) => !o.ok);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);
    const loss = losses[0];
    if (loss !== undefined && !loss.ok) {
      expect(loss.error._tag).toBe("MemoryVersionConflict");
      if (loss.error._tag === "MemoryVersionConflict") {
        expect(loss.error.memoryId).toBe(rec.record.id);
        expect(loss.error.currentVersion).toBe(2);
      }
    }

    const proposal = must(
      await createMemory(rlsDb, agentA, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "proposed",
        content: {
          title: "Replacement proposal",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: rec.record.id,
        idempotencyKey: makeKey("cas-prop"),
      }),
    );

    const missingReplacedVer = await transitionMemory(
      rlsDb,
      owner,
      makeEmptyTransition(proposal.record.id, "confirm", 1, {
        expectedReplacedVersion: null,
      }),
    );
    expect(missingReplacedVer.ok).toBe(false);
    if (!missingReplacedVer.ok) {
      expect(missingReplacedVer.error._tag).toBe("InvalidInput");
    }

    const staleReplacedVer = await transitionMemory(
      rlsDb,
      owner,
      makeEmptyTransition(proposal.record.id, "confirm", 1, {
        expectedReplacedVersion: 1,
      }),
    );
    expect(staleReplacedVer.ok).toBe(false);
    if (!staleReplacedVer.ok) {
      expect(staleReplacedVer.error._tag).toBe("MemoryVersionConflict");
      if (staleReplacedVer.error._tag === "MemoryVersionConflict") {
        expect(staleReplacedVer.error.memoryId).toBe(rec.record.id);
        expect(staleReplacedVer.error.currentVersion).toBe(2);
      }
    }

    const swapped = must(
      await transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(proposal.record.id, "confirm", 1, {
          expectedReplacedVersion: 2,
        }),
      ),
    );
    expect(swapped.record.version).toBe(2);
    expect(swapped.record.status).toBe("active");
    expect(swapped.replaced?.id).toBe(rec.record.id);
    expect(swapped.replaced?.version).toBe(3);
    expect(swapped.replaced?.status).toBe("superseded");

    const versions = must(
      await listMemoryVersions(rlsDb, owner, {
        memoryId: rec.record.id,
        limit: 20,
        beforeVersion: null,
      }),
    );
    expect(versions.versions.map((v) => v.version)).toEqual([3, 2, 1]);
  });

  test("[control:b15-conflicts] one open conflict iff disputed, every exit closes it, terminal confirm swap fails, same-anchor same-kind enforced", async () => {
    const rec = must(
      await createMemory(rlsDb, owner, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "procedure",
        requestedStatus: "active",
        content: {
          title: "Deploy checklist",
          summary: null,
          body: "Step 1",
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("conf-rec"),
      }),
    );

    const disputed = must(
      await transitionMemory(
        rlsDb,
        member,
        makeEmptyTransition(rec.record.id, "dispute", 1, {
          reason: "Stale step",
          claim: "Step 1 is outdated",
        }),
      ),
    );
    expect(disputed.record.status).toBe("disputed");

    const openList = must(
      await listMemoryConflicts(rlsDb, owner, {
        memoryId: rec.record.id,
        status: "open",
        scope: null,
        conversationId: null,
        limit: 10,
        cursor: null,
      }),
    );
    expect(openList.conflicts).toHaveLength(1);
    expect(openList.conflicts[0]?.openedVersion).toBe(2);

    const propAgainstDisputed = await createMemory(rlsDb, agentA, {
      scope: "conversation",
      conversationId: mainChannelId,
      kind: "procedure",
      requestedStatus: "proposed",
      content: {
        title: "Cannot target disputed",
        summary: null,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
      sources: [],
      replacesMemoryId: rec.record.id,
      idempotencyKey: makeKey("conf-prop-disp"),
    });
    expect(propAgainstDisputed.ok).toBe(false);

    const resolved = must(
      await transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(rec.record.id, "resolve", 2, {
          resolution: "updated",
          title: "Deploy checklist v2",
          note: "Updated steps",
        }),
      ),
    );
    expect(resolved.record.status).toBe("active");

    const afterResolveOpen = must(
      await listMemoryConflicts(rlsDb, owner, {
        memoryId: rec.record.id,
        status: "open",
        scope: null,
        conversationId: null,
        limit: 10,
        cursor: null,
      }),
    );
    expect(afterResolveOpen.conflicts).toHaveLength(0);

    const prop = must(
      await createMemory(rlsDb, agentA, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "procedure",
        requestedStatus: "proposed",
        content: {
          title: "Replacement for disputed target",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: rec.record.id,
        idempotencyKey: makeKey("conf-prop-ok"),
      }),
    );
    must(
      await transitionMemory(
        rlsDb,
        member,
        makeEmptyTransition(rec.record.id, "dispute", 3, {
          reason: "Second dispute",
          claim: "Second dispute before swap",
        }),
      ),
    );
    const swapOverDisputed = must(
      await transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(prop.record.id, "confirm", 1, {
          expectedReplacedVersion: 4,
        }),
      ),
    );
    expect(swapOverDisputed.record.status).toBe("active");
    expect(swapOverDisputed.replaced?.status).toBe("superseded");

    const afterSwapOpen = must(
      await listMemoryConflicts(rlsDb, owner, {
        memoryId: rec.record.id,
        status: "open",
        scope: null,
        conversationId: null,
        limit: 10,
        cursor: null,
      }),
    );
    expect(afterSwapOpen.conflicts).toHaveLength(0);

    const archTarget = must(
      await createMemory(rlsDb, owner, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Soon archived",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("conf-arch-t"),
      }),
    );
    const propForArch = must(
      await createMemory(rlsDb, agentA, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "proposed",
        content: {
          title: "Proposal for archived target",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: archTarget.record.id,
        idempotencyKey: makeKey("conf-arch-p"),
      }),
    );
    must(
      await transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(archTarget.record.id, "archive", 1),
      ),
    );
    const confirmOnArchived = await transitionMemory(
      rlsDb,
      owner,
      makeEmptyTransition(propForArch.record.id, "confirm", 1, {
        expectedReplacedVersion: 2,
      }),
    );
    expect(confirmOnArchived.ok).toBe(false);
    if (!confirmOnArchived.ok) {
      expect(confirmOnArchived.error._tag).toBe("InvalidTransition");
    }

    const otherConvRec = must(
      await createMemory(rlsDb, owner, {
        scope: "conversation",
        conversationId: secondChannelId,
        kind: "procedure",
        requestedStatus: "active",
        content: {
          title: "Other conversation procedure",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("conf-other-conv"),
      }),
    );
    const crossAnchorSup = await transitionMemory(
      rlsDb,
      owner,
      makeEmptyTransition(swapOverDisputed.record.id, "supersede", 2, {
        relatedMemoryId: otherConvRec.record.id,
      }),
    );
    expect(crossAnchorSup.ok).toBe(false);
    if (!crossAnchorSup.ok) {
      expect(crossAnchorSup.error._tag).toBe("MemoryUnavailable");
    }
  });

  test("[control:b15-idempotency] READ COMMITTED enforcement, immutable swap and extract replays, competing proposals, cross-store races, and visibility before replay", async () => {
    const msg = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        blocks: [{ type: "text", text: "Fact: PostgreSQL 17 is used." }],
        idempotencyKey: makeKey("idem-msg"),
      }),
    );

    const rrCreate = await withRlsTransaction(
      rlsDb,
      owner,
      async (tx) =>
        createMemoryInTx(tx, owner, {
          scope: "conversation",
          conversationId: mainChannelId,
          kind: "fact",
          requestedStatus: "active",
          content: {
            title: "RR create must fail",
            summary: null,
            body: null,
            tags: [],
            knowledgeDomains: [],
          },
          sources: [],
          replacesMemoryId: null,
          idempotencyKey: makeKey("idem-rr-c"),
        }),
      { isolationLevel: "repeatable read", accessMode: "read write" },
    );
    expect(rrCreate.ok).toBe(false);
    if (!rrCreate.ok) {
      expect(rrCreate.error._tag).toBe("StorageUnavailable");
      expect(rrCreate.error.reason).toContain("55000");
    }

    const t1 = must(
      await createMemory(rlsDb, owner, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Target 1 for swap replay",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("idem-t1"),
      }),
    );
    const rrTrans = await withRlsTransaction(
      rlsDb,
      owner,
      async (tx) =>
        transitionMemoryInTx(
          tx,
          owner,
          makeEmptyTransition(t1.record.id, "update", 1, {
            title: "RR transition must fail",
          }),
        ),
      { isolationLevel: "repeatable read", accessMode: "read write" },
    );
    expect(rrTrans.ok).toBe(false);
    if (!rrTrans.ok) {
      expect(rrTrans.error._tag).toBe("StorageUnavailable");
      expect(rrTrans.error.reason).toContain("55000");
    }

    const rrExtract = await withRlsTransaction(
      rlsDb,
      owner,
      async (tx) =>
        recordMemoryExtractionInTx(tx, owner, {
          conversationId: mainChannelId,
          scope: "conversation",
          captured: [{ messageId: msg.id, revision: 0 }],
          extractionUsage: VALID_EXTRACTION_USAGE,
          detectionUsage: null,
          candidates: [],
          idempotencyKey: makeKey("idem-rr-e"),
        }),
      { isolationLevel: "repeatable read", accessMode: "read write" },
    );
    expect(rrExtract.ok).toBe(false);
    if (!rrExtract.ok) {
      expect(rrExtract.error._tag).toBe("StorageUnavailable");
      expect(rrExtract.error.reason).toContain("55000");
    }

    const badPrefix = await createMemory(rlsDb, owner, {
      scope: "conversation",
      conversationId: mainChannelId,
      kind: "fact",
      requestedStatus: "active",
      content: {
        title: "Bad key prefix",
        summary: null,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
      sources: [],
      replacesMemoryId: null,
      idempotencyKey: must(parseIdempotencyKey(`extract:${randomUUID()}`)),
    });
    expect(badPrefix.ok).toBe(false);

    const propA = must(
      await createMemory(rlsDb, agentA, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "proposed",
        content: {
          title: "Swap proposal A",
          summary: "v1",
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: t1.record.id,
        idempotencyKey: makeKey("idem-propA"),
      }),
    );
    const propB = must(
      await createMemory(rlsDb, agentB, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "proposed",
        content: {
          title: "Swap proposal B",
          summary: "v1",
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: t1.record.id,
        idempotencyKey: makeKey("idem-propB"),
      }),
    );

    const swapKeyA = makeKey("idem-swap-winner-a");
    const swapKeyB = makeKey("idem-swap-winner-b");
    const [raceA, raceB] = await Promise.all([
      transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(propA.record.id, "confirm", 1, {
          expectedReplacedVersion: 1,
          idempotencyKey: swapKeyA,
        }),
      ),
      transitionMemory(
        rlsDb,
        wsAdmin,
        makeEmptyTransition(propB.record.id, "confirm", 1, {
          expectedReplacedVersion: 1,
          idempotencyKey: swapKeyB,
        }),
      ),
    ]);
    const winnerRes = raceA.ok ? raceA : raceB;
    const loserRes = raceA.ok ? raceB : raceA;
    expect(winnerRes.ok).toBe(true);
    expect(loserRes.ok).toBe(false);
    if (!winnerRes.ok) return;

    const winnerPrincipal = raceA.ok ? owner : wsAdmin;
    const winnerPropId = raceA.ok ? propA.record.id : propB.record.id;
    const winnerSwapKey = raceA.ok ? swapKeyA : swapKeyB;
    const originalSwap = winnerRes.value;

    const secondActive = must(
      await createMemory(rlsDb, owner, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Second active record superseded by live head",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("idem-second-act"),
      }),
    );
    must(
      await transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(secondActive.record.id, "supersede", 1, {
          relatedMemoryId: originalSwap.record.id,
        }),
      ),
    );
    must(
      await transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(originalSwap.record.id, "update", 2, {
          title: "Mutated after swap",
        }),
      ),
    );
    must(
      await transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(originalSwap.record.id, "dispute", 3, {
          reason: "Mutated dispute",
          claim: "Disputed after swap",
        }),
      ),
    );
    must(
      await transitionMemory(
        rlsDb,
        owner,
        makeEmptyTransition(originalSwap.record.id, "archive", 4),
      ),
    );

    const replayedSwap = must(
      await transitionMemory(
        rlsDb,
        winnerPrincipal,
        makeEmptyTransition(winnerPropId, "confirm", 1, {
          expectedReplacedVersion: 1,
          idempotencyKey: winnerSwapKey,
        }),
      ),
    );
    expect(replayedSwap.replayed).toBe(true);
    expect(replayedSwap.record).toEqual(originalSwap.record);
    expect(replayedSwap.replaced).toEqual(originalSwap.replaced);
    expect(replayedSwap.replaced?.id).toBe(t1.record.id);

    const extractKey = makeKey("idem-extract-replay");
    const firstExtract = must(
      await recordMemoryExtraction(rlsDb, owner, {
        conversationId: mainChannelId,
        scope: "conversation",
        captured: [{ messageId: msg.id, revision: 0 }],
        extractionUsage: VALID_EXTRACTION_USAGE,
        detectionUsage: VALID_DETECTION_USAGE,
        candidates: [
          {
            kind: "fact",
            title: "Extracted fact for replay",
            summary: null,
            body: "PostgreSQL 17 is used.",
            tags: [],
            knowledgeDomains: [],
            sourceMessageIds: [msg.id],
            replacesMemoryId: null,
          },
        ],
        idempotencyKey: extractKey,
      }),
    );
    expect(firstExtract.replayed).toBe(false);
    expect(firstExtract.records).toHaveLength(1);
    const extractedId = firstExtract.records[0]?.id;
    expect(extractedId).toBeDefined();
    if (extractedId !== undefined) {
      must(
        await transitionMemory(
          rlsDb,
          owner,
          makeEmptyTransition(extractedId, "confirm", 1),
        ),
      );
      must(
        await transitionMemory(
          rlsDb,
          owner,
          makeEmptyTransition(extractedId, "archive", 2),
        ),
      );
    }
    const replayedExtract = must(
      await findMemoryExtractionAndLoadMessages(rlsDb, owner, {
        conversationId: mainChannelId,
        scope: "conversation",
        messageIds: [msg.id],
        idempotencyKey: extractKey,
        maxTotalCodePoints: MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
      }),
    );
    expect(replayedExtract.kind).toBe("replayed");
    if (replayedExtract.kind === "replayed") {
      expect(replayedExtract.receipt.replayed).toBe(true);
      expect(replayedExtract.receipt.records).toEqual(firstExtract.records);
      expect(replayedExtract.receipt.extraction).toEqual(
        firstExtract.extraction,
      );
      expect(replayedExtract.receipt.conflictDetection).toEqual(
        firstExtract.conflictDetection,
      );
    }

    const crossTarget = must(
      await createMemory(rlsDb, owner, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Cross-store target",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("idem-xstore-t"),
      }),
    );

    for (const variant of ["empty", "nonempty"] as const) {
      for (const peer of ["create", "transition"] as const) {
        for (const order of ["extract-first", "peer-first"] as const) {
          const sharedKey = makeKey(`xstore-${variant}-${peer}-${order}`);
          const runExtract = () =>
            recordMemoryExtraction(rlsDb, owner, {
              conversationId: mainChannelId,
              scope: "conversation",
              captured: [{ messageId: msg.id, revision: 0 }],
              extractionUsage:
                variant === "empty"
                  ? {
                      ...VALID_EXTRACTION_USAGE,
                      status: "failed",
                      errorCode: "provider_error",
                      inputTokens: 0,
                      outputTokens: 0,
                    }
                  : VALID_EXTRACTION_USAGE,
              detectionUsage:
                variant === "empty" ? null : VALID_DETECTION_USAGE,
              candidates:
                variant === "empty"
                  ? []
                  : [
                      {
                        kind: "fact",
                        title: `Cross-store ${sharedKey}`,
                        summary: null,
                        body: null,
                        tags: [],
                        knowledgeDomains: [],
                        sourceMessageIds: [msg.id],
                        replacesMemoryId: null,
                      },
                    ],
              idempotencyKey: sharedKey,
            });
          const runPeer = async () => {
            if (peer === "create") {
              return createMemory(rlsDb, owner, {
                scope: "conversation",
                conversationId: mainChannelId,
                kind: "fact",
                requestedStatus: "active",
                content: {
                  title: `Peer create ${sharedKey}`,
                  summary: null,
                  body: null,
                  tags: [],
                  knowledgeDomains: [],
                },
                sources: [],
                replacesMemoryId: null,
                idempotencyKey: sharedKey,
              });
            }
            const cur = must(
              await getMemory(rlsDb, owner, crossTarget.record.id),
            );
            return transitionMemory(
              rlsDb,
              owner,
              makeEmptyTransition(
                crossTarget.record.id,
                "update",
                cur.record.currentVersion,
                {
                  title: `Peer update ${sharedKey}`,
                  idempotencyKey: sharedKey,
                },
              ),
            );
          };

          const [r1, r2] =
            order === "extract-first"
              ? await Promise.all([runExtract(), runPeer()])
              : await Promise.all([runPeer(), runExtract()]);
          const okCount = [r1, r2].filter((r) => r.ok).length;
          const conflictCount = [r1, r2].filter(
            (r) => !r.ok && r.error._tag === "IdempotencyConflict",
          ).length;
          expect(okCount).toBe(1);
          expect(conflictCount).toBe(1);
        }
      }
    }

    const tempMember = await seedEphemeralHuman("idem-vis-check");
    const visKey = makeKey("idem-vis");
    must(
      await createMemory(rlsDb, tempMember.principal, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Before leaving channel",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: visKey,
      }),
    );
    await admin`
      update public.conversation_members
      set revoked_at = now()
      where workspace_id = ${wsId}::uuid
        and conversation_id = ${mainChannelId}::uuid
        and participant_id = ${tempMember.participantId}::uuid
    `;
    const afterLeaveReplay = await createMemory(rlsDb, tempMember.principal, {
      scope: "conversation",
      conversationId: mainChannelId,
      kind: "fact",
      requestedStatus: "active",
      content: {
        title: "Before leaving channel",
        summary: null,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
      sources: [],
      replacesMemoryId: null,
      idempotencyKey: visKey,
    });
    expect(afterLeaveReplay.ok).toBe(false);
    if (!afterLeaveReplay.ok) {
      expect(["ConversationUnavailable", "Forbidden"]).toContain(
        afterLeaveReplay.error._tag,
      );
    }
  });

  test("[control:b15-sources-provenance] write-time citation checks and SQL access_lost-first redaction", async () => {
    const srcMsg = must(
      await appendMessage(rlsDb, owner, {
        conversationId: secondChannelId,
        blocks: [{ type: "text", text: "Cited source message" }],
        idempotencyKey: makeKey("src-msg"),
      }),
    );
    const privMsg = must(
      await appendMessage(rlsDb, owner, {
        conversationId: privateChannelId,
        blocks: [{ type: "text", text: "Private source message" }],
        idempotencyKey: makeKey("src-priv-msg"),
      }),
    );
    const artId = generateArtefactId();
    const artVerId = generateArtefactVersionId();
    const artBytes = new TextEncoder().encode("source artefact content");
    must(
      await publishArtefactVersion(rlsDb, owner, {
        conversationId: secondChannelId,
        artefactId: artId,
        versionId: artVerId,
        isNewArtefact: true,
        requestId: null,
        sourceMessageId: null,
        title: "Evidence Spec",
        description: null,
        filename: "evidence.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: artBytes.byteLength,
        sha256: computeSha256Hex(artBytes),
        idempotencyKey: makeKey("src-art"),
      }),
    );
    await admin`
      update public.artefact_versions
      set scan_status = 'clean', scanned_at = now()
      where workspace_id = ${wsId}::uuid and id = ${artVerId}::uuid
    `;
    const kr = must(
      await askKnowledge(rlsDb, owner, {
        conversationId: secondChannelId,
        recipientParticipantId: agentAPartId,
        question: "Which version of Postgres?",
        purpose: "Verify source provenance",
        domains: ["platform"],
        sourcesRequested: false,
        followUpAllowed: true,
        persistencePreference: "none",
        expiresInSeconds: 3600,
        idempotencyKey: makeKey("src-kr"),
      }),
    );

    const badPrivCite = await createMemory(rlsDb, agentA, {
      scope: "conversation",
      conversationId: mainChannelId,
      kind: "fact",
      requestedStatus: "active",
      content: {
        title: "Cannot cite invisible message",
        summary: null,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
      sources: [{ kind: "message", messageId: privMsg.id }],
      replacesMemoryId: null,
      idempotencyKey: makeKey("src-bad-priv"),
    });
    expect(badPrivCite.ok).toBe(false);

    const rec = must(
      await createMemory(rlsDb, agentA, {
        scope: "conversation",
        conversationId: mainChannelId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Record with all four source kinds",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [
          { kind: "message", messageId: srcMsg.id },
          { kind: "artefact_version", artefactVersionId: artVerId },
          { kind: "knowledge_request", knowledgeRequestId: kr.request.id },
          { kind: "url", url: "https://example.com/spec" },
        ],
        replacesMemoryId: null,
        idempotencyKey: makeKey("src-all-4"),
      }),
    );

    const fullDetail = must(await getMemory(rlsDb, agentA, rec.record.id));
    expect(fullDetail.latestSources).toHaveLength(4);
    expect(fullDetail.latestSources.every((s) => !s.redacted)).toBe(true);

    const noMsgDetail = must(
      await getMemory(rlsDb, agentNoMsgRead, rec.record.id),
    );
    expect(noMsgDetail.latestSources[0]).toEqual({
      index: 0,
      redacted: true,
      reason: "access_lost",
    });
    expect(noMsgDetail.latestSources[1]?.redacted).toBe(false);

    const noArtDetail = must(
      await getMemory(rlsDb, agentNoArtRead, rec.record.id),
    );
    expect(noArtDetail.latestSources[1]).toEqual({
      index: 1,
      redacted: true,
      reason: "access_lost",
    });

    const noKnowDetail = must(
      await getMemory(rlsDb, agentNoKnowRead, rec.record.id),
    );
    expect(noKnowDetail.latestSources[2]).toEqual({
      index: 2,
      redacted: true,
      reason: "access_lost",
    });

    const nonMemberOfSecond = must(
      await getMemory(rlsDb, agentB, rec.record.id),
    );
    expect(nonMemberOfSecond.latestSources[0]).toEqual({
      index: 0,
      redacted: true,
      reason: "access_lost",
    });
    expect(nonMemberOfSecond.latestSources[1]).toEqual({
      index: 1,
      redacted: true,
      reason: "access_lost",
    });
    expect(nonMemberOfSecond.latestSources[2]).toEqual({
      index: 2,
      redacted: true,
      reason: "access_lost",
    });
    expect(nonMemberOfSecond.latestSources[3]).toEqual({
      index: 3,
      redacted: false,
      kind: "url",
      url: "https://example.com/spec",
      verified: false,
    });

    must(
      await deleteMessage(rlsDb, owner, {
        conversationId: secondChannelId,
        messageId: srcMsg.id,
      }),
    );
    const deletedForMember = must(
      await getMemory(rlsDb, agentA, rec.record.id),
    );
    expect(deletedForMember.latestSources[0]).toEqual({
      index: 0,
      redacted: true,
      reason: "deleted",
    });
    const deletedForNonMember = must(
      await getMemory(rlsDb, agentB, rec.record.id),
    );
    expect(deletedForNonMember.latestSources[0]).toEqual({
      index: 0,
      redacted: true,
      reason: "access_lost",
    });

    await admin.begin(async (tx) => {
      await tx`alter table public.artefacts disable trigger user`;
      await tx`
        update public.artefacts
        set restricted_to_participant_id = ${ownerPartId}::uuid
        where workspace_id = ${wsId}::uuid and id = ${artId}::uuid
      `;
      await tx`alter table public.artefacts enable trigger user`;
    });
    const restrictedForAgentA = must(
      await getMemory(rlsDb, agentA, rec.record.id),
    );
    expect(restrictedForAgentA.latestSources[1]).toEqual({
      index: 1,
      redacted: true,
      reason: "access_lost",
    });

    await admin.begin(async (tx) => {
      await tx`alter table public.artefacts disable trigger user`;
      await tx`
        update public.artefacts
        set restricted_to_participant_id = null
        where workspace_id = ${wsId}::uuid and id = ${artId}::uuid
      `;
      await tx`alter table public.artefacts enable trigger user`;
    });
    await admin`
      update public.artefact_versions
      set revoked_at = now(), revoked_by_participant_id = ${ownerPartId}::uuid
      where workspace_id = ${wsId}::uuid and id = ${artVerId}::uuid
    `;
    const revokedForAgentA = must(
      await getMemory(rlsDb, agentA, rec.record.id),
    );
    expect(revokedForAgentA.latestSources[1]).toEqual({
      index: 1,
      redacted: true,
      reason: "revoked",
    });
  });

  test("[control:b15-fts-bounds] [control:b15-fts-ranking] [control:b15-fts-cursor] [control:b15-search-no-leak] weighted FTS bounds, ranking, exact microsecond cursor, and zero personal leak", async () => {
    const tagSeed = `ftsprobe${randomUUID().replaceAll("-", "").slice(0, 8)}`;

    const distinctBody = Array.from(
      { length: 1200 },
      (_, i) => `tok${i}x`,
    ).join(" ");
    const maxDistinct = must(
      await createMemory(rlsDb, owner, {
        scope: "workspace",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: `${tagSeed} ${"a".repeat(180)}`,
          summary: `${tagSeed} ${"b".repeat(950)}`,
          body: `${tagSeed} ${distinctBody}`.slice(0, 16000),
          tags: Array.from(
            { length: 16 },
            (_, i) => `tag-${i}-${"x".repeat(50)}`,
          ),
          knowledgeDomains: Array.from(
            { length: 8 },
            (_, i) => `dom-${i}-${"y".repeat(50)}`,
          ),
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-max-dist"),
      }),
    );
    expect(maxDistinct.record.version).toBe(1);

    const hanUnbroken = must(
      await createMemory(rlsDb, owner, {
        scope: "workspace",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: `Han limit test ${tagSeed} 🚀`,
          summary: null,
          body: "漢".repeat(16000),
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-han"),
      }),
    );
    expect(hanUnbroken.record.version).toBe(1);
    const hanProbe = must(
      await searchMemories(rlsDb, owner, {
        text: "漢".repeat(10),
        filters: {
          scope: "workspace",
          conversationId: null,
          kinds: null,
          statuses: ["active"],
          tags: null,
          knowledgeDomains: null,
        },
        limit: 10,
        cursor: null,
      }),
    );
    expect(
      hanProbe.hits.some((h) => h.record.id === hanUnbroken.record.id),
    ).toBe(false);

    const rankWord = `zephyr${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const titleHit = must(
      await createMemory(rlsDb, owner, {
        scope: "workspace",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: `Title matches ${rankWord}`,
          summary: "plain summary",
          body: "plain body",
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-rank-a"),
      }),
    );
    const summaryHit = must(
      await createMemory(rlsDb, owner, {
        scope: "workspace",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Plain title one",
          summary: `Summary matches ${rankWord}`,
          body: "plain body",
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-rank-b"),
      }),
    );
    const bodyHit = must(
      await createMemory(rlsDb, owner, {
        scope: "workspace",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Plain title two",
          summary: "plain summary",
          body: `Body matches ${rankWord}`,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-rank-c"),
      }),
    );
    const rankedRes = must(
      await searchMemories(rlsDb, owner, {
        text: rankWord,
        filters: {
          scope: "workspace",
          conversationId: null,
          kinds: null,
          statuses: ["active"],
          tags: null,
          knowledgeDomains: null,
        },
        limit: 10,
        cursor: null,
      }),
    );
    expect(rankedRes.hits.map((h) => h.record.id)).toEqual([
      titleHit.record.id,
      summaryHit.record.id,
      bodyHit.record.id,
    ]);

    const kindToken = `quartz${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const decisionNoWord = must(
      await createMemory(rlsDb, owner, {
        scope: "workspace",
        conversationId: null,
        kind: "decision",
        requestedStatus: "active",
        content: {
          title: `Adopt ${kindToken}`,
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-kind-d"),
      }),
    );
    const kindRes = must(
      await searchMemories(rlsDb, owner, {
        text: `decision ${kindToken}`,
        filters: {
          scope: "workspace",
          conversationId: null,
          kinds: null,
          statuses: ["active"],
          tags: null,
          knowledgeDomains: null,
        },
        limit: 10,
        cursor: null,
      }),
    );
    expect(
      kindRes.hits.some((h) => h.record.id === decisionNoWord.record.id),
    ).toBe(true);

    const curWord = `curtok${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const c1 = must(
      await createMemory(rlsDb, owner, {
        scope: "workspace",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: `Exact tie ${curWord}`,
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-cur-1"),
      }),
    );
    const c2 = must(
      await createMemory(rlsDb, owner, {
        scope: "workspace",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: `Exact tie ${curWord}`,
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-cur-2"),
      }),
    );
    await admin.begin(async (tx) => {
      await tx`alter table public.memory_records disable trigger user`;
      await tx`
        update public.memory_records
        set updated_at = '2026-12-15T12:00:00.000002Z'::timestamptz
        where id = ${c1.record.id}::uuid
      `;
      await tx`
        update public.memory_records
        set updated_at = '2026-12-15T12:00:00.000001Z'::timestamptz
        where id = ${c2.record.id}::uuid
      `;
      await tx`alter table public.memory_records enable trigger user`;
    });
    const page1 = must(
      await searchMemories(rlsDb, owner, {
        text: curWord,
        filters: {
          scope: "workspace",
          conversationId: null,
          kinds: null,
          statuses: ["active"],
          tags: null,
          knowledgeDomains: null,
        },
        limit: 1,
        cursor: null,
      }),
    );
    expect(page1.hits.map((h) => h.record.id)).toEqual([c1.record.id]);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = must(
      await searchMemories(rlsDb, owner, {
        text: curWord,
        filters: {
          scope: "workspace",
          conversationId: null,
          kinds: null,
          statuses: ["active"],
          tags: null,
          knowledgeDomains: null,
        },
        limit: 1,
        cursor: page1.nextCursor,
      }),
    );
    expect(page2.hits.map((h) => h.record.id)).toEqual([c2.record.id]);
    expect(page2.nextCursor).toBeNull();

    const validHash = "a".repeat(64);
    for (const badRank of ["NaN", "Infinity", "-1", "1e+39", "1e-50"]) {
      const encoded = Buffer.from(
        JSON.stringify({
          v: 1,
          r: badRank,
          u: "2026-12-15T12:00:00.000001Z",
          i: c1.record.id,
          h: validHash,
        }),
        "utf8",
      ).toString("base64url");
      expect(decodeMemorySearchCursor(encoded, validHash).ok).toBe(false);
    }
    const badFrac = Buffer.from(
      JSON.stringify({
        v: 1,
        r: "0.5",
        u: "2026-12-15T12:00:00.0000001Z",
        i: c1.record.id,
        h: validHash,
      }),
      "utf8",
    ).toString("base64url");
    expect(decodeMemorySearchCursor(badFrac, validHash).ok).toBe(false);
    const validCursor = encodeMemorySearchCursor({
      rankText: "0.5",
      updatedAtText: "2026-12-15T12:00:00.000001Z",
      id: c1.record.id,
      queryHash: validHash,
    });
    expect(decodeMemorySearchCursor(validCursor, "b".repeat(64)).ok).toBe(
      false,
    );

    const leakToken = `noleak${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const beforeLeak = must(
      await searchMemories(rlsDb, owner, {
        text: leakToken,
        filters: {
          scope: null,
          conversationId: null,
          kinds: null,
          statuses: ["active"],
          tags: null,
          knowledgeDomains: null,
        },
        limit: 10,
        cursor: null,
      }),
    );
    must(
      await createMemory(rlsDb, member, {
        scope: "personal",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: `Foreign personal ${leakToken}`,
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: makeKey("fts-noleak"),
      }),
    );
    const afterLeak = must(
      await searchMemories(rlsDb, owner, {
        text: leakToken,
        filters: {
          scope: null,
          conversationId: null,
          kinds: null,
          statuses: ["active"],
          tags: null,
          knowledgeDomains: null,
        },
        limit: 10,
        cursor: null,
      }),
    );
    expect(afterLeak).toEqual(beforeLeak);
    expect(afterLeak.hits).toHaveLength(0);
  });

  test("[control:b15-extract-binding] Tx 2 rejects edited message, deleted message, unrelated citation, and 21 citations with zero writes in all four tables", async () => {
    const mEdit = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        blocks: [{ type: "text", text: "Fact: Original text" }],
        idempotencyKey: makeKey("ext-edit"),
      }),
    );
    const mDel = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        blocks: [{ type: "text", text: "Fact: Soon deleted" }],
        idempotencyKey: makeKey("ext-del"),
      }),
    );
    const mOther = must(
      await appendMessage(rlsDb, owner, {
        conversationId: secondChannelId,
        blocks: [{ type: "text", text: "Fact: Other channel" }],
        idempotencyKey: makeKey("ext-other"),
      }),
    );

    const snapshotCounts = async () => {
      const [rec, ver, usage, aud] = await Promise.all([
        admin<
          { readonly c: string }[]
        >`select count(*)::text as c from public.memory_records where workspace_id = ${wsId}::uuid`,
        admin<
          { readonly c: string }[]
        >`select count(*)::text as c from public.memory_versions where workspace_id = ${wsId}::uuid`,
        admin<
          { readonly c: string }[]
        >`select count(*)::text as c from private.ai_usage_events where workspace_id = ${wsId}::uuid`,
        admin<
          { readonly c: string }[]
        >`select count(*)::text as c from public.audit_events where workspace_id = ${wsId}::uuid`,
      ]);
      return {
        rec: Number(rec[0]?.c ?? "0"),
        ver: Number(ver[0]?.c ?? "0"),
        usage: Number(usage[0]?.c ?? "0"),
        aud: Number(aud[0]?.c ?? "0"),
      };
    };

    must(
      await editMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        messageId: mEdit.id,
        blocks: [{ type: "text", text: "Fact: Edited text" }],
        mentionParticipantIds: [],
        expectedRevision: 0,
      }),
    );
    const beforeEditFail = await snapshotCounts();
    const editRes = await recordMemoryExtraction(rlsDb, owner, {
      conversationId: mainChannelId,
      scope: "conversation",
      captured: [{ messageId: mEdit.id, revision: 0 }],
      extractionUsage: VALID_EXTRACTION_USAGE,
      detectionUsage: VALID_DETECTION_USAGE,
      candidates: [
        {
          kind: "fact",
          title: "Should fail on edit",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sourceMessageIds: [mEdit.id],
          replacesMemoryId: null,
        },
      ],
      idempotencyKey: makeKey("ext-bind-edit"),
    });
    expect(editRes.ok).toBe(false);
    if (!editRes.ok) expect(editRes.error._tag).toBe("Conflict");
    expect(await snapshotCounts()).toEqual(beforeEditFail);

    must(
      await deleteMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        messageId: mDel.id,
      }),
    );
    const beforeDelFail = await snapshotCounts();
    const delRes = await recordMemoryExtraction(rlsDb, owner, {
      conversationId: mainChannelId,
      scope: "conversation",
      captured: [{ messageId: mDel.id, revision: 0 }],
      extractionUsage: VALID_EXTRACTION_USAGE,
      detectionUsage: VALID_DETECTION_USAGE,
      candidates: [
        {
          kind: "fact",
          title: "Should fail on delete",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sourceMessageIds: [mDel.id],
          replacesMemoryId: null,
        },
      ],
      idempotencyKey: makeKey("ext-bind-del"),
    });
    expect(delRes.ok).toBe(false);
    if (!delRes.ok) expect(delRes.error._tag).toBe("Conflict");
    expect(await snapshotCounts()).toEqual(beforeDelFail);

    const mGood = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        blocks: [{ type: "text", text: "Fact: Stable message" }],
        idempotencyKey: makeKey("ext-good"),
      }),
    );
    const beforeUnrelated = await snapshotCounts();
    const unrelatedRes = await recordMemoryExtraction(rlsDb, owner, {
      conversationId: mainChannelId,
      scope: "conversation",
      captured: [{ messageId: mGood.id, revision: 0 }],
      extractionUsage: VALID_EXTRACTION_USAGE,
      detectionUsage: VALID_DETECTION_USAGE,
      candidates: [
        {
          kind: "fact",
          title: "Unrelated citation",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sourceMessageIds: [mOther.id],
          replacesMemoryId: null,
        },
      ],
      idempotencyKey: makeKey("ext-bind-unrel"),
    });
    expect(unrelatedRes.ok).toBe(false);
    if (!unrelatedRes.ok) expect(unrelatedRes.error._tag).toBe("InvalidInput");
    expect(await snapshotCounts()).toEqual(beforeUnrelated);

    const twentyOneMsgs: MessageId[] = [];
    for (let i = 0; i < 21; i += 1) {
      const m = must(
        await appendMessage(rlsDb, owner, {
          conversationId: mainChannelId,
          blocks: [{ type: "text", text: `Msg ${i}` }],
          idempotencyKey: makeKey(`ext-21-${i}`),
        }),
      );
      twentyOneMsgs.push(m.id);
    }
    const sorted21 = [...twentyOneMsgs].sort();
    const firstMsgId = sorted21[0];
    if (firstMsgId === undefined) throw new Error("expected 21 messages");
    const before21 = await snapshotCounts();
    const res21 = await recordMemoryExtraction(rlsDb, owner, {
      conversationId: mainChannelId,
      scope: "conversation",
      captured: sorted21.map((messageId) => ({ messageId, revision: 0 })),
      extractionUsage: VALID_EXTRACTION_USAGE,
      detectionUsage: VALID_DETECTION_USAGE,
      candidates: [
        {
          kind: "fact",
          title: "21 citations",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
          sourceMessageIds: [firstMsgId, ...sorted21.slice(1)],
          replacesMemoryId: null,
        },
      ],
      idempotencyKey: makeKey("ext-bind-21"),
    });
    expect(res21.ok).toBe(false);
    if (!res21.ok) expect(res21.error._tag).toBe("InvalidInput");
    expect(await snapshotCounts()).toEqual(before21);
  });

  test("[control:b15-erasure-race] 36-run erasure race matrix across all 9 personal actions x 2 orders x 2 endings produces 0 40P01, 0 23505, and 0 orphans", async () => {
    const actions = [
      "create",
      "update",
      "extract",
      "dispute",
      "resolve",
      "supersede",
      "archive",
      "confirm",
      "reject",
    ] as const;

    const extractMsg = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        blocks: [{ type: "text", text: "Fact: Erasure race source" }],
        idempotencyKey: makeKey("er-src"),
      }),
    );

    let runsCompleted = 0;
    let gateCounter = 710000;

    for (const action of actions) {
      for (const order of ["write-first", "revoke-first"] as const) {
        for (const ending of ["commit", "rollback"] as const) {
          const actor = await seedEphemeralHuman(
            `er-${action}-${order}-${ending}`,
          );

          let targetId: MemoryId | null = null;
          let targetVersion = 1;
          let relatedId: MemoryId | null = null;

          if (
            action === "update" ||
            action === "dispute" ||
            action === "archive" ||
            action === "supersede"
          ) {
            const seed = must(
              await createMemory(rlsDb, actor.principal, {
                scope: "personal",
                conversationId: null,
                kind: "fact",
                requestedStatus: "active",
                content: {
                  title: "Seed active personal",
                  summary: null,
                  body: null,
                  tags: [],
                  knowledgeDomains: [],
                },
                sources: [],
                replacesMemoryId: null,
                idempotencyKey: makeKey("er-seed"),
              }),
            );
            targetId = seed.record.id;
            if (action === "supersede") {
              const repl = must(
                await createMemory(rlsDb, actor.principal, {
                  scope: "personal",
                  conversationId: null,
                  kind: "fact",
                  requestedStatus: "active",
                  content: {
                    title: "Seed replacement personal",
                    summary: null,
                    body: null,
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sources: [],
                  replacesMemoryId: null,
                  idempotencyKey: makeKey("er-repl"),
                }),
              );
              relatedId = repl.record.id;
            }
          } else if (action === "resolve") {
            const seed = must(
              await createMemory(rlsDb, actor.principal, {
                scope: "personal",
                conversationId: null,
                kind: "fact",
                requestedStatus: "active",
                content: {
                  title: "Seed disputed personal",
                  summary: null,
                  body: null,
                  tags: [],
                  knowledgeDomains: [],
                },
                sources: [],
                replacesMemoryId: null,
                idempotencyKey: makeKey("er-res-seed"),
              }),
            );
            must(
              await transitionMemory(
                rlsDb,
                actor.principal,
                makeEmptyTransition(seed.record.id, "dispute", 1, {
                  reason: "Erasure seed dispute",
                  claim: "Dispute to resolve",
                }),
              ),
            );
            targetId = seed.record.id;
            targetVersion = 2;
          } else if (action === "confirm" || action === "reject") {
            const seed = must(
              await createMemory(rlsDb, actor.principal, {
                scope: "personal",
                conversationId: null,
                kind: "fact",
                requestedStatus: "proposed",
                content: {
                  title: "Seed proposed personal",
                  summary: null,
                  body: null,
                  tags: [],
                  knowledgeDomains: [],
                },
                sources: [],
                replacesMemoryId: null,
                idempotencyKey: makeKey("er-prop-seed"),
              }),
            );
            targetId = seed.record.id;
          }

          const runPersonalWrite = async (
            tx: Parameters<Parameters<typeof withRlsTransaction>[2]>[0],
          ): Promise<
            | { readonly ok: true; readonly value: true }
            | { readonly ok: false; readonly error: MemoryDbFailure }
          > => {
            const toUnit = <V>(
              res:
                | { readonly ok: true; readonly value: V }
                | { readonly ok: false; readonly error: MemoryDbFailure },
            ):
              | { readonly ok: true; readonly value: true }
              | { readonly ok: false; readonly error: MemoryDbFailure } =>
              res.ok ? { ok: true, value: true } : res;
            switch (action) {
              case "create":
                return toUnit(
                  await createMemoryInTx(tx, actor.principal, {
                    scope: "personal",
                    conversationId: null,
                    kind: "fact",
                    requestedStatus: "active",
                    content: {
                      title: "Race create personal",
                      summary: null,
                      body: null,
                      tags: [],
                      knowledgeDomains: [],
                    },
                    sources: [],
                    replacesMemoryId: null,
                    idempotencyKey: makeKey("er-act-c"),
                  }),
                );
              case "extract":
                return toUnit(
                  await recordMemoryExtractionInTx(tx, actor.principal, {
                    conversationId: mainChannelId,
                    scope: "personal",
                    captured: [{ messageId: extractMsg.id, revision: 0 }],
                    extractionUsage: VALID_EXTRACTION_USAGE,
                    detectionUsage: VALID_DETECTION_USAGE,
                    candidates: [
                      {
                        kind: "fact",
                        title: "Race extract personal",
                        summary: null,
                        body: null,
                        tags: [],
                        knowledgeDomains: [],
                        sourceMessageIds: [extractMsg.id],
                        replacesMemoryId: null,
                      },
                    ],
                    idempotencyKey: makeKey("er-act-e"),
                  }),
                );
              case "update":
              case "dispute":
              case "resolve":
              case "supersede":
              case "archive":
              case "confirm":
              case "reject": {
                if (targetId === null) throw new Error("missing targetId");
                return toUnit(
                  await transitionMemoryInTx(
                    tx,
                    actor.principal,
                    makeEmptyTransition(targetId, action, targetVersion, {
                      title: action === "update" ? "Race updated" : null,
                      reason: action === "dispute" ? "Race reason" : null,
                      claim: action === "dispute" ? "Race claim" : null,
                      resolution: action === "resolve" ? "kept" : null,
                      relatedMemoryId: relatedId,
                    }),
                  ),
                );
              }
            }
          };

          const gateKey = ++gateCounter;
          const gateConn = await admin.reserve();
          await gateConn`select pg_advisory_lock(${gateKey})`;

          let firstReadyResolve: (() => void) | null = null;
          const firstReady = new Promise<void>((resolve) => {
            firstReadyResolve = resolve;
          });

          const sawSqlError = (err: unknown): string | null => {
            if (typeof err === "object" && err !== null && "code" in err) {
              return String(err.code);
            }
            return null;
          };

          try {
            if (order === "write-first") {
              const p1 = withRlsTransaction(
                rlsDb,
                actor.principal,
                async (tx) => {
                  const res = await runPersonalWrite(tx).finally(() => {
                    firstReadyResolve?.();
                  });
                  await tx.execute(
                    sql`select pg_advisory_xact_lock(${gateKey})`,
                  );
                  if (ending === "rollback") {
                    throw new Error("INTENTIONAL_ROLLBACK");
                  }
                  return res;
                },
              ).catch((err: unknown) => {
                const code = sawSqlError(err);
                expect(code).not.toBe("40P01");
                expect(code).not.toBe("23505");
                return null;
              });

              await firstReady;
              const p2 = admin`
                update public.participants
                set revoked_at = now()
                where workspace_id = ${wsId}::uuid
                  and id = ${actor.participantId}::uuid
              `.catch((err: unknown) => {
                const code = sawSqlError(err);
                expect(code).not.toBe("40P01");
                expect(code).not.toBe("23505");
                throw err;
              });

              await waitForRowLockWait(admin, 1200);
              await gateConn`select pg_advisory_unlock(${gateKey})`;
              await Promise.all([p1, p2]);

              const finalCounts = await countParticipantPersonalRows(
                admin,
                wsId,
                actor.participantId,
              );
              expect(finalCounts.records).toBe(0);
              expect(finalCounts.versions).toBe(0);
              expect(finalCounts.conflicts).toBe(0);
            } else {
              const p1 = admin
                .begin("isolation level read committed", async (tx) => {
                  await tx`
                    update public.participants
                    set revoked_at = now()
                    where workspace_id = ${wsId}::uuid
                      and id = ${actor.participantId}::uuid
                  `;
                  firstReadyResolve?.();
                  await tx`select pg_advisory_xact_lock(${gateKey})`;
                  if (ending === "rollback") {
                    throw new Error("INTENTIONAL_ROLLBACK");
                  }
                })
                .catch((err: unknown) => {
                  const code = sawSqlError(err);
                  expect(code).not.toBe("40P01");
                  expect(code).not.toBe("23505");
                  if (
                    !(err instanceof Error) ||
                    err.message !== "INTENTIONAL_ROLLBACK"
                  ) {
                    throw err;
                  }
                });

              await firstReady;
              const p2 = withRlsTransaction(
                rlsDb,
                actor.principal,
                async (tx) => runPersonalWrite(tx),
              );

              await waitForRowLockWait(admin, 1200);
              await gateConn`select pg_advisory_unlock(${gateKey})`;
              const [, writeResult] = await Promise.all([p1, p2]);

              const finalCounts = await countParticipantPersonalRows(
                admin,
                wsId,
                actor.participantId,
              );
              if (ending === "commit") {
                expect(writeResult.ok).toBe(false);
                expect(finalCounts.records).toBe(0);
                expect(finalCounts.versions).toBe(0);
                expect(finalCounts.conflicts).toBe(0);
              } else {
                if (!writeResult.ok) {
                  throw new Error(
                    `revoke-first rollback failed for ${action}: ${JSON.stringify(writeResult.error)}`,
                  );
                }
                expect(writeResult.ok).toBe(true);
                expect(finalCounts.records).toBeGreaterThanOrEqual(1);
                expect(finalCounts.versions).toBeGreaterThanOrEqual(1);
              }
            }
            runsCompleted += 1;
          } finally {
            await gateConn`select pg_advisory_unlock_all()`.catch(() => {});
            gateConn.release();
          }
        }
      }
    }
    expect(runsCompleted).toBe(36);
  }, 60000);

  test("[control:b15-no-deadlock] 13 cross-door concurrency pairs x 2 orders = 26 runs commit with 0 40P01 deadlocks and 0 23505", async () => {
    const srcMsg1 = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        blocks: [{ type: "text", text: "Deadlock source in main" }],
        idempotencyKey: makeKey("nd-m1"),
      }),
    );
    const srcMsg2 = must(
      await appendMessage(rlsDb, owner, {
        conversationId: secondChannelId,
        blocks: [{ type: "text", text: "Deadlock source in second" }],
        idempotencyKey: makeKey("nd-m2"),
      }),
    );

    const assertNoDeadlockError = (res: unknown): void => {
      if (
        typeof res === "object" &&
        res !== null &&
        "ok" in res &&
        res.ok === false &&
        "error" in res &&
        typeof res.error === "object" &&
        res.error !== null &&
        "reason" in res.error &&
        typeof res.error.reason === "string"
      ) {
        expect(res.error.reason).not.toContain("40P01");
        expect(res.error.reason).not.toContain("23505");
        expect(res.error.reason.toLowerCase()).not.toContain("deadlock");
      }
    };

    const runPair = async (
      a: () => Promise<unknown>,
      b: () => Promise<unknown>,
      reverse: boolean,
    ): Promise<void> => {
      const [r1, r2] = reverse
        ? await Promise.all([b(), a()])
        : await Promise.all([a(), b()]);
      assertNoDeadlockError(r1);
      assertNoDeadlockError(r2);
    };

    let runs = 0;

    for (const reverse of [false, true] as const) {
      {
        const rec = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND dispute-resolve",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-1"),
          }),
        );
        must(
          await transitionMemory(
            rlsDb,
            owner,
            makeEmptyTransition(rec.record.id, "dispute", 1, {
              reason: "ND dispute",
              claim: "c",
            }),
          ),
        );
        await runPair(
          () =>
            transitionMemory(
              rlsDb,
              member,
              makeEmptyTransition(rec.record.id, "dispute", 2, {
                reason: "ND dispute 2",
                claim: "c2",
              }),
            ),
          () =>
            transitionMemory(
              rlsDb,
              owner,
              makeEmptyTransition(rec.record.id, "resolve", 2, {
                resolution: "kept",
              }),
            ),
          reverse,
        );
        runs += 1;
      }

      {
        const recA = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND cross A",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-2a"),
          }),
        );
        const recB = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND cross B",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-2b"),
          }),
        );
        await runPair(
          () =>
            transitionMemory(
              rlsDb,
              owner,
              makeEmptyTransition(recA.record.id, "supersede", 1, {
                relatedMemoryId: recB.record.id,
              }),
            ),
          () =>
            transitionMemory(
              rlsDb,
              member,
              makeEmptyTransition(recB.record.id, "supersede", 1, {
                relatedMemoryId: recA.record.id,
              }),
            ),
          reverse,
        );
        runs += 1;
      }

      {
        const target = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND swap target",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-3t"),
          }),
        );
        const prop = must(
          await createMemory(rlsDb, agentA, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "proposed",
            content: {
              title: "ND swap prop",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: target.record.id,
            idempotencyKey: makeKey("nd-3p"),
          }),
        );
        await runPair(
          () =>
            transitionMemory(
              rlsDb,
              owner,
              makeEmptyTransition(prop.record.id, "confirm", 1, {
                expectedReplacedVersion: 1,
              }),
            ),
          () =>
            transitionMemory(
              rlsDb,
              member,
              makeEmptyTransition(target.record.id, "dispute", 1, {
                reason: "ND dispute target",
                claim: "Dispute target",
              }),
            ),
          reverse,
        );
        runs += 1;
      }

      {
        const mem = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND handoff attach",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-4m"),
          }),
        );
        await runPair(
          () =>
            createHandoff(rlsDb, owner, {
              conversationId: mainChannelId,
              recipientParticipantId: memberPartId,
              requestId: null,
              title: "ND attach handoff",
              objective: "Obj",
              summary: "Sum",
              expectedResult: "Out",
              decisions: [],
              constraints: [],
              openQuestions: [],
              citations: [],
              items: [
                {
                  itemKind: "message",
                  sourceConversationId: mainChannelId,
                  messageId: srcMsg1.id,
                  note: null,
                },
              ],
              memories: [
                { memoryId: mem.record.id, expectedVersion: 1, note: null },
              ],
              idempotencyKey: makeKey("nd-4h"),
            }),
          () =>
            transitionMemory(
              rlsDb,
              member,
              makeEmptyTransition(mem.record.id, "archive", 1),
            ),
          reverse,
        );
        runs += 1;
      }

      {
        const pinInC1 = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND pin C1",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-5m"),
          }),
        );
        await runPair(
          () =>
            createHandoff(rlsDb, owner, {
              conversationId: secondChannelId,
              recipientParticipantId: memberPartId,
              requestId: null,
              title: "H1 return C2 pin C1",
              objective: "Obj",
              summary: "Sum",
              expectedResult: "Out",
              decisions: [],
              constraints: [],
              openQuestions: [],
              citations: [],
              items: [
                {
                  itemKind: "message",
                  sourceConversationId: secondChannelId,
                  messageId: srcMsg2.id,
                  note: null,
                },
              ],
              memories: [
                { memoryId: pinInC1.record.id, expectedVersion: 1, note: null },
              ],
              idempotencyKey: makeKey("nd-5h1"),
            }),
          () =>
            createHandoff(rlsDb, member, {
              conversationId: mainChannelId,
              recipientParticipantId: ownerPartId,
              requestId: null,
              title: "H2 return C1 item C2",
              objective: "Obj",
              summary: "Sum",
              expectedResult: "Out",
              decisions: [],
              constraints: [],
              openQuestions: [],
              citations: [],
              items: [
                {
                  itemKind: "message",
                  sourceConversationId: secondChannelId,
                  messageId: srcMsg2.id,
                  note: null,
                },
              ],
              memories: [],
              idempotencyKey: makeKey("nd-5h2"),
            }),
          reverse,
        );
        runs += 1;
      }

      {
        const rec = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND key6",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-6seed"),
          }),
        );
        const k = makeKey("nd-6k");
        await runPair(
          () =>
            createMemory(rlsDb, owner, {
              scope: "conversation",
              conversationId: mainChannelId,
              kind: "fact",
              requestedStatus: "active",
              content: {
                title: "ND key6 create",
                summary: null,
                body: null,
                tags: [],
                knowledgeDomains: [],
              },
              sources: [],
              replacesMemoryId: null,
              idempotencyKey: k,
            }),
          () =>
            transitionMemory(
              rlsDb,
              owner,
              makeEmptyTransition(rec.record.id, "update", 1, {
                title: "ND key6 upd",
                idempotencyKey: k,
              }),
            ),
          reverse,
        );
        runs += 1;
      }

      {
        const k = makeKey("nd-7k");
        await runPair(
          () =>
            createMemory(rlsDb, owner, {
              scope: "conversation",
              conversationId: mainChannelId,
              kind: "fact",
              requestedStatus: "active",
              content: {
                title: "ND key7 create",
                summary: null,
                body: null,
                tags: [],
                knowledgeDomains: [],
              },
              sources: [],
              replacesMemoryId: null,
              idempotencyKey: k,
            }),
          () =>
            recordMemoryExtraction(rlsDb, owner, {
              conversationId: mainChannelId,
              scope: "conversation",
              captured: [{ messageId: srcMsg1.id, revision: 0 }],
              extractionUsage: VALID_EXTRACTION_USAGE,
              detectionUsage: null,
              candidates: [],
              idempotencyKey: k,
            }),
          reverse,
        );
        runs += 1;
      }

      {
        const rec = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: mainChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND key8",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-8seed"),
          }),
        );
        const k = makeKey("nd-8k");
        await runPair(
          () =>
            transitionMemory(
              rlsDb,
              owner,
              makeEmptyTransition(rec.record.id, "update", 1, {
                title: "ND key8 upd",
                idempotencyKey: k,
              }),
            ),
          () =>
            recordMemoryExtraction(rlsDb, owner, {
              conversationId: mainChannelId,
              scope: "conversation",
              captured: [{ messageId: srcMsg1.id, revision: 0 }],
              extractionUsage: VALID_EXTRACTION_USAGE,
              detectionUsage: null,
              candidates: [],
              idempotencyKey: k,
            }),
          reverse,
        );
        runs += 1;
      }

      {
        const k = makeKey("nd-9k");
        const callExt = () =>
          recordMemoryExtraction(rlsDb, owner, {
            conversationId: mainChannelId,
            scope: "conversation",
            captured: [{ messageId: srcMsg1.id, revision: 0 }],
            extractionUsage: VALID_EXTRACTION_USAGE,
            detectionUsage: VALID_DETECTION_USAGE,
            candidates: [
              {
                kind: "fact",
                title: "ND replay race",
                summary: null,
                body: null,
                tags: [],
                knowledgeDomains: [],
                sourceMessageIds: [srcMsg1.id],
                replacesMemoryId: null,
              },
            ],
            idempotencyKey: k,
          });
        await runPair(callExt, callExt, reverse);
        runs += 1;
      }

      {
        const victim = await seedEphemeralHuman(`nd-10-${reverse}`);
        const pRec = must(
          await createMemory(rlsDb, victim.principal, {
            scope: "personal",
            conversationId: null,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "Foreign personal",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-10p"),
          }),
        );
        await runPair(
          () =>
            transitionMemory(
              rlsDb,
              owner,
              makeEmptyTransition(pRec.record.id, "archive", 1),
            ),
          () =>
            admin`
              update public.participants
              set revoked_at = now()
              where workspace_id = ${wsId}::uuid
                and id = ${victim.participantId}::uuid
            `,
          reverse,
        );
        runs += 1;
      }

      {
        const leaver = await seedEphemeralHuman(`nd-11-${reverse}`);
        await runPair(
          () =>
            createMemory(rlsDb, leaver.principal, {
              scope: "conversation",
              conversationId: mainChannelId,
              kind: "fact",
              requestedStatus: "active",
              content: {
                title: "ND leaver write",
                summary: null,
                body: null,
                tags: [],
                knowledgeDomains: [],
              },
              sources: [],
              replacesMemoryId: null,
              idempotencyKey: makeKey("nd-11c"),
            }),
          () =>
            admin`
              update public.conversation_members
              set revoked_at = now()
              where workspace_id = ${wsId}::uuid
                and conversation_id = ${mainChannelId}::uuid
                and participant_id = ${leaver.participantId}::uuid
            `,
          reverse,
        );
        runs += 1;
      }

      {
        const requester = await seedEphemeralHuman(`nd-12-${reverse}`);
        await admin`
          insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
          values (${wsId}::uuid, ${secondChannelId}::uuid, ${requester.participantId}::uuid, 'member')
        `;
        const pinMem = must(
          await createMemory(rlsDb, owner, {
            scope: "conversation",
            conversationId: secondChannelId,
            kind: "fact",
            requestedStatus: "active",
            content: {
              title: "ND export pin",
              summary: null,
              body: null,
              tags: [],
              knowledgeDomains: [],
            },
            sources: [],
            replacesMemoryId: null,
            idempotencyKey: makeKey("nd-12m"),
          }),
        );
        const h = must(
          await createHandoff(rlsDb, requester.principal, {
            conversationId: mainChannelId,
            recipientParticipantId: ownerPartId,
            requestId: null,
            title: "ND export handoff",
            objective: "Obj",
            summary: "Sum",
            expectedResult: "Out",
            decisions: [],
            constraints: [],
            openQuestions: [],
            citations: [],
            items: [
              {
                itemKind: "message",
                sourceConversationId: mainChannelId,
                messageId: srcMsg1.id,
                note: null,
              },
            ],
            memories: [
              { memoryId: pinMem.record.id, expectedVersion: 1, note: null },
            ],
            idempotencyKey: makeKey("nd-12h"),
          }),
        );
        const expReq = must(
          await requestHandoffExport(rlsDb, requester.principal, {
            handoffId: h.handoff.id,
            idempotencyKey: makeKey("nd-12e"),
          }),
        );
        const worker = must(
          await authorizeWorkerHandoffExport(
            {
              async lookupHandoffExportForWorker(wId, eId) {
                return {
                  ok: true,
                  value: { workspaceId: wId, handoffExportId: eId },
                };
              },
            },
            wsId,
            expReq.export.id,
          ),
        );
        const claimed = must(await claimHandoffExport(workerDb, worker, 60));
        expect(claimed.kind).toBe("claimed");
        if (claimed.kind !== "claimed") throw new Error("expected claimed");
        const ctx = must(
          await loadHandoffExportContext(
            workerDb,
            worker,
            claimed.claim.leaseToken,
          ),
        );
        const visMemIds =
          ctx.kind === "ok"
            ? ctx.context.memories
                .filter((m) => !m.redacted)
                .map((m) => m.memoryItemId)
            : [];
        const zipArtId = generateArtefactId();
        const zipVerId = generateArtefactVersionId();
        await runPair(
          () =>
            completeHandoffExport(workerDb, worker, {
              handoffExportId: expReq.export.id,
              leaseToken: claimed.claim.leaseToken,
              resultStatus: "ready",
              artefactId: zipArtId,
              versionId: zipVerId,
              title: "ND export handoff",
              filename: "handoff.zip",
              manifestSha256: "a".repeat(64),
              archiveSha256: "b".repeat(64),
              archiveSizeBytes: 128,
              redactedItemCount: 0,
              errorReason: null,
              retryDelaySeconds: 15,
              usedSourceConversationIds: [mainChannelId],
              visibleMemoryItemIds: visMemIds,
            }),
          () =>
            admin`
              update public.conversation_members
              set revoked_at = now()
              where workspace_id = ${wsId}::uuid
                and conversation_id = ${secondChannelId}::uuid
                and participant_id = ${requester.participantId}::uuid
            `,
          reverse,
        );
        runs += 1;
      }

      {
        const victim = await seedEphemeralHuman(`nd-13-${reverse}`);
        await runPair(
          () =>
            recordMemoryExtraction(rlsDb, victim.principal, {
              conversationId: mainChannelId,
              scope: "personal",
              captured: [{ messageId: srcMsg1.id, revision: 0 }],
              extractionUsage: VALID_EXTRACTION_USAGE,
              detectionUsage: VALID_DETECTION_USAGE,
              candidates: [
                {
                  kind: "fact",
                  title: "ND personal extract",
                  summary: null,
                  body: null,
                  tags: [],
                  knowledgeDomains: [],
                  sourceMessageIds: [srcMsg1.id],
                  replacesMemoryId: null,
                },
              ],
              idempotencyKey: makeKey("nd-13e"),
            }),
          () =>
            admin`
              update public.participants
              set revoked_at = now()
              where workspace_id = ${wsId}::uuid
                and id = ${victim.participantId}::uuid
            `,
          reverse,
        );
        const counts = await countParticipantPersonalRows(
          admin,
          wsId,
          victim.participantId,
        );
        expect(counts.records).toBe(0);
        expect(counts.versions).toBe(0);
        runs += 1;
      }
    }

    expect(runs).toBe(26);
  }, 60000);

  test("preserves exact float4 ranks in search cursors under extra_float_digits=0 without skipping or looping", async () => {
    const downA = `fltdna${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const downB = `fltdnb${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const downIds: string[] = [];
    for (let i = 0; i < 9; i += 1) {
      const created = must(
        await createMemory(rlsDb, owner, {
          scope: "workspace",
          conversationId: null,
          kind: "fact",
          requestedStatus: "active",
          content: {
            title: `${downA} fillerone fillertwo ${downB}`,
            summary: null,
            body: null,
            tags: [],
            knowledgeDomains: [],
          },
          sources: [],
          replacesMemoryId: null,
          idempotencyKey: makeKey(`flt-down-${i}`),
        }),
      );
      downIds.push(created.record.id);
    }

    const collectAllPages = async (
      text: string,
      limit: number,
    ): Promise<{ ids: string[]; pages: number }> => {
      const ids: string[] = [];
      let cursor: {
        readonly rankText: string;
        readonly updatedAtText: string;
        readonly id: MemoryId;
      } | null = null;
      let pages = 0;
      for (;;) {
        pages += 1;
        expect(pages).toBeLessThanOrEqual(10);
        const page: SearchMemoriesDbResult = must(
          await searchMemories(rlsDb, owner, {
            text,
            filters: {
              scope: "workspace",
              conversationId: null,
              kinds: null,
              statuses: ["active"],
              tags: null,
              knowledgeDomains: null,
            },
            limit,
            cursor,
          }),
        );
        for (const hit of page.hits) {
          ids.push(hit.record.id);
        }
        if (page.nextCursor === null) {
          break;
        }
        cursor = page.nextCursor;
      }
      return { ids, pages };
    };

    const downWalk = await collectAllPages(`${downA} ${downB}`, 3);
    expect(downWalk.pages).toBe(3);
    expect(downWalk.ids).toHaveLength(9);
    expect(new Set(downWalk.ids)).toEqual(new Set(downIds));

    const upA = `fltupa${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const upB = `fltupb${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const upIds: string[] = [];
    for (let i = 0; i < 9; i += 1) {
      const created = must(
        await createMemory(rlsDb, owner, {
          scope: "workspace",
          conversationId: null,
          kind: "fact",
          requestedStatus: "active",
          content: {
            title: "Plain title for rounded-up body rank",
            summary: null,
            body: `${upA} fillerone fillertwo ${upB}`,
            tags: [],
            knowledgeDomains: [],
          },
          sources: [],
          replacesMemoryId: null,
          idempotencyKey: makeKey(`flt-up-${i}`),
        }),
      );
      upIds.push(created.record.id);
    }

    const upWalk = await collectAllPages(`${upA} ${upB}`, 3);
    expect(upWalk.pages).toBe(3);
    expect(upWalk.ids).toHaveLength(9);
    expect(new Set(upWalk.ids)).toEqual(new Set(upIds));
  });

  test("scans matching memory records linearly without a quadratic self-join on an unanalyzed workspace", async () => {
    const bulkToken = `quadprobe${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const baseTime = Date.now();
    await admin.begin(async (tx) => {
      for (let i = 0; i < 300; i += 1) {
        const memId = randomUUID();
        const ts = new Date(baseTime + i * 1000).toISOString();
        const title = `Linear scan record ${i} ${bulkToken}`;
        await tx`
          insert into public.memory_records (
            id, workspace_id, scope, anchor_id, conversation_id,
            owner_participant_id, kind, status, origin, current_version,
            title, summary, body, tags, knowledge_domains,
            created_at, updated_at
          ) values (
            ${memId}::uuid, ${wsId}::uuid, 'workspace', ${wsId}::uuid, null,
            null, 'fact', 'active', 'direct', 1,
            ${title}, null, null,
            array[]::text[], array[]::text[],
            ${ts}::timestamptz, ${ts}::timestamptz
          )
        `;
        await tx`
          insert into public.memory_versions (
            workspace_id, memory_id, version, scope, anchor_id, kind,
            action, from_status, status, title, summary, body,
            tags, knowledge_domains, sources, author_participant_id,
            author_kind, created_at
          ) values (
            ${wsId}::uuid, ${memId}::uuid, 1, 'workspace', ${wsId}::uuid, 'fact',
            'create', null, 'active', ${title}, null, null,
            array[]::text[], array[]::text[], '[]'::jsonb, ${owner.participantId}::uuid,
            'human', ${ts}::timestamptz
          )
        `;
      }
    });

    const start = performance.now();
    const firstPage = must(
      await searchMemories(rlsDb, owner, {
        text: bulkToken,
        filters: {
          scope: "workspace",
          conversationId: null,
          kinds: null,
          statuses: ["active"],
          tags: null,
          knowledgeDomains: null,
        },
        limit: 5,
        cursor: null,
      }),
    );
    const elapsedMs = performance.now() - start;
    expect(firstPage.hits).toHaveLength(5);
    expect(firstPage.hasMore).toBe(true);
    expect(firstPage.nextCursor).not.toBeNull();
    expect(elapsedMs).toBeLessThan(500);
  });

  test("enforces the extraction code-point cap atomically in one snapshot under concurrent message edits", async () => {
    const paddingBlocks = Array.from({ length: 13 }, () => ({
      type: "text" as const,
      text: "race ".repeat(3_200),
    }));
    const target = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        idempotencyKey: makeKey("ext-race-tgt"),
        blocks: [{ type: "text", text: "short" }],
      }),
    );

    let executedAfterRpc = 0;
    let selectCalls = 0;
    let editTriggered = false;
    const raceResult = await withRlsTransaction(rlsDb, owner, async (tx) => {
      const originalExecute = tx.execute.bind(tx);
      const originalSelect = tx.select.bind(tx);
      const patchedExecute = async (...args: Parameters<typeof tx.execute>) => {
        const res = await originalExecute(...args);
        executedAfterRpc += 1;
        if (executedAfterRpc === 3 && !editTriggered) {
          editTriggered = true;
          must(
            await editMessage(rlsDb, owner, {
              conversationId: mainChannelId,
              messageId: target.id,
              blocks: paddingBlocks,
            }),
          );
        }
        return res;
      };
      const patchedSelect = (...args: Parameters<typeof tx.select>) => {
        selectCalls += 1;
        return originalSelect(...args);
      };
      Reflect.set(tx, "execute", patchedExecute);
      Reflect.set(tx, "select", patchedSelect);
      try {
        return await findMemoryExtractionAndLoadMessagesInTx(tx, owner, {
          conversationId: mainChannelId,
          scope: "conversation",
          messageIds: [target.id],
          idempotencyKey: makeKey("ext-race-load"),
          maxTotalCodePoints: MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
        });
      } finally {
        Reflect.deleteProperty(tx, "execute");
        Reflect.deleteProperty(tx, "select");
      }
    });

    expect(editTriggered).toBe(true);
    expect(raceResult.ok).toBe(true);
    if (raceResult.ok) {
      expect(raceResult.value.kind).toBe("loaded");
      if (raceResult.value.kind === "loaded") {
        let loadedTotal = 0;
        for (const m of raceResult.value.messages) {
          loadedTotal += Array.from(m.text).length;
        }
        expect(loadedTotal).toBe(5);
        expect(loadedTotal).toBeLessThanOrEqual(
          MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
        );
      }
    }
    expect(selectCalls).toBe(0);
    expect(executedAfterRpc).toBe(3);

    const preReadTarget = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        idempotencyKey: makeKey("ext-race-pre-tgt"),
        blocks: [{ type: "text", text: "short" }],
      }),
    );
    let preReadExecCount = 0;
    let preReadEditTriggered = false;
    let observedNullBlocksOnOversize = false;
    const preReadRace = await withRlsTransaction(rlsDb, owner, async (tx) => {
      const originalExecute = tx.execute.bind(tx);
      const patchedExecute = async (...args: Parameters<typeof tx.execute>) => {
        const res = await originalExecute(...args);
        preReadExecCount += 1;
        if (preReadExecCount === 2 && !preReadEditTriggered) {
          preReadEditTriggered = true;
          must(
            await editMessage(rlsDb, owner, {
              conversationId: mainChannelId,
              messageId: preReadTarget.id,
              blocks: paddingBlocks,
            }),
          );
        }
        if (preReadExecCount === 3) {
          const rows = Array.from(res);
          const first = rows[0];
          observedNullBlocksOnOversize =
            rows.length === 1 &&
            typeof first === "object" &&
            first !== null &&
            "blocks" in first &&
            first.blocks === null;
        }
        return res;
      };
      Reflect.set(tx, "execute", patchedExecute);
      try {
        return await findMemoryExtractionAndLoadMessagesInTx(tx, owner, {
          conversationId: mainChannelId,
          scope: "conversation",
          messageIds: [preReadTarget.id],
          idempotencyKey: makeKey("ext-race-pre-load"),
          maxTotalCodePoints: MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
        });
      } finally {
        Reflect.deleteProperty(tx, "execute");
      }
    });
    expect(preReadEditTriggered).toBe(true);
    expect(preReadExecCount).toBe(3);
    expect(observedNullBlocksOnOversize).toBe(true);
    expect(preReadRace.ok).toBe(false);
    if (!preReadRace.ok) {
      expect(preReadRace.error._tag).toBe("InvalidInput");
    }

    const postEditRes = await findMemoryExtractionAndLoadMessages(
      rlsDb,
      owner,
      {
        conversationId: mainChannelId,
        scope: "conversation",
        messageIds: [target.id],
        idempotencyKey: makeKey("ext-race-post"),
        maxTotalCodePoints: MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
      },
    );
    expect(postEditRes.ok).toBe(false);
    if (!postEditRes.ok) {
      expect(postEditRes.error._tag).toBe("InvalidInput");
    }

    const customCapMsg = must(
      await appendMessage(rlsDb, owner, {
        conversationId: mainChannelId,
        idempotencyKey: makeKey("ext-cap-custom-msg"),
        blocks: [{ type: "text", text: "short" }],
      }),
    );
    const overCustomCap = await findMemoryExtractionAndLoadMessages(
      rlsDb,
      owner,
      {
        conversationId: mainChannelId,
        scope: "conversation",
        messageIds: [customCapMsg.id],
        idempotencyKey: makeKey("ext-cap-custom-over"),
        maxTotalCodePoints: 4,
      },
    );
    expect(overCustomCap.ok).toBe(false);
    if (!overCustomCap.ok) {
      expect(overCustomCap.error._tag).toBe("InvalidInput");
    }
    const atCustomCap = must(
      await findMemoryExtractionAndLoadMessages(rlsDb, owner, {
        conversationId: mainChannelId,
        scope: "conversation",
        messageIds: [customCapMsg.id],
        idempotencyKey: makeKey("ext-cap-custom-exact"),
        maxTotalCodePoints: 5,
      }),
    );
    expect(atCustomCap.kind).toBe("loaded");
    if (atCustomCap.kind === "loaded") {
      expect(atCustomCap.messages[0]?.text).toBe("short");
    }
  });
});
