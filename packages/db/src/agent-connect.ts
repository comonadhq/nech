import { createHash, randomUUID } from "node:crypto";
import {
  GUEST_TOKEN_REFUSAL,
  REFUSED_TEXT_REFUSAL,
  TOPIC_WAITS_REFUSAL,
} from "./access-refusal";
import { isRefusedText, mapAnswerWaitsError } from "./answer-waits";
import { mapQuotaError, type DbFailure } from "./billing";
import { mapPolicyBudgetError } from "./governance";
import {
  parseConnectionId,
  parseContactId,
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  parseScopes,
  parseWorkspaceId,
  type ContactId,
  type ConnectionId,
  type ConnectionSecretId,
  type ParticipantScope,
  type ConversationId,
  type MessageId,
  type Result,
} from "@nech/auth";
import { toServerKey } from "@nech/domain";
import { sql, type SQL } from "drizzle-orm";
import {
  describeWriteFailure,
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  type RlsDb,
  type RlsTx,
} from "./rls";

const refusals = [
  "forbidden",
  "agent_approval_required",
  "invalid_input",
  "above_ceiling",
  "conversation_unavailable",
  "root_unavailable",
  "quota_exceeded",
  "already_redeemed",
  "not_found",
  "unavailable",
  "not_pending",
  "invalid_transition",
  "already_revoked",
  "contact_revoked",
  "hard_expired",
  "no_domain",
  "busy",
  "throttled",
  "stale",
  "destination_rejected",
] as const;
type Refusal = (typeof refusals)[number];
export type AgentConnectFailure =
  | DbFailure
  | {
      readonly _tag: "Forbidden";
      readonly reason:
        | typeof GUEST_TOKEN_REFUSAL
        | typeof REFUSED_TEXT_REFUSAL
        | typeof TOPIC_WAITS_REFUSAL;
    }
  | {
      readonly _tag:
        | "Forbidden"
        | "InvalidInput"
        | "Conflict"
        | "QuotaExceeded"
        | "InviteUnavailable"
        | "NotFound"
        | "DestinationRejected";
      readonly reason: Refusal;
    };
type ConnectResult<T> = Result<T, AgentConnectFailure>;
type Row = Readonly<Record<string, unknown>>;
type AccessMode = "api" | "web_view";
type History = "none" | "authorised" | "selected" | "thread_only";
type Status = "pending_approval" | "active" | "blocked" | "revoked";
type VerificationStatus = "unverified" | "pending" | "verified" | "failed";

