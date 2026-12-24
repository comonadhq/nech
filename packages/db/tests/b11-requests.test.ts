import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerOutbox,
  authorizeWorkerRequest,
  createSecretCipher,
  hashBearerToken,
  parseConnectionId,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseRequestId,
  parseSecretKeyRing,
  parseWorkspaceId,
  PARTICIPANT_SCOPES,
  type HumanPrincipal,
  type MachinePrincipal,
  type RequestId,
  type WorkspaceId,
} from "@nech/auth";
import postgres from "postgres";
import {
  nextRequestState,
  REQUEST_ACTION_VALUES,
  REQUEST_ACTOR_ROLE_VALUES,
  REQUEST_AWAITING_VALUES,
  REQUEST_STATUS_VALUES,
  type RequestAwaiting,
} from "../../domain/src/requests";
import {
  adminCancelRequest,
  appendMessage,
  assembleConversationMessages,
  claimDelivery,
  createPgCredentialLookupStore,
  createPgRequestSweepLookupStore,
  createRequest,
  createRlsDb,
  deleteMessage,
  editMessage,
  expandOutbox,
  expireRequest,
  getRequestStatus,
  inspectIdleConnection,
  leaveConversationInTx,
  listDueRequestsForWorker,
  listMessageRevisions,
  listRequests,
  loadDeliveryPayloadInTx,
  pollInbox,
  searchMessages,
  setConnectionSecret,
  transitionRequest,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import {
  ADMIN_URL,
  RUNTIME_URL,
  WORKER_RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

const jwtVerifier = createTestHumanJwtVerifier();

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.value;
}

describe("B11 requests state machine, committed lazy expiry, idempotency, adminCancel, and concurrency", () => {
  let admin: postgres.Sql;
  let rlsDb: RlsDb;
  let workerDb: RlsDb;
  let singleWorkerDb: RlsDb;
  let runtimeLookup: ReturnType<typeof createPgCredentialLookupStore>;
  let workerLookup: ReturnType<typeof createPgCredentialLookupStore>;
  let workerRequestLookup: ReturnType<typeof createPgRequestSweepLookupStore>;

  const wsId = must(parseWorkspaceId(randomUUID()));
  const wsOtherId = must(parseWorkspaceId(randomUUID()));

  const ownerUserId = randomUUID();
  const nonMemberAdminUserId = randomUUID();
  const requesterUserId = randomUUID();
  const assigneeUserId = randomUUID();
  const bystanderUserId = randomUUID();
  const otherWsUserId = randomUUID();

  const ownerPartId = must(parseParticipantId(randomUUID()));
  const nonMemberAdminPartId = must(parseParticipantId(randomUUID()));
  const requesterPartId = must(parseParticipantId(randomUUID()));
  const assigneePartId = must(parseParticipantId(randomUUID()));
  const bystanderPartId = must(parseParticipantId(randomUUID()));
  const webhookAgentPartId = must(parseParticipantId(randomUUID()));
  const webhookConnId = must(parseConnectionId(randomUUID()));
  const externalContactPartId = must(parseParticipantId(randomUUID()));
  const externalContactId = randomUUID();
  const otherWsPartId = must(parseParticipantId(randomUUID()));

  const mainChannelId = must(parseConversationId(randomUUID()));
  const privateChannelId = must(parseConversationId(randomUUID()));
  const archivedChannelId = must(parseConversationId(randomUUID()));
  const otherWsChannelId = must(parseConversationId(randomUUID()));

  let owner: HumanPrincipal;
  let nonMemberAdmin: HumanPrincipal;
  let requester: HumanPrincipal;
  let assignee: HumanPrincipal;
  let bystander: HumanPrincipal;
  let otherWsHuman: HumanPrincipal;
  let machineReadOnly: MachinePrincipal;
  let machineWriteOnly: MachinePrincipal;

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 4, prepare: false, onnotice: () => {} });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 6 });
    singleWorkerDb = createRlsDb({
      connectionString: WORKER_RUNTIME_URL,
      max: 1,
    });
    runtimeLookup = createPgCredentialLookupStore(rlsDb);
    workerLookup = createPgCredentialLookupStore(workerDb);
    workerRequestLookup = createPgRequestSweepLookupStore(workerDb);

    await admin`
      insert into public.workspaces (id, slug, name) values
        (${wsId}::uuid, ${`b11-ws-${wsId.slice(0, 8)}`}, 'B11 Main Workspace'),
        (${wsOtherId}::uuid, ${`b11-other-${wsOtherId.slice(0, 8)}`}, 'B11 Other Workspace')`;

    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Workspace Owner'),
        (${nonMemberAdminPartId}::uuid, ${wsId}::uuid, 'human', 'admin', ${nonMemberAdminUserId}::uuid, 'NonMember Admin'),
        (${requesterPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${requesterUserId}::uuid, 'Alice Requester'),
        (${assigneePartId}::uuid, ${wsId}::uuid, 'human', 'member', ${assigneeUserId}::uuid, 'Bob Assignee'),
        (${bystanderPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${bystanderUserId}::uuid, 'Cara Bystander'),
        (${webhookAgentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Delivery Agent'),
        (${externalContactPartId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Guest Assignee'),
        (${otherWsPartId}::uuid, ${wsOtherId}::uuid, 'human', 'owner', ${otherWsUserId}::uuid, 'Other Owner')`;
    await admin`update public.participants set owner_participant_id = ${ownerPartId}::uuid where workspace_id = ${wsId}::uuid and id = ${webhookAgentPartId}::uuid`;

    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
      values (${externalContactId}::uuid, ${wsId}::uuid, ${externalContactPartId}::uuid, 'guest@example.test', array['messages:read', 'messages:send']::text[])`;

    await admin`
      insert into public.connections (id, workspace_id, participant_id, transport, provider, status, destination_url)
      values (${webhookConnId}::uuid, ${wsId}::uuid, ${webhookAgentPartId}::uuid, 'webhook', 'custom', 'active', 'https://hooks.example.test/b11')`;

    const readOnlyToken = `nech_pat_${randomBytes(16).toString("hex")}`;
    const writeOnlyToken = `nech_pat_${randomBytes(16).toString("hex")}`;
    await admin`
      insert into private.credentials (workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
        (${wsId}::uuid, ${webhookAgentPartId}::uuid, ${webhookConnId}::uuid, null, 'machine', ${hashBearerToken(readOnlyToken)}, array['requests:read']::text[]),
        (${wsId}::uuid, ${webhookAgentPartId}::uuid, ${webhookConnId}::uuid, null, 'machine', ${hashBearerToken(writeOnlyToken)}, array['requests:write']::text[])`;

    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence) values
        (${mainChannelId}::uuid, ${wsId}::uuid, 'public_channel', 0),
        (${privateChannelId}::uuid, ${wsId}::uuid, 'private_channel', 0),
        (${archivedChannelId}::uuid, ${wsId}::uuid, 'public_channel', 0),
        (${otherWsChannelId}::uuid, ${wsOtherId}::uuid, 'public_channel', 0)`;

    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name) values
        (${mainChannelId}::uuid, ${wsId}::uuid, 'b11-main', 'B11 Main'),
        (${privateChannelId}::uuid, ${wsId}::uuid, 'b11-private', 'B11 Private'),
        (${archivedChannelId}::uuid, ${wsId}::uuid, 'b11-archived', 'B11 Archived'),
        (${otherWsChannelId}::uuid, ${wsOtherId}::uuid, 'b11-other', 'B11 Other')`;
    await admin`insert into public.policies (workspace_id, scope, conversation_id, updated_by_participant_id, wake_mode)
    values (${wsId}, 'channel', ${mainChannelId}, ${ownerPartId}, 'all_messages')`;

    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
        (${wsId}::uuid, ${mainChannelId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${requesterPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${assigneePartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${bystanderPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${webhookAgentPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${mainChannelId}::uuid, ${externalContactPartId}::uuid, 'guest', 'authorised', 0),
        (${wsId}::uuid, ${privateChannelId}::uuid, ${requesterPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${privateChannelId}::uuid, ${assigneePartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${archivedChannelId}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${archivedChannelId}::uuid, ${requesterPartId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${archivedChannelId}::uuid, ${assigneePartId}::uuid, 'member', 'authorised', 0),
        (${wsOtherId}::uuid, ${otherWsChannelId}::uuid, ${otherWsPartId}::uuid, 'owner', 'authorised', 0)`;

    const authHuman = async (
      userId: string,
      workspaceId: WorkspaceId,
    ): Promise<HumanPrincipal> => {
      const jwt = await signHumanTestJwt(userId);
      const auth = await authenticateHumanJwt(
        jwtVerifier,
        runtimeLookup,
        jwt,
        workspaceId,
      );
      if (!auth.ok) throw new Error(`human auth failed: ${auth.error._tag}`);
      return auth.value;
    };

    owner = await authHuman(ownerUserId, wsId);
    nonMemberAdmin = await authHuman(nonMemberAdminUserId, wsId);
    requester = await authHuman(requesterUserId, wsId);
    assignee = await authHuman(assigneeUserId, wsId);
    bystander = await authHuman(bystanderUserId, wsId);
    otherWsHuman = await authHuman(otherWsUserId, wsOtherId);

    const authReadOnly = await authenticateBearerToken(
      runtimeLookup,
      readOnlyToken,
      wsId,
    );
    if (!authReadOnly.ok || authReadOnly.value.kind !== "machine") {
      throw new Error("failed to auth readOnly machine");
    }
    machineReadOnly = authReadOnly.value;

    const authWriteOnly = await authenticateBearerToken(
      runtimeLookup,
      writeOnlyToken,
      wsId,
    );
    if (!authWriteOnly.ok || authWriteOnly.value.kind !== "machine") {
      throw new Error("failed to auth writeOnly machine");
    }
    machineWriteOnly = authWriteOnly.value;

    const ring = parseSecretKeyRing({
      NECH_SECRET_KEYS: `b11db:${randomBytes(32).toString("base64")}`,
      NECH_SECRET_ACTIVE_KEY_ID: "b11db",
    });
    if (!ring.ok) {
      throw new Error(ring.error.reason);
    }
    const seededSecret = await setConnectionSecret(
      rlsDb,
      owner,
      createSecretCipher(ring.value),
      {
        connectionId: webhookConnId,
        purpose: "outbound_sign",
      },
    );
    if (!seededSecret.ok) {
      throw new Error(`setConnectionSecret failed: ${seededSecret.error._tag}`);
    }
  });

  afterAll(async () => {
    await singleWorkerDb.close();
    await workerDb.close();
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b11-request-matrix] SQL private.request_next_status matches TS nextRequestState across all 7,560 combinations and SQL scopes match PARTICIPANT_SCOPES", async () => {
    const scopeRows = await admin<{ readonly scopes: readonly string[] }[]>`
      select private.participant_scopes() as scopes`;
    expect(scopeRows[0]?.scopes).toHaveLength(17);
    expect(scopeRows[0]?.scopes).toEqual([...PARTICIPANT_SCOPES]);

    const awaitingCases: readonly (RequestAwaiting | null)[] = [
      null,
      ...REQUEST_AWAITING_VALUES,
    ];
    const rows = await admin<
      {
        readonly from_status: string;
        readonly action: string;
        readonly actor_role: string;
        readonly requires_review: boolean;
        readonly awaiting: string | null;
        readonly claimable: boolean;
        readonly allowed: boolean;
        readonly error_code: string | null;
        readonly to_status: string | null;
        readonly awaiting_after: string | null;
        readonly needs_counterpart_active: boolean;
        readonly message_kind: string | null;
      }[]
    >`
      with combos as (
        select
          fs as from_status,
          ac as action,
          ar as actor_role,
          rr as requires_review,
          aw as awaiting,
          cl as claimable
        from unnest(${[...REQUEST_STATUS_VALUES]}::text[]) as fs
        cross join unnest(${[...REQUEST_ACTION_VALUES]}::text[]) as ac
        cross join unnest(${[...REQUEST_ACTOR_ROLE_VALUES]}::text[]) as ar
        cross join unnest(array[false, true]::boolean[]) as rr
        cross join unnest(array[null::text, 'requester'::text, 'assignee'::text]) as aw
        cross join unnest(array[false, true]::boolean[]) as cl
      )
      select
        c.from_status,
        c.action,
        c.actor_role,
        c.requires_review,
        c.awaiting,
        c.claimable,
        r.allowed,
        r.error_code,
        r.to_status,
        r.awaiting_after,
        r.needs_counterpart_active,
        r.message_kind
      from combos c
      cross join lateral private.request_next_status(
        c.from_status,
        c.action,
        c.actor_role,
        c.requires_review,
        c.awaiting,
        c.claimable
      ) as r`;

    expect(rows.length).toBe(
      REQUEST_STATUS_VALUES.length *
        REQUEST_ACTION_VALUES.length *
        REQUEST_ACTOR_ROLE_VALUES.length *
        2 *
        awaitingCases.length *
        2,
    );
    expect(rows.length).toBe(7_560);

    const allowedPairs = new Set<string>();
    const allowedEdges = new Set<string>();

    for (const sqlRow of rows) {
      const fromStatus = REQUEST_STATUS_VALUES.find(
        (s) => s === sqlRow.from_status,
      );
      const action = REQUEST_ACTION_VALUES.find((a) => a === sqlRow.action);
      const actorRole = REQUEST_ACTOR_ROLE_VALUES.find(
        (r) => r === sqlRow.actor_role,
      );
      const awaiting: RequestAwaiting | null =
        sqlRow.awaiting === "requester" || sqlRow.awaiting === "assignee"
          ? sqlRow.awaiting
          : null;
      expect(fromStatus).toBeDefined();
      expect(action).toBeDefined();
      expect(actorRole).toBeDefined();
      if (
        fromStatus === undefined ||
        action === undefined ||
        actorRole === undefined
      ) {
        return;
      }

      const tsVerdict = nextRequestState({
        fromStatus,
        action,
        actorRole,
        requiresReview: sqlRow.requires_review,
        awaiting,
        claimable: sqlRow.claimable,
      });

      expect(sqlRow.allowed).toBe(tsVerdict.allowed);
      if (tsVerdict.allowed) {
        expect(sqlRow.error_code).toBeNull();
        expect(sqlRow.to_status).toBe(tsVerdict.toStatus);
        expect(sqlRow.awaiting_after).toBe(tsVerdict.awaitingAfter);
        expect(sqlRow.needs_counterpart_active).toBe(
          tsVerdict.needsCounterpartActive,
        );
        expect(sqlRow.message_kind).toBe(tsVerdict.messageKind);
        allowedPairs.add(`${fromStatus}:${action}`);
        allowedEdges.add(
          `${fromStatus}:${action}->${tsVerdict.toStatus}:${tsVerdict.awaitingAfter ?? "-"}`,
        );
      } else {
        expect(sqlRow.error_code).toBe(tsVerdict.errorCode);
        expect(sqlRow.to_status).toBeNull();
        expect(sqlRow.awaiting_after).toBeNull();
        expect(sqlRow.needs_counterpart_active).toBe(false);
        expect(sqlRow.message_kind).toBeNull();
      }
    }

    expect(allowedPairs.size).toBe(23);
    expect(allowedEdges.size).toBe(26);
  });

  test("[control:b11-lazy-expiry-commit] lazy expiry commits status=expired and system_worker audit row on both participant transitions and adminCancel", async () => {
    const created1 = await createRequest(rlsDb, requester, {
      conversationId: mainChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Lazy expiry via transition",
      body: "Please inspect before deadline",
      input: { kind: "check" },
      requiresReview: true,
      expiresInSeconds: 120,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`lazy-tr-${randomUUID()}`)),
    });
    expect(created1.ok).toBe(true);
    if (!created1.ok) return;

    await admin`
      update public.requests
         set expires_at = created_at + interval '1 microsecond'
       where id = ${created1.value.request.id}::uuid`;

    const acceptKey = must(parseIdempotencyKey(`lazy-accept-${randomUUID()}`));
    const lazyRes = await transitionRequest(rlsDb, assignee, {
      requestId: created1.value.request.id,
      action: "accept",
      idempotencyKey: acceptKey,
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(lazyRes).toEqual({
      ok: true,
      value: {
        _tag: "Expired",
        requestId: created1.value.request.id,
        reason: "request has expired",
      },
    });

    const stored1 = await admin<
      {
        readonly status: string;
        readonly terminal_at: Date | null;
        readonly updated_at: Date;
        readonly transition_count: number;
      }[]
    >`
      select status, terminal_at, updated_at, transition_count
      from public.requests
      where id = ${created1.value.request.id}::uuid`;
    expect(stored1[0]?.status).toBe("expired");
    expect(stored1[0]?.terminal_at).not.toBeNull();
    expect(stored1[0]?.transition_count).toBe(1);
    if (stored1[0]?.terminal_at != null) {
      expect(stored1[0].updated_at.getTime()).toBeGreaterThanOrEqual(
        stored1[0].terminal_at.getTime(),
      );
    }

    const trRows1 = await admin<
      {
        readonly action: string;
        readonly actor_kind: string;
        readonly actor_participant_id: string | null;
        readonly via_admin: boolean;
        readonly expiry_trigger: string | null;
        readonly message_id: string | null;
        readonly idempotency_key: string | null;
      }[]
    >`
      select action, actor_kind, actor_participant_id, via_admin, expiry_trigger, message_id, idempotency_key
      from public.request_transitions
      where request_id = ${created1.value.request.id}::uuid
        and seq = 1`;
    expect(trRows1[0]).toEqual({
      action: "expire",
      actor_kind: "system_worker",
      actor_participant_id: null,
      via_admin: false,
      expiry_trigger: "lazy",
      message_id: null,
      idempotency_key: null,
    });

    const audit1 = await admin<
      {
        readonly event_type: string;
        readonly actor_kind: string;
        readonly actor_participant_id: string | null;
        readonly trigger: string | null;
      }[]
    >`
      select event_type, actor_kind, actor_participant_id, metadata->>'trigger' as trigger
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and entity_type = 'request'
        and entity_id = ${created1.value.request.id}::uuid
        and event_type = 'request.expired'`;
    expect([...audit1]).toEqual([
      {
        event_type: "request.expired",
        actor_kind: "system_worker",
        actor_participant_id: null,
        trigger: "lazy",
      },
    ]);

    const retryAfterLazy = await transitionRequest(rlsDb, assignee, {
      requestId: created1.value.request.id,
      action: "accept",
      idempotencyKey: acceptKey,
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(retryAfterLazy).toEqual({
      ok: true,
      value: {
        _tag: "Expired",
        requestId: created1.value.request.id,
        reason: "request has expired",
      },
    });

    const created2 = await createRequest(rlsDb, requester, {
      conversationId: mainChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Lazy expiry via adminCancel",
      body: "Admin cancels after deadline",
      input: {},
      requiresReview: false,
      expiresInSeconds: 120,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`lazy-adm-${randomUUID()}`)),
    });
    expect(created2.ok).toBe(true);
    if (!created2.ok) return;

    await admin`
      update public.requests
         set expires_at = created_at + interval '1 microsecond'
       where id = ${created2.value.request.id}::uuid`;

    const lazyAdminRes = await adminCancelRequest(rlsDb, owner, {
      requestId: created2.value.request.id,
      idempotencyKey: must(
        parseIdempotencyKey(`lazy-adm-cancel-${randomUUID()}`),
      ),
      reason: "Too late",
    });
    expect(lazyAdminRes).toEqual({
      ok: true,
      value: {
        _tag: "Expired",
        requestId: created2.value.request.id,
        reason: "request has expired",
      },
    });

    const stored2 = await admin<{ readonly status: string }[]>`
      select status from public.requests where id = ${created2.value.request.id}::uuid`;
    expect(stored2[0]?.status).toBe("expired");

    const audit2 = await admin<
      { readonly actor_kind: string; readonly trigger: string | null }[]
    >`
      select actor_kind, metadata->>'trigger' as trigger
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and entity_id = ${created2.value.request.id}::uuid
        and event_type = 'request.expired'`;
    expect([...audit2]).toEqual([
      { actor_kind: "system_worker", trigger: "lazy" },
    ]);
  });

  test("[control:b11-replay-stable] create replay survives assignee departure, transition replay beats expiry and conflict, and server message keys cannot be squatted", async () => {
    const tempConvId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${tempConvId}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${tempConvId}::uuid, ${wsId}::uuid, ${`replay-${tempConvId.slice(0, 8)}`}, 'Replay Channel')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsId}::uuid, ${tempConvId}::uuid, ${requesterPartId}::uuid, 'owner'),
        (${wsId}::uuid, ${tempConvId}::uuid, ${assigneePartId}::uuid, 'member')`;

    const createKey = must(
      parseIdempotencyKey(`create-replay-${randomUUID()}`),
    );
    const createPayload = {
      conversationId: tempConvId,
      assigneeParticipantId: assigneePartId,
      title: "Replay Stability",
      body: "Verify replay semantics",
      input: { a: 1, b: 2 },
      requiresReview: false,
      expiresInSeconds: 300,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: createKey,
    } as const;

    const firstCreate = await createRequest(rlsDb, requester, createPayload);
    expect(firstCreate.ok).toBe(true);
    if (!firstCreate.ok) return;
    expect(firstCreate.value.replayed).toBe(false);
    expect(firstCreate.value.outboxId).not.toBeNull();

    const acceptKey = must(parseIdempotencyKey(`tr-replay-${randomUUID()}`));
    const firstAccept = await transitionRequest(rlsDb, assignee, {
      requestId: firstCreate.value.request.id,
      action: "accept",
      idempotencyKey: acceptKey,
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(firstAccept.ok).toBe(true);
    if (!firstAccept.ok || firstAccept.value._tag !== "Transitioned") return;
    expect(firstAccept.value.value.replayed).toBe(false);
    expect(firstAccept.value.value.transitionSeq).toBe(1);
    expect(firstAccept.value.value.outboxId).not.toBeNull();

    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${tempConvId}::uuid
         and participant_id = ${assigneePartId}::uuid`;

    const replayedCreate = await createRequest(rlsDb, requester, {
      ...createPayload,
      input: { b: 2, a: 1 },
    });
    expect(replayedCreate.ok).toBe(true);
    if (!replayedCreate.ok) return;
    expect(replayedCreate.value.replayed).toBe(true);
    expect(replayedCreate.value.outboxId).toBeNull();
    expect(replayedCreate.value.request.id).toBe(firstCreate.value.request.id);
    expect(replayedCreate.value.request.status).toBe("accepted");

    const createConflict = await createRequest(rlsDb, requester, {
      ...createPayload,
      title: "Different title under same key",
    });
    expect(createConflict.ok).toBe(false);
    if (!createConflict.ok) {
      expect(createConflict.error._tag).toBe("IdempotencyConflict");
    }

    await admin`
      update public.conversation_members
         set revoked_at = null
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${tempConvId}::uuid
         and participant_id = ${assigneePartId}::uuid`;
    await admin`
      update public.requests
         set expires_at = created_at + interval '1 microsecond'
       where id = ${firstCreate.value.request.id}::uuid`;

    const replayAcceptAfterDeadline = await transitionRequest(rlsDb, assignee, {
      requestId: firstCreate.value.request.id,
      action: "accept",
      idempotencyKey: acceptKey,
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(replayAcceptAfterDeadline.ok).toBe(true);
    if (
      !replayAcceptAfterDeadline.ok ||
      replayAcceptAfterDeadline.value._tag !== "Transitioned"
    ) {
      return;
    }
    expect(replayAcceptAfterDeadline.value.value.replayed).toBe(true);
    expect(replayAcceptAfterDeadline.value.value.transitionSeq).toBe(1);
    expect(replayAcceptAfterDeadline.value.value.outboxId).toBeNull();

    const trConflict = await transitionRequest(rlsDb, assignee, {
      requestId: firstCreate.value.request.id,
      action: "fail",
      idempotencyKey: acceptKey,
      note: "Different action",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(trConflict.ok).toBe(false);
    if (!trConflict.ok) {
      expect(trConflict.error._tag).toBe("IdempotencyConflict");
    }

    const squatMsg = await appendMessage(rlsDb, requester, {
      conversationId: tempConvId,
      idempotencyKey: must(
        parseIdempotencyKey(`request-create:${firstCreate.value.request.id}`),
      ),
      blocks: [{ type: "text", text: "squatting attempt" }],
    });
    expect(squatMsg.ok).toBe(false);
    if (!squatMsg.ok) {
      expect(squatMsg.error._tag).toBe("IdempotencyConflict");
    }

    const crossDoorReq1 = await createRequest(rlsDb, requester, {
      conversationId: mainChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Cross-door admin cancel replay guard",
      body: "Owner is member but not requester",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`xd-c1-${randomUUID()}`)),
    });
    expect(crossDoorReq1.ok).toBe(true);
    if (!crossDoorReq1.ok) return;

    const xdKey1 = must(parseIdempotencyKey(`xd-k1-${randomUUID()}`));
    const ownerAdminCancel = await adminCancelRequest(rlsDb, owner, {
      requestId: crossDoorReq1.value.request.id,
      reason: "Governance stop",
      idempotencyKey: xdKey1,
    });
    expect(
      ownerAdminCancel.ok && ownerAdminCancel.value._tag === "Cancelled",
    ).toBe(true);

    const ownerParticipantCancel = await transitionRequest(rlsDb, owner, {
      requestId: crossDoorReq1.value.request.id,
      action: "cancel",
      idempotencyKey: xdKey1,
      note: "Governance stop",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(ownerParticipantCancel.ok).toBe(false);
    if (!ownerParticipantCancel.ok) {
      expect(ownerParticipantCancel.error._tag).toBe("Forbidden");
    }

    const crossDoorReq2 = await createRequest(rlsDb, owner, {
      conversationId: mainChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Cross-door owner-requester cancel guard",
      body: "Owner is both requester and workspace admin",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`xd-c2-${randomUUID()}`)),
    });
    expect(crossDoorReq2.ok).toBe(true);
    if (!crossDoorReq2.ok) return;

    const xdKey2 = must(parseIdempotencyKey(`xd-k2-${randomUUID()}`));
    const ownerNormalCancel = await transitionRequest(rlsDb, owner, {
      requestId: crossDoorReq2.value.request.id,
      action: "cancel",
      idempotencyKey: xdKey2,
      note: "Requester cancel",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(
      ownerNormalCancel.ok && ownerNormalCancel.value._tag === "Transitioned",
    ).toBe(true);

    const ownerAdminReplay = await adminCancelRequest(rlsDb, owner, {
      requestId: crossDoorReq2.value.request.id,
      reason: "Requester cancel",
      idempotencyKey: xdKey2,
    });
    expect(ownerAdminReplay.ok).toBe(false);
    if (!ownerAdminReplay.ok) {
      expect(ownerAdminReplay.error._tag).toBe("IdempotencyConflict");
    }

    const roleOrderReq = await createRequest(rlsDb, requester, {
      conversationId: mainChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Replay-before-role check",
      body: "Reusing own key on wrong-role action returns IDEMPOTENCY_CONFLICT per ADR 0011 D2",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`role-ord-c-${randomUUID()}`)),
    });
    expect(roleOrderReq.ok).toBe(true);
    if (!roleOrderReq.ok) return;

    const assigneeAcceptKey = must(
      parseIdempotencyKey(`role-ord-k-${randomUUID()}`),
    );
    const acceptedForRoleOrder = await transitionRequest(rlsDb, assignee, {
      requestId: roleOrderReq.value.request.id,
      action: "accept",
      idempotencyKey: assigneeAcceptKey,
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(
      acceptedForRoleOrder.ok &&
        acceptedForRoleOrder.value._tag === "Transitioned",
    ).toBe(true);

    const assigneeWrongRoleReuse = await transitionRequest(rlsDb, assignee, {
      requestId: roleOrderReq.value.request.id,
      action: "cancel",
      idempotencyKey: assigneeAcceptKey,
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(assigneeWrongRoleReuse.ok).toBe(false);
    if (!assigneeWrongRoleReuse.ok) {
      expect(assigneeWrongRoleReuse.error._tag).toBe("IdempotencyConflict");
    }

    const requesterUsingAssigneeKey = await transitionRequest(
      rlsDb,
      requester,
      {
        requestId: roleOrderReq.value.request.id,
        action: "accept",
        idempotencyKey: assigneeAcceptKey,
        note: null,
        responseText: null,
        responseData: null,
        expiresInSeconds: null,
      },
    );
    expect(requesterUsingAssigneeKey.ok).toBe(false);
    if (!requesterUsingAssigneeKey.ok) {
      expect(requesterUsingAssigneeKey.error._tag).toBe("Forbidden");
    }

    const archChanId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${archChanId}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${archChanId}::uuid, ${wsId}::uuid, ${`b11-arch-${randomUUID().slice(0, 8)}`}, 'B11 Archive Replay')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsId}::uuid, ${archChanId}::uuid, ${requesterPartId}::uuid, 'member'),
        (${wsId}::uuid, ${archChanId}::uuid, ${assigneePartId}::uuid, 'member')`;

    const archCreateKey = must(parseIdempotencyKey(`arch-c-${randomUUID()}`));
    const archCreateCmd = {
      conversationId: archChanId,
      assigneeParticipantId: assigneePartId,
      title: "Archived channel create replay",
      body: "Must still replay after channel archival",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: archCreateKey,
    };
    const beforeArch = await createRequest(rlsDb, requester, archCreateCmd);
    expect(beforeArch.ok).toBe(true);
    if (!beforeArch.ok) return;

    await admin`
      update public.conversations set archived_at = now() where id = ${archChanId}::uuid`;

    const afterArchReplay = await createRequest(
      rlsDb,
      requester,
      archCreateCmd,
    );
    expect(afterArchReplay.ok).toBe(true);
    if (afterArchReplay.ok) {
      expect(afterArchReplay.value.replayed).toBe(true);
      expect(afterArchReplay.value.request.id).toBe(
        beforeArch.value.request.id,
      );
    }

    const afterArchFresh = await createRequest(rlsDb, requester, {
      ...archCreateCmd,
      idempotencyKey: must(parseIdempotencyKey(`arch-fresh-${randomUUID()}`)),
    });
    expect(afterArchFresh.ok).toBe(false);
    if (!afterArchFresh.ok) {
      expect(afterArchFresh.error._tag).toBe("Conflict");
    }
  });

  test("[control:b11-core-append] [control:b11-liveness-admin] full requiresReview lifecycle, return deadline rules, conditional mentions, immutability, delivery payload, max lengths, list/status pagination, and adminCancel privacy", async () => {
    const maxTitle = `maxboundarytoken ${"word ".repeat(36)}end`;
    expect(Array.from(maxTitle).length).toBe(200);
    const maxBody = `${"bodyword ".repeat(1333)}end`;
    expect(Array.from(maxBody).length).toBe(12_000);
    const maxResp = `${"respword ".repeat(1333)}end`;
    expect(Array.from(maxResp).length).toBe(12_000);
    const maxNote = `${"noteword ".repeat(222)}ok`;
    expect(Array.from(maxNote).length).toBe(2_000);

    const created = await createRequest(rlsDb, requester, {
      conversationId: mainChannelId,
      assigneeParticipantId: assigneePartId,
      title: maxTitle,
      body: maxBody,
      input: { scope: "max-boundary" },
      requiresReview: true,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`full-${randomUUID()}`)),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const reqId = created.value.request.id;
    const originMsgId = created.value.messageId;
    const originOutboxId = created.value.outboxId;
    expect(originOutboxId).not.toBeNull();

    const editAttempt = await editMessage(rlsDb, requester, {
      conversationId: mainChannelId,
      messageId: originMsgId,
      blocks: [{ type: "text", text: "cannot edit request" }],
    });
    expect(editAttempt.ok).toBe(false);
    if (!editAttempt.ok) {
      expect(editAttempt.error._tag).toBe("Conflict");
    }

    const deleteAttempt = await deleteMessage(rlsDb, owner, {
      conversationId: mainChannelId,
      messageId: originMsgId,
    });
    expect(deleteAttempt.ok).toBe(false);
    if (!deleteAttempt.ok) {
      expect(deleteAttempt.error._tag).toBe("Conflict");
    }

    const revAttempt = await listMessageRevisions(
      rlsDb,
      requester,
      mainChannelId,
      originMsgId,
    );
    expect(revAttempt.ok).toBe(false);
    if (!revAttempt.ok) {
      expect(revAttempt.error._tag).toBe("MessageUnavailable");
    }

    if (originOutboxId !== null) {
      const workerAuth = await authorizeWorkerOutbox(
        workerLookup,
        wsId,
        originOutboxId,
      );
      expect(workerAuth.ok).toBe(true);
      if (workerAuth.ok) {
        const expanded = await expandOutbox(
          workerDb,
          workerAuth.value,
          originOutboxId,
        );
        expect(expanded.ok).toBe(true);
        const claimed = await claimDelivery(
          workerDb,
          workerAuth.value,
          originOutboxId,
        );
        expect(claimed.ok && claimed.value.kind === "claimed").toBe(true);
        if (claimed.ok && claimed.value.kind === "claimed") {
          const dlv = claimed.value.delivery;
          const payload = await withRlsTransaction(
            workerDb,
            workerAuth.value,
            (tx) => loadDeliveryPayloadInTx(tx, dlv.deliveryId, dlv.leaseToken),
          );
          expect(payload.ok && payload.value?.mode === "full").toBe(true);
          if (payload.ok && payload.value?.mode === "full") {
            expect(payload.value.record.rawMessage.kind).toBe("request");
            expect(payload.value.record.rawMessage.requestId).toBe(reqId);
            expect(payload.value.record.rawMessage.correlationId).toBe(
              created.value.request.correlationId,
            );
            const assembled = assembleConversationMessages(
              [payload.value.record.rawMessage],
              new Map(),
              new Map([
                [
                  payload.value.record.rawMessage.id,
                  payload.value.record.mentions,
                ],
              ]),
            );
            expect(assembled.ok).toBe(true);
            if (assembled.ok) {
              const firstMsg = assembled.value[0];
              expect(firstMsg?.status).toBe("live");
              if (firstMsg !== undefined && firstMsg.status === "live") {
                expect(firstMsg.kind).toBe("request");
                expect(firstMsg.blocks.length).toBe(2);
                expect(firstMsg.blocks[1]).toEqual({
                  type: "request_ref",
                  requestId: reqId,
                  action: "create",
                  status: "requested",
                });
              }
            }
          }
        }
      }
    }

    const searchHit = await searchMessages(rlsDb, requester, {
      query: "maxboundarytoken",
      conversationId: mainChannelId,
      limit: 10,
    });
    expect(searchHit.ok).toBe(true);
    if (searchHit.ok) {
      const hit = searchHit.value.hits.find((h) => h.messageId === originMsgId);
      expect(hit?.kind).toBe("request");
      expect(hit?.requestId).toBe(reqId);
    }

    const inboxPoll = await pollInbox(rlsDb, assignee, {
      afterCursor: 0n,
      limit: 50,
      unreadOnly: false,
    });
    expect(inboxPoll.ok).toBe(true);
    if (inboxPoll.ok) {
      const item = inboxPoll.value.items.find(
        (entry) => entry.message.id === originMsgId,
      );
      expect(item?.message.kind).toBe("request");
      expect(item?.message.requestId).toBe(reqId);
    }

    const acceptRes = await transitionRequest(rlsDb, assignee, {
      requestId: reqId,
      action: "accept",
      idempotencyKey: must(parseIdempotencyKey(`step-accept-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(acceptRes.ok).toBe(true);

    const askRes = await transitionRequest(rlsDb, assignee, {
      requestId: reqId,
      action: "ask_input",
      idempotencyKey: must(parseIdempotencyKey(`step-ask-${randomUUID()}`)),
      note: maxNote,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(askRes.ok).toBe(true);

    const provideRes = await transitionRequest(rlsDb, requester, {
      requestId: reqId,
      action: "provide_input",
      idempotencyKey: must(parseIdempotencyKey(`step-provide-${randomUUID()}`)),
      note: "Here are the details",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(provideRes.ok).toBe(true);

    const resp1 = await transitionRequest(rlsDb, assignee, {
      requestId: reqId,
      action: "respond",
      idempotencyKey: must(parseIdempotencyKey(`step-resp1-${randomUUID()}`)),
      note: null,
      responseText: maxResp,
      responseData: { attempt: 1, ok: false },
      expiresInSeconds: null,
    });
    expect(resp1.ok).toBe(true);
    if (!resp1.ok || resp1.value._tag !== "Transitioned") return;
    expect(resp1.value.value.request.status).toBe("submitted");
    expect(resp1.value.value.responseId).not.toBeNull();

    await admin`
      update public.requests
         set expires_at = now() + interval '30 seconds'
       where id = ${reqId}::uuid`;

    const returnNeedsDeadline = await transitionRequest(rlsDb, requester, {
      requestId: reqId,
      action: "return",
      idempotencyKey: must(
        parseIdempotencyKey(`step-ret-fail-${randomUUID()}`),
      ),
      note: "Please fix item 2",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(returnNeedsDeadline.ok).toBe(false);
    if (!returnNeedsDeadline.ok) {
      expect(returnNeedsDeadline.error._tag).toBe("InvalidInput");
    }

    const returnWithDeadline = await transitionRequest(rlsDb, requester, {
      requestId: reqId,
      action: "return",
      idempotencyKey: must(parseIdempotencyKey(`step-ret-ok-${randomUUID()}`)),
      note: "Please fix item 2",
      responseText: null,
      responseData: null,
      expiresInSeconds: 600,
    });
    expect(returnWithDeadline.ok).toBe(true);
    if (
      !returnWithDeadline.ok ||
      returnWithDeadline.value._tag !== "Transitioned"
    ) {
      return;
    }
    expect(returnWithDeadline.value.value.request.status).toBe("needs_input");
    expect(returnWithDeadline.value.value.request.awaiting).toBe("assignee");

    const provideWrongAwaiting = await transitionRequest(rlsDb, requester, {
      requestId: reqId,
      action: "provide_input",
      idempotencyKey: must(
        parseIdempotencyKey(`step-prov-bad-${randomUUID()}`),
      ),
      note: "Cannot provide when awaiting assignee",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(provideWrongAwaiting.ok).toBe(false);
    if (!provideWrongAwaiting.ok) {
      expect(provideWrongAwaiting.error._tag).toBe("InvalidTransition");
    }

    const resp2 = await transitionRequest(rlsDb, assignee, {
      requestId: reqId,
      action: "respond",
      idempotencyKey: must(parseIdempotencyKey(`step-resp2-${randomUUID()}`)),
      note: null,
      responseText: "Fixed version",
      responseData: { attempt: 2, ok: true },
      expiresInSeconds: null,
    });
    expect(resp2.ok).toBe(true);

    const completeRes = await transitionRequest(rlsDb, requester, {
      requestId: reqId,
      action: "complete",
      idempotencyKey: must(parseIdempotencyKey(`step-done-${randomUUID()}`)),
      note: "Looks good",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(completeRes.ok).toBe(true);
    if (!completeRes.ok || completeRes.value._tag !== "Transitioned") return;
    expect(completeRes.value.value.request.status).toBe("completed");

    const statusRes = await getRequestStatus(rlsDb, bystander, reqId);
    expect(statusRes.ok).toBe(true);
    if (!statusRes.ok) return;
    expect(statusRes.value.request.status).toBe("completed");
    expect(statusRes.value.request.body).toBe(maxBody);
    expect(statusRes.value.responses.length).toBe(2);
    expect(statusRes.value.responses[0]?.attempt).toBe(1);
    expect(statusRes.value.responses[1]?.attempt).toBe(2);
    expect(statusRes.value.transitions.length).toBe(8);
    expect(statusRes.value.historyTruncated).toBe(false);

    const crossWsStatus = await getRequestStatus(rlsDb, otherWsHuman, reqId);
    expect(crossWsStatus.ok).toBe(false);
    if (!crossWsStatus.ok) {
      expect(crossWsStatus.error._tag).toBe("RequestUnavailable");
    }

    const noReadScope = await getRequestStatus(rlsDb, machineWriteOnly, reqId);
    expect(noReadScope.ok).toBe(false);
    if (!noReadScope.ok) {
      expect(noReadScope.error._tag).toBe("Forbidden");
    }

    const noWriteScope = await createRequest(rlsDb, machineReadOnly, {
      conversationId: mainChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Should fail",
      body: "Missing requests:write",
      input: {},
      requiresReview: false,
      expiresInSeconds: 300,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`nowrite-${randomUUID()}`)),
    });
    expect(noWriteScope.ok).toBe(false);
    if (!noWriteScope.ok) {
      expect(noWriteScope.error._tag).toBe("Forbidden");
    }

    const privReq = await createRequest(rlsDb, requester, {
      conversationId: privateChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Private admin cancel target",
      body: "Secret channel content",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`priv-${randomUUID()}`)),
    });
    expect(privReq.ok).toBe(true);
    if (!privReq.ok) return;

    const nonAdminCancel = await adminCancelRequest(rlsDb, bystander, {
      requestId: privReq.value.request.id,
      idempotencyKey: must(parseIdempotencyKey(`nonadm-${randomUUID()}`)),
      reason: "Not an admin",
    });
    expect(nonAdminCancel.ok).toBe(false);
    if (!nonAdminCancel.ok) {
      expect(nonAdminCancel.error._tag).toBe("Forbidden");
    }

    const nonMemberAdminCancel = await adminCancelRequest(
      rlsDb,
      nonMemberAdmin,
      {
        requestId: privReq.value.request.id,
        idempotencyKey: must(parseIdempotencyKey(`nmadm-${randomUUID()}`)),
        reason: "Compliance stop",
      },
    );
    expect(nonMemberAdminCancel.ok).toBe(true);
    if (
      !nonMemberAdminCancel.ok ||
      nonMemberAdminCancel.value._tag !== "Cancelled"
    ) {
      return;
    }
    expect(nonMemberAdminCancel.value.value.status).toBe("cancelled");
    expect(nonMemberAdminCancel.value.value.outboxId).toBeNull();

    const privCancelTr = await admin<
      { readonly via_admin: boolean; readonly message_id: string | null }[]
    >`
      select via_admin, message_id
      from public.request_transitions
      where request_id = ${privReq.value.request.id}::uuid
        and seq = 1`;
    expect([...privCancelTr]).toEqual([{ via_admin: true, message_id: null }]);

    const archReq = await createRequest(rlsDb, requester, {
      conversationId: archivedChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Archived member admin cancel",
      body: "Will be archived before cancel",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`arch-${randomUUID()}`)),
    });
    expect(archReq.ok).toBe(true);
    if (!archReq.ok) return;

    await admin`
      update public.conversations
         set archived_at = now()
       where id = ${archivedChannelId}::uuid`;

    const participantInArchived = await transitionRequest(rlsDb, assignee, {
      requestId: archReq.value.request.id,
      action: "accept",
      idempotencyKey: must(parseIdempotencyKey(`arch-acc-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(participantInArchived.ok).toBe(false);
    if (!participantInArchived.ok) {
      expect(participantInArchived.error._tag).toBe("Conflict");
    }

    const memberAdminCancel = await adminCancelRequest(rlsDb, owner, {
      requestId: archReq.value.request.id,
      idempotencyKey: must(parseIdempotencyKey(`arch-adm-${randomUUID()}`)),
      reason: "Archived cleanup",
    });
    expect(memberAdminCancel.ok).toBe(true);
    if (!memberAdminCancel.ok || memberAdminCancel.value._tag !== "Cancelled") {
      return;
    }
    expect(memberAdminCancel.value.value.outboxId).not.toBeNull();

    const memberCancelTr = await admin<
      { readonly via_admin: boolean; readonly message_id: string | null }[]
    >`
      select via_admin, message_id
      from public.request_transitions
      where request_id = ${archReq.value.request.id}::uuid
        and seq = 1`;
    expect(memberCancelTr[0]?.via_admin).toBe(true);
    expect(memberCancelTr[0]?.message_id).not.toBeNull();
    if (memberCancelTr[0]?.message_id != null) {
      const mentionRows = await admin<{ readonly count: number }[]>`
        select count(*)::integer as count
        from public.message_mentions
        where message_id = ${memberCancelTr[0].message_id}::uuid`;
      expect(mentionRows[0]?.count).toBe(0);
    }

    const condConvId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${condConvId}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${condConvId}::uuid, ${wsId}::uuid, ${`cond-${condConvId.slice(0, 8)}`}, 'Cond Mentions')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsId}::uuid, ${condConvId}::uuid, ${requesterPartId}::uuid, 'owner'),
        (${wsId}::uuid, ${condConvId}::uuid, ${assigneePartId}::uuid, 'member')`;

    const condReq = await createRequest(rlsDb, requester, {
      conversationId: condConvId,
      assigneeParticipantId: assigneePartId,
      title: "Counterpart leaves",
      body: "Test conditional mention on terminal decline",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`cond-${randomUUID()}`)),
    });
    expect(condReq.ok).toBe(true);
    if (!condReq.ok) return;

    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${condConvId}::uuid
         and participant_id = ${requesterPartId}::uuid`;

    const acceptInactive = await transitionRequest(rlsDb, assignee, {
      requestId: condReq.value.request.id,
      action: "accept",
      idempotencyKey: must(parseIdempotencyKey(`cond-acc-${randomUUID()}`)),
      note: null,
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(acceptInactive.ok).toBe(false);
    if (!acceptInactive.ok) {
      expect(acceptInactive.error._tag).toBe("Conflict");
    }

    const declineInactive = await transitionRequest(rlsDb, assignee, {
      requestId: condReq.value.request.id,
      action: "decline",
      idempotencyKey: must(parseIdempotencyKey(`cond-dec-${randomUUID()}`)),
      note: "Requester left",
      responseText: null,
      responseData: null,
      expiresInSeconds: null,
    });
    expect(declineInactive.ok).toBe(true);
    if (
      !declineInactive.ok ||
      declineInactive.value._tag !== "Transitioned" ||
      declineInactive.value.value.messageId === null
    ) {
      return;
    }
    const declineMentions = await admin<{ readonly count: number }[]>`
      select count(*)::integer as count
      from public.message_mentions
      where message_id = ${declineInactive.value.value.messageId}::uuid`;
    expect(declineMentions[0]?.count).toBe(0);

    const extAssign = await createRequest(rlsDb, requester, {
      conversationId: mainChannelId,
      assigneeParticipantId: externalContactPartId,
      title: "Assign external contact",
      body: "Verify class-6 contacts lock when assignee is external",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`ext-${randomUUID()}`)),
    });
    expect(extAssign.ok).toBe(true);

    const listPage1 = await listRequests(rlsDb, assignee, {
      role: "assignee",
      limit: 2,
    });
    expect(listPage1.ok).toBe(true);
    if (!listPage1.ok) return;
    expect(listPage1.value.requests.length).toBe(2);
    expect(listPage1.value.hasMore).toBe(true);
    expect(listPage1.value.nextCursor).not.toBeNull();
    if (listPage1.value.nextCursor !== null) {
      const listPage2 = await listRequests(rlsDb, assignee, {
        role: "assignee",
        cursor: listPage1.value.nextCursor,
        limit: 2,
      });
      expect(listPage2.ok).toBe(true);
      if (listPage2.ok) {
        const ids1 = new Set(listPage1.value.requests.map((r) => r.id));
        for (const r of listPage2.value.requests) {
          expect(ids1.has(r.id)).toBe(false);
        }
      }
    }

    const truncReq = await createRequest(rlsDb, requester, {
      conversationId: mainChannelId,
      assigneeParticipantId: assigneePartId,
      title: "Truncated history",
      body: "Over 100 transitions",
      input: {},
      requiresReview: true,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
      idempotencyKey: must(parseIdempotencyKey(`trunc-${randomUUID()}`)),
    });
    expect(truncReq.ok).toBe(true);
    if (!truncReq.ok) return;

    await admin`
      insert into public.request_transitions (
        workspace_id,
        conversation_id,
        request_id,
        seq,
        action,
        from_status,
        to_status,
        awaiting_after,
        actor_kind,
        actor_participant_id,
        via_admin,
        expiry_trigger,
        message_id,
        response_id,
        note,
        occurred_at
      )
      select
        ${wsId}::uuid,
        ${mainChannelId}::uuid,
        ${truncReq.value.request.id}::uuid,
        g,
        'accept',
        'requested',
        'accepted',
        null,
        'participant',
        ${assigneePartId}::uuid,
        false,
        null,
        ${truncReq.value.messageId}::uuid,
        null,
        null,
        now() + make_interval(secs => g)
      from generate_series(1, 102) as g`;

    const truncStatus = await getRequestStatus(
      rlsDb,
      requester,
      truncReq.value.request.id,
    );
    expect(truncStatus.ok).toBe(true);
    if (truncStatus.ok) {
      expect(truncStatus.value.historyTruncated).toBe(true);
      expect(truncStatus.value.transitions.length).toBe(100);
      expect(truncStatus.value.transitions[0]?.seq).toBe(3);
      expect(truncStatus.value.transitions[99]?.seq).toBe(102);
    }
  });

  test("worker expiry sweep paginates keyset due requests, expires with sweep trigger, and resets nech.request_id on idle connection", async () => {
    const dueIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const created = await createRequest(rlsDb, requester, {
        conversationId: mainChannelId,
        assigneeParticipantId: assigneePartId,
        title: `Sweep target ${String(i)}`,
        body: "Due for sweep",
        input: {},
        requiresReview: false,
        expiresInSeconds: 120,
        threadRootMessageId: null,
        causationMessageId: null,
        idempotencyKey: must(
          parseIdempotencyKey(`sweep-${String(i)}-${randomUUID()}`),
        ),
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      dueIds.push(created.value.request.id);
      await admin`
        update public.requests
           set expires_at = created_at + (${String(i + 1)} || ' microseconds')::interval
         where id = ${created.value.request.id}::uuid`;
    }

    const seenDueIds = new Set<string>();
    const allListed: { readonly requestId: string }[] = [];
    let afterExpiresAt: string | undefined;
    let afterId: RequestId | undefined;
    let pages = 0;
    while (pages < 100) {
      pages += 1;
      const page = await listDueRequestsForWorker(workerDb, {
        ...(afterExpiresAt !== undefined && afterId !== undefined
          ? { afterExpiresAt, afterId }
          : {}),
        limit: 2,
      });
      expect(page.ok).toBe(true);
      if (!page.ok) return;
      for (const item of page.value) {
        expect(seenDueIds.has(item.requestId)).toBe(false);
        seenDueIds.add(item.requestId);
        allListed.push(item);
      }
      const lastItem = page.value[page.value.length - 1];
      if (page.value.length < 2 || lastItem === undefined) {
        break;
      }
      afterExpiresAt = lastItem.expiresAtCursor;
      afterId = lastItem.requestId;
    }
    expect(pages).toBeGreaterThanOrEqual(2);
    for (const id of dueIds) {
      expect(allListed.some((item) => item.requestId === id)).toBe(true);
    }

    const firstDueId = must(parseRequestId(dueIds[0] ?? ""));
    const workerPrincipal = await authorizeWorkerRequest(
      workerRequestLookup,
      wsId,
      firstDueId,
    );
    expect(workerPrincipal.ok).toBe(true);
    if (!workerPrincipal.ok) return;

    const expiredFirst = await expireRequest(
      singleWorkerDb,
      workerPrincipal.value,
      firstDueId,
    );
    expect(expiredFirst).toEqual({ ok: true, value: { kind: "expired" } });

    const idleAfterWorker = await inspectIdleConnection(singleWorkerDb);
    expect(idleAfterWorker.ok).toBe(true);
    if (idleAfterWorker.ok) {
      expect(idleAfterWorker.value.claims.requestId).toBeNull();
      expect(idleAfterWorker.value.claims.workspaceId).toBeNull();
      expect(idleAfterWorker.value.claims.principalKind).toBeNull();
      expect(idleAfterWorker.value.unboundWorkspaceReadErrorCode).toBe("42501");
    }

    const repeatExpire = await expireRequest(
      singleWorkerDb,
      workerPrincipal.value,
      firstDueId,
    );
    expect(repeatExpire).toEqual({
      ok: true,
      value: { kind: "already_terminal" },
    });

    const sweepAudit = await admin<
      { readonly actor_kind: string; readonly trigger: string | null }[]
    >`
      select actor_kind, metadata->>'trigger' as trigger
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and entity_id = ${firstDueId}::uuid
        and event_type = 'request.expired'`;
    expect([...sweepAudit]).toEqual([
      { actor_kind: "system_worker", trigger: "sweep" },
    ]);

    for (const id of dueIds.slice(1)) {
      const reqId = must(parseRequestId(id));
      const p = await authorizeWorkerRequest(workerRequestLookup, wsId, reqId);
      expect(p.ok).toBe(true);
      if (p.ok) {
        const res = await expireRequest(workerDb, p.value, reqId);
        expect(res).toEqual({ ok: true, value: { kind: "expired" } });
      }
    }
  });

  test("[control:b11-no-deadlock] concurrent create, respond, cancel, leave, and worker sweep resolve first-commit-wins with 0 PostgreSQL 40P01 deadlocks", async () => {
    const raceConvId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${raceConvId}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${raceConvId}::uuid, ${wsId}::uuid, ${`race-${raceConvId.slice(0, 8)}`}, 'Race Channel')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsId}::uuid, ${raceConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
        (${wsId}::uuid, ${raceConvId}::uuid, ${requesterPartId}::uuid, 'member'),
        (${wsId}::uuid, ${raceConvId}::uuid, ${assigneePartId}::uuid, 'member'),
        (${wsId}::uuid, ${raceConvId}::uuid, ${bystanderPartId}::uuid, 'member')`;

    const deadlockErrors: string[] = [];
    const recordIfDeadlock = (reason: string): void => {
      if (
        reason.includes("40P01") ||
        reason.toLowerCase().includes("deadlock")
      ) {
        deadlockErrors.push(reason);
      }
    };

    let cancelWins = 0;
    let respondWins = 0;

    for (let round = 0; round < 6; round += 1) {
      const created = await createRequest(rlsDb, requester, {
        conversationId: raceConvId,
        assigneeParticipantId: assigneePartId,
        title: `Race round ${String(round)}`,
        body: "First commit wins race",
        input: {},
        requiresReview: false,
        expiresInSeconds: 300,
        threadRootMessageId: null,
        causationMessageId: null,
        idempotencyKey: must(
          parseIdempotencyKey(`race-create-${String(round)}-${randomUUID()}`),
        ),
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const reqId = created.value.request.id;

      const sweepPrincipal = await authorizeWorkerRequest(
        workerRequestLookup,
        wsId,
        reqId,
      );
      expect(sweepPrincipal.ok).toBe(true);
      if (!sweepPrincipal.ok) return;

      const concurrentCreates = Array.from({ length: 2 }, (_, idx) =>
        createRequest(rlsDb, requester, {
          conversationId: raceConvId,
          assigneeParticipantId: assigneePartId,
          title: `Concurrent create ${String(round)}-${String(idx)}`,
          body: "Background create load",
          input: {},
          requiresReview: false,
          expiresInSeconds: 300,
          threadRootMessageId: null,
          causationMessageId: null,
          idempotencyKey: must(
            parseIdempotencyKey(
              `race-bg-${String(round)}-${String(idx)}-${randomUUID()}`,
            ),
          ),
        }),
      );

      const leaveTask =
        round === 5
          ? withRlsTransaction(rlsDb, bystander, (tx) =>
              leaveConversationInTx(tx, bystander, raceConvId),
            )
          : Promise.resolve({ ok: true as const, value: null });

      const [cancelRes, respondRes, sweepRes, leaveRes, ...bgCreates] =
        await Promise.all([
          transitionRequest(rlsDb, requester, {
            requestId: reqId,
            action: "cancel",
            idempotencyKey: must(
              parseIdempotencyKey(
                `race-cancel-${String(round)}-${randomUUID()}`,
              ),
            ),
            note: "Cancelling concurrently",
            responseText: null,
            responseData: null,
            expiresInSeconds: null,
          }),
          transitionRequest(rlsDb, assignee, {
            requestId: reqId,
            action: "respond",
            idempotencyKey: must(
              parseIdempotencyKey(`race-resp-${String(round)}-${randomUUID()}`),
            ),
            note: null,
            responseText: "Responding concurrently",
            responseData: { round },
            expiresInSeconds: null,
          }),
          expireRequest(workerDb, sweepPrincipal.value, reqId),
          leaveTask,
          ...concurrentCreates,
        ]);

      if (!cancelRes.ok) {
        const { error } = cancelRes;
        expect(error._tag).not.toBe("PolicyBudgetExceeded");
        recordIfDeadlock(error.reason);
      }
      if (!respondRes.ok) {
        const { error } = respondRes;
        expect(error._tag).not.toBe("PolicyBudgetExceeded");
        recordIfDeadlock(error.reason);
      }
      if (!sweepRes.ok) {
        const { error } = sweepRes;
        expect(error._tag).not.toBe("PolicyBudgetExceeded");
        recordIfDeadlock(error.reason);
      }
      if (!leaveRes.ok) {
        const { error } = leaveRes;
        expect(error._tag).not.toBe("PolicyBudgetExceeded");
        recordIfDeadlock(error.reason);
      }
      for (const bg of bgCreates) {
        if (!bg.ok) {
          const { error } = bg;
          expect(error._tag).not.toBe("PolicyBudgetExceeded");
          recordIfDeadlock(error.reason);
        }
      }

      const cancelSucceeded =
        cancelRes.ok && cancelRes.value._tag === "Transitioned";
      const respondSucceeded =
        respondRes.ok && respondRes.value._tag === "Transitioned";
      expect(Number(cancelSucceeded) + Number(respondSucceeded)).toBe(1);

      if (cancelSucceeded) {
        cancelWins += 1;
        expect(respondRes.ok).toBe(false);
        if (!respondRes.ok) {
          expect(respondRes.error._tag).toBe("InvalidTransition");
        }
      } else {
        respondWins += 1;
        expect(cancelRes.ok).toBe(false);
        if (!cancelRes.ok) {
          expect(cancelRes.error._tag).toBe("InvalidTransition");
        }
      }

      expect(sweepRes.ok).toBe(true);
    }

    expect(deadlockErrors).toEqual([]);
    expect(cancelWins + respondWins).toBe(6);
  });
});