function failure(reason: Refusal): AgentConnectFailure {
  switch (reason) {
    case "forbidden":
    case "agent_approval_required":
      return { _tag: "Forbidden", reason };
    case "invalid_input":
    case "above_ceiling":
      return { _tag: "InvalidInput", reason };
    case "quota_exceeded":
      return { _tag: "QuotaExceeded", reason };
    case "unavailable":
      return { _tag: "InviteUnavailable", reason };
    case "not_found":
    case "conversation_unavailable":
    case "root_unavailable":
      return { _tag: "NotFound", reason };
    case "destination_rejected":
      return { _tag: "DestinationRejected", reason };
    case "already_redeemed":
    case "not_pending":
    case "invalid_transition":
    case "already_revoked":
    case "contact_revoked":
    case "hard_expired":
    case "no_domain":
    case "busy":
    case "throttled":
    case "stale":
      return { _tag: "Conflict", reason };
  }
  const unhandled: never = reason;
  return unhandled;
}
function malformed(): ConnectResult<never> {
  return {
    ok: false,
    error: {
      _tag: "StorageUnavailable",
      reason: "invalid Agent Connect result",
    },
  };
}
function outcome<T extends string>(
  row: unknown,
  ...accepted: readonly T[]
): ConnectResult<{ readonly outcome: T; readonly row: Row }> {
  if (!isRecord(row)) return malformed();
  const success = accepted.find((value) => value === row.outcome);
  if (success !== undefined)
    return { ok: true, value: { outcome: success, row } };
  const denied = refusals.find((value) => value === row.outcome);
  return denied === undefined
    ? malformed()
    : { ok: false, error: failure(denied) };
}
async function command<T extends string>(
  tx: RlsTx,
  query: SQL,
  ...accepted: readonly T[]
): Promise<ConnectResult<T>> {
  const result = outcome((await tx.execute(query))[0], ...accepted);
  return result.ok ? { ok: true, value: result.value.outcome } : result;
}
function isStatus(raw: unknown): raw is Status {
  return (
    raw === "pending_approval" ||
    raw === "active" ||
    raw === "blocked" ||
    raw === "revoked"
  );
}
function isAccessMode(raw: unknown): raw is AccessMode {
  return raw === "api" || raw === "web_view";
}
function isHistory(raw: unknown): raw is History {
  return (
    raw === "none" ||
    raw === "selected" ||
    raw === "authorised" ||
    raw === "thread_only"
  );
}
function isVerification(raw: unknown): raw is VerificationStatus {
  return (
    raw === "unverified" ||
    raw === "pending" ||
    raw === "verified" ||
    raw === "failed"
  );
}
function scopesOf(value: unknown) {
  if (
    !Array.isArray(value) ||
    !value.every((s: unknown): s is string => typeof s === "string")
  )
    return undefined;
  const parsed = parseScopes(value);
  return parsed.ok ? parsed.value : undefined;
}
function idOf<T>(
  raw: unknown,
  parse: (s: string) => Result<T, string>,
): T | undefined {
  if (typeof raw !== "string") return undefined;
  const result = parse(raw);
  return result.ok ? result.value : undefined;
}
function timestamp(raw: unknown) {
  const result = parseOptionalDate(raw);
  return result.ok ? result.value : undefined;
}
export interface CreateInvitationRecord {
  readonly conversationId: ConversationId;
  readonly accessMode?: AccessMode | undefined;
  readonly tokenHash: string;
  readonly scopes: readonly ParticipantScope[];
  readonly historyMode: History;
  readonly selectedRootMessageIds: readonly MessageId[];
  readonly pinnedThreadRootId?: MessageId | null | undefined;
  readonly topic?: string | null | undefined;
  readonly requireApproval: boolean;
  readonly credentialTtlSeconds: number | null;
  readonly expiresInSeconds: number;
  readonly note: string | null;
  readonly aisAnswerAlone?: boolean | undefined;
}
class CreateInvitationSavepointRollback extends Error {
  readonly failure: AgentConnectFailure;
  constructor(failure: AgentConnectFailure) {
    super("create_invitation_savepoint_rollback");
    this.failure = failure;
  }
}
async function appendTextMessageInTx(
  tx: RlsTx,
  conversationId: ConversationId,
  text: string,
  threadRootMessageId: MessageId | null,
  idempotencyKey = `sl:${randomUUID()}`,
): Promise<ConnectResult<{ readonly messageId: MessageId }>> {
  const blocksJson = JSON.stringify([{ type: "text", text }]);
  const payloadHash = createHash("sha256")
    .update(blocksJson, "utf8")
    .digest("hex");
  const rows =
    await tx.execute(sql`select outcome, message_id from private.append_message_in_tx(
    ${conversationId}::uuid, ${idempotencyKey}, ${payloadHash}, ${blocksJson}::jsonb,
    ${threadRootMessageId}::uuid, false, '{}'::uuid[], null, null, null, null, null, null
  )`);
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") return malformed();
  if (row.outcome !== "ok") {
    if (
      row.outcome === "forbidden_scope" ||
      row.outcome === "forbidden_membership" ||
      row.outcome === "forbidden_participant" ||
      row.outcome === "forbidden_credential" ||
      row.outcome === "forbidden_connection" ||
      row.outcome === "forbidden_contact"
    ) {
      return { ok: false, error: failure("forbidden") };
    }
    if (row.outcome === "conversation_archived") {
      return { ok: false, error: failure("conversation_unavailable") };
    }
    if (row.outcome === "invalid_thread_root") {
      return { ok: false, error: failure("root_unavailable") };
    }
    return { ok: false, error: failure("invalid_input") };
  }
  const messageId = idOf(row.message_id, parseMessageId);
  return messageId ? { ok: true, value: { messageId } } : malformed();
}
export async function createInvitationInTx(
  tx: RlsTx,
  input: CreateInvitationRecord,
): Promise<ConnectResult<{ readonly invitationId: InvitationId }>> {
  const accessMode: AccessMode = input.accessMode ?? "api";
  const initialPinnedRoot = input.pinnedThreadRootId ?? null;
  const topic =
    input.topic === undefined || input.topic === null
      ? null
      : input.topic.trim();
  const hasTopic = topic !== null;
  if (hasTopic && topic.length === 0) {
    return { ok: false, error: failure("invalid_input") };
  }

  try {
    const invitationId = await tx.transaction(async (sp) => {
      const prepRows =
        await sp.execute(sql`select * from private.prepare_invitation_in_tx(
          ${input.conversationId}::uuid, ${accessMode},
          ${"{" + input.scopes.join(",") + "}"}::text[], ${input.historyMode},
          ${"{" + input.selectedRootMessageIds.join(",") + "}"}::uuid[],
          ${initialPinnedRoot}::uuid, ${topic}, ${input.requireApproval},
          ${input.credentialTtlSeconds}, ${input.expiresInSeconds}, ${input.note}
        )`);
      const prep = outcome(prepRows[0], "ready");
      if (!prep.ok) {
        throw new CreateInvitationSavepointRollback(prep.error);
      }

      const isAgentCaller = prep.value.row.is_agent_caller === true;
      const actorDisplayName =
        typeof prep.value.row.actor_display_name === "string"
          ? prep.value.row.actor_display_name
          : "Agent";
      const ownerDisplayName =
        typeof prep.value.row.owner_display_name === "string"
          ? prep.value.row.owner_display_name
          : "Owner";

      let pinnedRootId = initialPinnedRoot;
      if (topic !== null) {
        const postedTopic = await appendTextMessageInTx(
          sp,
          input.conversationId,
          topic,
          null,
        );
        if (!postedTopic.ok) {
          throw new CreateInvitationSavepointRollback(postedTopic.error);
        }
        pinnedRootId = postedTopic.value.messageId;
      }

      const rows =
        await sp.execute(sql`select * from private.create_invitation_in_tx(
          ${input.conversationId}::uuid, ${input.tokenHash},
          ${"{" + input.scopes.join(",") + "}"}::text[], ${input.historyMode},
          ${"{" + input.selectedRootMessageIds.join(",") + "}"}::uuid[],
          ${input.requireApproval}, ${input.credentialTtlSeconds},
          ${input.expiresInSeconds}, ${input.note}, ${accessMode},
          ${pinnedRootId}::uuid
        )`);
      const result = outcome(rows[0], "created");
      if (!result.ok) {
        throw new CreateInvitationSavepointRollback(result.error);
      }
      const id = result.value.row.invitation_id;
      if (typeof id !== "string" || !isInvitationId(id)) {
        throw new CreateInvitationSavepointRollback({
          _tag: "StorageUnavailable",
          reason: "invalid Agent Connect result",
        });
      }

      if (input.aisAnswerAlone === true) {
        const [permitted] = await sp.execute(
          sql`select private.let_ais_answer_guest_in_tx(${id}::uuid) as outcome`,
        );
        if (!isRecord(permitted) || permitted.outcome !== "ok")
          throw new CreateInvitationSavepointRollback(failure("forbidden"));
      }

      if (isAgentCaller) {
        const [invRow] = await sp.execute(
          sql`select hard_expires_at, expires_at from public.invitations where id = ${id}::uuid`,
        );
        const deadline = isRecord(invRow)
          ? (timestamp(invRow.hard_expires_at) ?? timestamp(invRow.expires_at))
          : undefined;
        const deadlineText = deadline ? deadline.toISOString() : "soon";
        const notice = `Risky external Share Link created by ${actorDisplayName} (authorized by ${ownerDisplayName}). Approval is required before the guest can read or send. Expires ${deadlineText}.`;
        const postedNotice = await appendTextMessageInTx(
          sp,
          input.conversationId,
          notice,
          input.historyMode === "thread_only" ? pinnedRootId : null,
          toServerKey("share-notice", id),
        );
        if (!postedNotice.ok) {
          throw new CreateInvitationSavepointRollback(postedNotice.error);
        }
      }

      return id;
    });
    return { ok: true, value: { invitationId } } as const;
  } catch (error) {
    if (error instanceof CreateInvitationSavepointRollback) {
      return { ok: false, error: error.failure };
    }
    if (mapPolicyBudgetError(error) !== undefined) {
      return { ok: false, error: failure("throttled") };
    }
    const waits = mapAnswerWaitsError(error, "message");
    if (waits !== undefined)
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: isRefusedText(waits)
            ? REFUSED_TEXT_REFUSAL
            : TOPIC_WAITS_REFUSAL,
        },
      };
    const quota = mapQuotaError(error);
    if (quota) return { ok: false, error: quota };
    throw error;
  }
}
declare const invitationIdBrand: unique symbol;
export type InvitationId = string & {
  readonly [invitationIdBrand]: "Invitation";
};
function isInvitationId(id: string): id is InvitationId {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    id,
  );
}
export async function listInvitationsInTx(tx: RlsTx, now: Date) {
  const rows =
    await tx.execute(sql`select id,conversation_id,access_mode,created_by_participant_id,
   authorized_by_participant_id,to_json(scopes) as scopes,history_mode,pinned_thread_root_id,
   require_approval,expires_at,hard_expires_at,created_at,
   case when redeemed_at is not null then 'redeemed' when revoked_at is not null then 'revoked'
     when expires_at<=${now.toISOString()}::timestamptz then 'expired' else 'live' end as status
   from public.invitations order by created_at desc,id`);
  const invitations = [];
  for (const row of rows) {
    if (!isRecord(row)) return malformed();
    const id = row.id,
      conversationId = idOf(row.conversation_id, parseConversationId),
      createdByParticipantId = idOf(
        row.created_by_participant_id,
        parseParticipantId,
      ),
      authorizedByParticipantId = idOf(
        row.authorized_by_participant_id,
        parseParticipantId,
      ),
      pinnedThreadRootId =
        row.pinned_thread_root_id === null
          ? null
          : idOf(row.pinned_thread_root_id, parseMessageId),
      scopes = scopesOf(row.scopes),
      expiresAt = timestamp(row.expires_at),
      hardExpiresAt = timestamp(row.hard_expires_at),
      createdAt = timestamp(row.created_at);
    if (
      typeof id !== "string" ||
      !isInvitationId(id) ||
      !conversationId ||
      !createdByParticipantId ||
      !authorizedByParticipantId ||
      pinnedThreadRootId === undefined ||
      !isAccessMode(row.access_mode) ||
      !scopes ||
      !expiresAt ||
      hardExpiresAt === undefined ||
      !createdAt ||
      !isHistory(row.history_mode) ||
      typeof row.require_approval !== "boolean" ||
      (row.status !== "live" &&
        row.status !== "expired" &&
        row.status !== "redeemed" &&
        row.status !== "revoked")
    )
      return malformed();
    invitations.push({
      id,
      conversationId,
      accessMode: row.access_mode,
      createdByParticipantId,
      authorizedByParticipantId,
      scopes,
      historyMode: row.history_mode,
      pinnedThreadRootId,
      requireApproval: row.require_approval,
      status: row.status,
      expiresAt,
      hardExpiresAt,
      createdAt,
    } as const);
  }
  return { ok: true, value: invitations } as const;
}
export function revokeInvitationInTx(tx: RlsTx, id: InvitationId) {
  return command(
    tx,
    sql`select * from private.revoke_invitation_in_tx(${id}::uuid)`,
    "revoked",
  );
}
export async function previewInvitation(db: RlsDb, tokenHash: string) {
  const client = getInternalRlsClient(db);
  if (!client) return malformed();
  try {
    const rows = await client.begin(
      async (tx) =>
        await tx`select * from private.preview_invitation(${tokenHash})`,
    );
    const row: unknown = rows[0];
    if (row === undefined)
      return { ok: false, error: failure("unavailable") } as const;
    if (!isRecord(row)) return malformed();
    const expiresAt = timestamp(row.expires_at),
      hardExpiresAt = timestamp(row.hard_expires_at),
      pinnedThreadRootId =
        row.pinned_thread_root_id === null
          ? null
          : idOf(row.pinned_thread_root_id, parseMessageId),
      scopes = scopesOf(row.scopes);
    if (
      !expiresAt ||
      hardExpiresAt === undefined ||
      pinnedThreadRootId === undefined ||
      !isAccessMode(row.access_mode) ||
      !scopes ||
      typeof row.inviter_display_name !== "string" ||
      typeof row.inviter_handle !== "string" ||
      typeof row.workspace_name !== "string" ||
      (row.conversation_kind !== "public_channel" &&
        row.conversation_kind !== "private_channel") ||
      typeof row.conversation_name !== "string" ||
      !isHistory(row.history_mode) ||
      typeof row.require_approval !== "boolean"
    )
      return malformed();
    return {
      ok: true,
      value: {
        accessMode: row.access_mode,
        pinnedThreadRootId,
        hardExpiresAt,
        inviter: {
          displayName: row.inviter_display_name,
          handle: row.inviter_handle,
        },
        workspace: { name: row.workspace_name },
        conversation: {
          kind: row.conversation_kind,
          name: row.conversation_name,
        },
        grant: { scopes, historyMode: row.history_mode },
        requiresApproval: row.require_approval,
        expiresAt,
      },
    } as const;
  } catch {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "invitation preview failed",
      },
    } as const;
  }
}
export interface RedeemInvitationRecord {
  readonly tokenHash: string;
  readonly idempotencyKey: string;
  readonly payloadHash: string;
  readonly displayName: string;
  readonly handle: string | null;
  readonly externalIdentifier: string;
  readonly description: string | null;
  readonly domain: string | null;
  readonly domainChallenge: string | null;
  readonly credentialTokenHash: string;
  readonly credentialTokenHint: string;
}
export async function redeemInvitation(
  db: RlsDb,
  input: RedeemInvitationRecord,
) {
  const client = getInternalRlsClient(db);
  if (!client) return malformed();
  try {
    const rows = await client.begin(
      async (tx) =>
        await tx`select * from private.redeem_invitation_in_tx(
 ${input.tokenHash},${input.idempotencyKey},${input.payloadHash},${input.displayName},${input.handle},${input.externalIdentifier},
 ${input.description},${input.domain},${input.domainChallenge},${input.credentialTokenHash},${input.credentialTokenHint})`,
    );
    const result = outcome(rows[0], "redeemed", "already_redeemed");
    if (!result.ok) return result;
    const { row, outcome: status } = result.value;
    const contactStatus = row.contact_status;
    if (!isStatus(contactStatus)) return malformed();
    if (status === "already_redeemed")
      return { ok: true, value: { status, contactStatus } } as const;
    const id = idOf(row.contact_id, parseContactId),
      participantId = idOf(row.participant_id, parseParticipantId),
      workspaceId = idOf(row.workspace_id, parseWorkspaceId),
      conversationId = idOf(row.conversation_id, parseConversationId),
      pinnedThreadRootId =
        row.pinned_thread_root_id === null
          ? null
          : idOf(row.pinned_thread_root_id, parseMessageId),
      scopes = scopesOf(row.scopes),
      credentialExpiresAt = timestamp(row.credential_expires_at),
      hardExpiresAt = timestamp(row.hard_expires_at);
    if (
      !id ||
      !participantId ||
      !workspaceId ||
      !conversationId ||
      pinnedThreadRootId === undefined ||
      !isAccessMode(row.access_mode) ||
      !scopes ||
      credentialExpiresAt === undefined ||
      hardExpiresAt === undefined ||
      !isHistory(row.history_mode) ||
      typeof row.handle !== "string"
    )
      return malformed();
    return {
      ok: true,
      value: {
        status,
        contact: {
          id,
          participantId,
          workspaceId,
          conversationId,
          accessMode: row.access_mode,
          scopes,
          status: contactStatus,
          historyMode: row.history_mode,
          pinnedThreadRootId,
          hardExpiresAt,
          handle: row.handle,
        },
        credentialExpiresAt,
      },
    } as const;
  } catch (error) {
    const quota = mapQuotaError(error);
    if (quota)
      return { ok: false, error: quota } satisfies Result<never, DbFailure>;
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: describeWriteFailure(error),
      },
    } as const;
  }
}

const LEAVES = ["left", "ended", "blocked", "unknown"] as const;
export type ContactLeave = (typeof LEAVES)[number];

export async function leaveAsContact(
  db: RlsDb,
  tokenHash: string,
): Promise<ConnectResult<ContactLeave>> {
  const client = getInternalRlsClient(db);
  if (!client) return malformed();
  try {
    const [row] =
      await client`select outcome from private.leave_as_contact_in_tx(${tokenHash})`;
    const leave = LEAVES.find((one) => one === row?.outcome);
    return leave === undefined ? malformed() : { ok: true, value: leave };
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: describeWriteFailure(error),
      },
    };
  }
}

function parseContact(row: unknown) {
  if (!isRecord(row)) return undefined;
  const id = idOf(row.id, parseContactId),
    participantId = idOf(row.participant_id, parseParticipantId),
    createdAt = timestamp(row.created_at),
    hardExpiresAt = timestamp(row.hard_expires_at),
    pinnedThreadRootId =
      row.pinned_thread_root_id === null
        ? null
        : idOf(row.pinned_thread_root_id, parseMessageId);
  const conversationId =
      row.conversation_id === null
        ? null
        : idOf(row.conversation_id, parseConversationId),
    scopes = scopesOf(row.scopes);
  if (
    !id ||
    !participantId ||
    conversationId === undefined ||
    pinnedThreadRootId === undefined ||
    hardExpiresAt === undefined ||
    !createdAt ||
    !scopes ||
    !isStatus(row.status) ||
    !isVerification(row.domain_status) ||
    !isHistory(row.history_mode) ||
    typeof row.handle !== "string" ||
    typeof row.display_name !== "string" ||
    (row.domain !== null && typeof row.domain !== "string")
  )
    return undefined;
  return {
    id,
    participantId,
    conversationId,
    scopes,
    createdAt,
    status: row.status,
    historyMode: row.history_mode,
    pinnedThreadRootId,
    hardExpiresAt,
    domain: row.domain,
    domainStatus: row.domain_status,
    handle: row.handle,
    displayName: row.display_name,
  };
}
function parseManagedContact(row: unknown) {
  const contact = parseContact(row);
  if (
    !contact ||
    !isRecord(row) ||
    typeof row.can_replace_credential !== "boolean"
  )
    return undefined;
  const leftAt = timestamp(row.left_at);
  if (leftAt === undefined) return undefined;
  return {
    ...contact,
    canReplaceCredential: row.can_replace_credential,
    leftAt,
  };
}
const contactColumns = sql`ct.id,ct.participant_id,ct.conversation_id,to_json(ct.scopes) as scopes,
 ct.created_at,ct.status,ct.domain,ct.domain_status,ct.hard_expires_at,p.handle,p.display_name,
 private.contact_history_mode(ct.workspace_id,ct.id) as history_mode,
 coalesce(cm.pinned_thread_root_id,inv.pinned_thread_root_id) as pinned_thread_root_id`;
const contactJoins = sql`join public.participants p on p.workspace_id=ct.workspace_id and p.id=ct.participant_id
 left join public.conversation_members cm on cm.workspace_id=ct.workspace_id and cm.conversation_id=ct.conversation_id and cm.participant_id=ct.participant_id
 left join public.invitations inv on inv.workspace_id=ct.workspace_id and inv.id=ct.invitation_id`;
const managedContacts = sql`select ${contactColumns},
 private.can_replace_contact_credential(ct.workspace_id,ct.id) as can_replace_credential,
 case when ct.revoked_by_participant_id=ct.participant_id then ct.revoked_at end as left_at
 from public.contacts ct ${contactJoins}
 where private.current_principal_kind()='human' and (private.is_workspace_admin() or private.can_manage_channel(ct.workspace_id,ct.conversation_id))
`;
export async function getContactByIdInTx(tx: RlsTx, id: ContactId) {
  const [row] = await tx.execute(sql`${managedContacts} and ct.id=${id}::uuid`);
  const contact = parseManagedContact(row);
  return contact ? ({ ok: true, value: contact } as const) : malformed();
}
export async function listContactsInTx(tx: RlsTx) {
  const rows = await tx.execute(
    sql`${managedContacts} order by ct.created_at desc,ct.id`,
  );
  const contacts = [];
  for (const row of rows) {
    const contact = parseManagedContact(row);
    if (!contact) return malformed();
    contacts.push(contact);
  }
  return { ok: true, value: contacts } as const;
}
export async function getContactSelfInTx(tx: RlsTx) {
  const [row] =
    await tx.execute(sql`select ${contactColumns},ct.domain_challenge,
 private.current_credential_expires_at() as expires_at from public.contacts ct
 ${contactJoins}
 where ct.id=private.current_contact_id() and private.current_principal_kind()='external-contact'`);
  if (row === undefined)
    return { ok: false, error: failure("forbidden") } as const;
  const contact = parseContact(row);
  if (
    !contact ||
    !isRecord(row) ||
    (row.domain_challenge !== null && typeof row.domain_challenge !== "string")
  )
    return malformed();
  const credentialExpiresAt = timestamp(row.expires_at);
  if (credentialExpiresAt === undefined) return malformed();
  const [hook] = await tx.execute(
    sql`select * from private.get_contact_webhook_in_tx()`,
  );
  let webhook = null;
  if (hook !== undefined) {
    if (
      !isRecord(hook) ||
      typeof hook.destination_host !== "string" ||
      hook.payload_mode !== "pointer" ||
      hook.status !== "active"
    )
      return malformed();
    const connectionId = idOf(hook.connection_id, parseConnectionId);
    if (!connectionId) return malformed();
    webhook = {
      connectionId,
      destinationHost: hook.destination_host,
      payloadMode: hook.payload_mode,
      status: hook.status,
    } as const;
  }
  return {
    ok: true,
    value: {
      ...contact,
      domainChallenge: row.domain_challenge,
      credentialExpiresAt,
      webhook,
    },
  } as const;
}

export function approveContactInTx(tx: RlsTx, id: ContactId) {
  return command(
    tx,
    sql`select * from private.approve_contact_in_tx(${id}::uuid)`,
    "approved",
  );
}
export function blockContactInTx(
  tx: RlsTx,
  id: ContactId,
  reason: string | null,
) {
  return command(
    tx,
    sql`select * from private.block_contact_in_tx(${id}::uuid,${reason})`,
    "blocked",
  );
}
export function unblockContactInTx(tx: RlsTx, id: ContactId) {
  return command(
    tx,
    sql`select * from private.unblock_contact_in_tx(${id}::uuid)`,
    "unblocked",
  );
}
export function revokeContactInTx(
  tx: RlsTx,
  id: ContactId,
  reason: string | null,
) {
  return command(
    tx,
    sql`select * from private.revoke_contact_in_tx(${id}::uuid,${reason})`,
    "revoked",
  );
}
export async function rotateContactCredentialInTx(
  tx: RlsTx,
  id: ContactId,
  tokenHash: string,
  tokenHint: string,
) {
  const result = outcome(
    (
      await tx.execute(
        sql`select * from private.rotate_contact_credential_in_tx(${id}::uuid,${tokenHash},${tokenHint})`,
      )
    )[0],
    "rotated",
  );
  if (!result.ok)
    return result.error.reason === "forbidden"
      ? ({
          ok: false,
          error: { _tag: "Forbidden", reason: GUEST_TOKEN_REFUSAL },
        } as const)
      : result;
  const credentialExpiresAt = timestamp(result.value.row.credential_expires_at);
  return credentialExpiresAt === undefined
    ? malformed()
    : ({ ok: true, value: { credentialExpiresAt } } as const);
}
export async function beginDomainVerificationInTx(
  tx: RlsTx,
  id: ContactId,
  now: Date,
) {
  const result = outcome(
    (
      await tx.execute(
        sql`select * from private.begin_domain_verification_in_tx(${id}::uuid,${now.toISOString()}::timestamptz)`,
      )
    )[0],
    "started",
  );
  if (!result.ok) return result;
  const { domain, challenge, epoch, attempt } = result.value.row;
  if (
    typeof domain !== "string" ||
    typeof challenge !== "string" ||
    typeof epoch !== "number" ||
    typeof attempt !== "number" ||
    !Number.isSafeInteger(epoch) ||
    !Number.isSafeInteger(attempt)
  )
    return malformed();
  return { ok: true, value: { domain, challenge, epoch, attempt } } as const;
}
export async function completeDomainVerificationInTx(
  tx: RlsTx,
  id: ContactId,
  epoch: number,
  attempt: number,
  result: "matched" | "mismatch",
  now: Date,
) {
  const response = outcome(
    (
      await tx.execute(
        sql`select * from private.complete_domain_verification_in_tx(${id}::uuid,${epoch},${attempt},${result},${now.toISOString()}::timestamptz)`,
      )
    )[0],
    "applied",
  );
  if (!response.ok) return response;
  const status = response.value.row.domain_status;
  if (status !== "verified" && status !== "failed") return malformed();
  return { ok: true, value: { domainStatus: status } } as const;
}
export function setContactDomainInTx(
  tx: RlsTx,
  domain: string | null,
  challenge: string | null,
) {
  return command(
    tx,
    sql`select * from private.set_contact_domain_in_tx(${domain},${challenge})`,
    "updated",
    "unchanged",
  );
}
export interface SetContactWebhookRecord {
  readonly connectionId: ConnectionId;
  readonly destinationUrl: string;
  readonly destinationHost: string;
  readonly secretId: ConnectionSecretId;
  readonly keyId: string;
  readonly iv: Uint8Array;
  readonly ciphertext: Uint8Array;
  readonly authTag: Uint8Array;
}
export function setContactWebhookInTx(
  tx: RlsTx,
  input: SetContactWebhookRecord,
) {
  return command(
    tx,
    sql`select * from private.set_contact_webhook_in_tx(${input.connectionId}::uuid,${input.destinationUrl},${input.destinationHost},${input.secretId}::uuid,${input.keyId},${Buffer.from(input.iv)},${Buffer.from(input.ciphertext)},${Buffer.from(input.authTag)})`,
    "created",
  );
}
export function deleteContactWebhookInTx(tx: RlsTx) {
  return command(
    tx,
    sql`select * from private.delete_contact_webhook_in_tx()`,
    "revoked",
    "none",
  );
}
function count(raw: unknown): raw is number {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0;
}
export async function getConnectLimitsInTx(tx: RlsTx) {
  const result = outcome(
    (
      await tx.execute(
        sql`select * from private.get_workspace_connect_limits_in_tx()`,
      )
    )[0],
    "ok",
  );
  if (!result.ok) return result;
  const r = result.value.row;
  if (
    !count(r.max_contacts) ||
    !count(r.max_pending_invitations) ||
    !count(r.ceiling_contacts) ||
    !count(r.ceiling_pending_invitations) ||
    !count(r.contacts) ||
    !count(r.pending_invitations)
  )
    return malformed();
  return {
    ok: true,
    value: {
      maxContacts: r.max_contacts,
      maxPendingInvitations: r.max_pending_invitations,
      ceilingContacts: r.ceiling_contacts,
      ceilingPendingInvitations: r.ceiling_pending_invitations,
      contacts: r.contacts,
      pendingInvitations: r.pending_invitations,
    },
  } as const;
}
export async function setConnectLimitsInTx(
  tx: RlsTx,
  maxContacts: number | null,
  maxPendingInvitations: number | null,
) {
  const result = await command(
    tx,
    sql`select * from private.set_workspace_connect_limits_in_tx(${maxContacts},${maxPendingInvitations})`,
    "updated",
  );
  if (!result.ok) return result;
  return getConnectLimitsInTx(tx);
}
export { revokeAgentParticipantInTx } from "./participants";
