import type { DbFailure } from "./billing";
import {
  authenticateStreamTicket,
  parseApprovalId,
  parseArtefactId,
  parseConnectionId,
  parseContactId,
  parseConversationId,
  parseCredentialId,
  parseHandoffId,
  parseKnowledgeRequestId,
  parseMemoryId,
  parseMessageId,
  parseParticipantId,
  parseRequestId,
  parseWorkspaceId,
  type ApprovalId,
  type ArtefactId,
  type AuthFailure,
  type ConnectionId,
  type ContactId,
  type ConversationId,
  type CredentialId,
  type CredentialLookupStore,
  type HandoffId,
  type KnowledgeRequestId,
  type MemoryId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
  type RequestId,
  type Result,
  type StreamPrincipal,
  type WorkspaceId,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  parseUuidArray,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export const REALTIME_CHANNEL = "nech_realtime";
export const MAX_REALTIME_NOTIFICATION_BYTES = 300;
const MAX_BIGINT_SEQUENCE = 9_223_372_036_854_775_807n;
const POSITIVE_SEQUENCE_PATTERN = /^[1-9][0-9]{0,18}$/;

export type RealtimeNotification =
  | {
      readonly t: "message.created";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly m: MessageId;
      readonly r?: MessageId;
      readonly s: string;
    }
  | {
      readonly t: "message.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly m: MessageId;
      readonly r?: MessageId;
      readonly s?: string;
    }
  | {
      readonly t: "message.deleted";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly m: MessageId;
      readonly r?: MessageId;
      readonly s?: string;
    }
  | {
      readonly t: "membership.changed";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly p: ParticipantId;
    }
  | {
      readonly t: "read_cursor.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly p: ParticipantId;
    }
  | {
      readonly t: "conversation.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
    }
  | {
      readonly t: "channel.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
    }
  | {
      readonly t: "approval.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly v: ApprovalId;
    }
  | {
      readonly t: "policy.updated";
      readonly w: WorkspaceId;
      readonly s: "w";
    }
  | {
      readonly t: "policy.updated";
      readonly w: WorkspaceId;
      readonly s: "c";
      readonly c: ConversationId;
    }
  | {
      readonly t: "policy.updated";
      readonly w: WorkspaceId;
      readonly s: "r";
      readonly c: ConversationId;
      readonly q: RequestId;
    }
  | {
      readonly t: "policy.updated";
      readonly w: WorkspaceId;
      readonly s: "p";
      readonly p: ParticipantId;
    }
  | {
      readonly t: "request.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly q: RequestId;
    }
  | {
      readonly t: "artefact.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly a: ArtefactId;
      readonly p?: ParticipantId;
    }
  | {
      readonly t: "handoff.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly h: HandoffId;
      readonly p?: ParticipantId;
    }
  | {
      readonly t: "knowledge_request.updated";
      readonly w: WorkspaceId;
      readonly c: ConversationId;
      readonly k: KnowledgeRequestId;
    }
  | {
      readonly t: "memory.updated";
      readonly w: WorkspaceId;
      readonly m: MemoryId;
      readonly s: "p";
      readonly p: ParticipantId;
    }
  | {
      readonly t: "memory.updated";
      readonly w: WorkspaceId;
      readonly m: MemoryId;
      readonly s: "c";
      readonly c: ConversationId;
    }
  | {
      readonly t: "memory.updated";
      readonly w: WorkspaceId;
      readonly m: MemoryId;
      readonly s: "w";
    }
  | {
      readonly t: "auth.participant" | "pending_message.updated";
      readonly w: WorkspaceId;
      readonly p: ParticipantId;
    }
  | {
      readonly t: "auth.connection";
      readonly w: WorkspaceId;
      readonly p: ParticipantId;
      readonly k: ConnectionId;
    }
  | {
      readonly t: "auth.contact";
      readonly w: WorkspaceId;
      readonly p: ParticipantId;
      readonly k: ContactId;
    }
  | {
      readonly t: "auth.credential";
      readonly w: WorkspaceId;
      readonly p: ParticipantId;
      readonly k: CredentialId;
    }
  | { readonly t: "revoke_all" };

export interface IssueStreamTicketInput {
  readonly tokenHash: string;
  readonly conversationId: ConversationId | null;
  readonly streamExpiresAt: Date | null;
  readonly includeOversight?: boolean | undefined;
}

export interface IssuedStreamTicket {
  readonly expiresAt: Date;
  readonly streamExpiresAt: Date;
  readonly includeOversight: boolean;
}

export type RealtimeTicketFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "Unauthenticated"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | StorageFailure;

export interface RealtimeObjectIds {
  readonly messageIds: readonly MessageId[];
  readonly approvalIds: readonly string[];
  readonly requestIds: readonly RequestId[];
  readonly artefactIds: readonly ArtefactId[];
  readonly handoffIds: readonly HandoffId[];
  readonly knowledgeRequestIds: readonly KnowledgeRequestId[];
}
export const EMPTY_REALTIME_OBJECT_IDS: RealtimeObjectIds = {
  messageIds: [],
  approvalIds: [],
  requestIds: [],
  artefactIds: [],
  handoffIds: [],
  knowledgeRequestIds: [],
};

export interface VerifyRealtimeAccessOptions {
  readonly groupPrefix?: string;
  readonly listGroupMemberships?: true;
  readonly includeOversight?: boolean | undefined;
}

export interface VerifiedRealtimeAccess {
  readonly visible: RealtimeObjectIds;
  readonly active: boolean;
  readonly allowed: ReadonlySet<ConversationId>;
  readonly oversightAllowed?: ReadonlySet<ConversationId> | undefined;
  readonly credentialExpiresAt: Date | null;
  readonly canReadApprovals: boolean;
  readonly canReadRequests: boolean;
  readonly canReadArtefacts: boolean;
  readonly canReadHandoffs: boolean;
  readonly canReadKnowledge: boolean;
  readonly canReadMemory: boolean;
}

export interface RealtimeListenerConfig {
  readonly connectionString: string;
  readonly onNotification: (rawPayload: string) => void;
  readonly onListen?: (info: { readonly reconnect: boolean }) => void;
  readonly onClose?: () => void;
}

export interface RealtimeListenerHandle {
  close(): Promise<void>;
}

export interface RealtimeDirectUrlInput {
  readonly directUrl?: string | undefined;
  readonly pooledUrl?: string | undefined;
  readonly nodeEnv?: string | undefined;
}

function hasOnlyKeys(
  record: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>,
): boolean {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function readStringField(
  record: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function isValidPositiveSequence(raw: string): boolean {
  if (!POSITIVE_SEQUENCE_PATTERN.test(raw)) return false;
  return BigInt(raw) <= MAX_BIGINT_SEQUENCE;
}

export function parseRealtimeNotification(
  raw: string,
): Result<RealtimeNotification, string> {
  if (Buffer.byteLength(raw, "utf8") > MAX_REALTIME_NOTIFICATION_BYTES) {
    return { ok: false, error: "realtime notification exceeds 300 octets" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "realtime notification is not valid JSON" };
  }
  if (!isRecord(parsed)) {
    return { ok: false, error: "realtime notification must be a JSON object" };
  }
  const kind = readStringField(parsed, "t");
  if (kind === undefined) {
    return { ok: false, error: "realtime notification missing event type" };
  }

  switch (kind) {
    case "revoke_all": {
      if (!hasOnlyKeys(parsed, new Set(["t"]))) {
        return { ok: false, error: "unexpected fields on revoke_all event" };
      }
      return { ok: true, value: { t: "revoke_all" } };
    }
    case "message.created": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "c", "m", "r", "s"]))) {
        return {
          ok: false,
          error: "unexpected fields on message.created event",
        };
      }
      const w = readStringField(parsed, "w");
      const c = readStringField(parsed, "c");
      const m = readStringField(parsed, "m");
      const s = readStringField(parsed, "s");
      if (
        w === undefined ||
        c === undefined ||
        m === undefined ||
        s === undefined ||
        !isValidPositiveSequence(s)
      ) {
        return { ok: false, error: "invalid fields on message.created event" };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedC = parseConversationId(c);
      const parsedM = parseMessageId(m);
      if (!parsedW.ok || !parsedC.ok || !parsedM.ok) {
        return { ok: false, error: "invalid UUIDs on message.created event" };
      }
      let parsedRoot: MessageId | undefined;
      if (parsed.r !== undefined) {
        const r = readStringField(parsed, "r");
        if (r === undefined) {
          return { ok: false, error: "invalid root id on message.created" };
        }
        const checkedRoot = parseMessageId(r);
        if (!checkedRoot.ok) {
          return { ok: false, error: "invalid root UUID on message.created" };
        }
        parsedRoot = checkedRoot.value;
      }
      return {
        ok: true,
        value: {
          t: "message.created",
          w: parsedW.value,
          c: parsedC.value,
          m: parsedM.value,
          ...(parsedRoot !== undefined ? { r: parsedRoot } : {}),
          s,
        },
      };
    }
    case "message.updated":
    case "message.deleted": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "c", "m", "r", "s"]))) {
        return { ok: false, error: `unexpected fields on ${kind} event` };
      }
      const w = readStringField(parsed, "w");
      const c = readStringField(parsed, "c");
      const m = readStringField(parsed, "m");
      if (w === undefined || c === undefined || m === undefined) {
        return { ok: false, error: `invalid fields on ${kind} event` };
      }
      const s = readStringField(parsed, "s");
      if (
        parsed.s !== undefined &&
        (s === undefined || !isValidPositiveSequence(s))
      ) {
        return { ok: false, error: `invalid sequence on ${kind} event` };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedC = parseConversationId(c);
      const parsedM = parseMessageId(m);
      if (!parsedW.ok || !parsedC.ok || !parsedM.ok) {
        return { ok: false, error: `invalid UUIDs on ${kind} event` };
      }
      let parsedRoot: MessageId | undefined;
      if (parsed.r !== undefined) {
        const r = readStringField(parsed, "r");
        if (r === undefined) {
          return { ok: false, error: `invalid root id on ${kind}` };
        }
        const checkedRoot = parseMessageId(r);
        if (!checkedRoot.ok) {
          return { ok: false, error: `invalid root UUID on ${kind}` };
        }
        parsedRoot = checkedRoot.value;
      }
      return {
        ok: true,
        value: {
          t: kind,
          w: parsedW.value,
          c: parsedC.value,
          m: parsedM.value,
          ...(parsedRoot !== undefined ? { r: parsedRoot } : {}),
          ...(s !== undefined ? { s } : {}),
        },
      };
    }
    case "membership.changed":
    case "read_cursor.updated": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "c", "p"]))) {
        return { ok: false, error: `unexpected fields on ${kind} event` };
      }
      const w = readStringField(parsed, "w");
      const c = readStringField(parsed, "c");
      const p = readStringField(parsed, "p");
      if (w === undefined || c === undefined || p === undefined) {
        return { ok: false, error: `invalid fields on ${kind} event` };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedC = parseConversationId(c);
      const parsedP = parseParticipantId(p);
      if (!parsedW.ok || !parsedC.ok || !parsedP.ok) {
        return { ok: false, error: `invalid UUIDs on ${kind} event` };
      }
      return {
        ok: true,
        value: {
          t: kind,
          w: parsedW.value,
          c: parsedC.value,
          p: parsedP.value,
        },
      };
    }
    case "conversation.updated":
    case "channel.updated": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "c"]))) {
        return { ok: false, error: `unexpected fields on ${kind} event` };
      }
      const w = readStringField(parsed, "w");
      const c = readStringField(parsed, "c");
      if (w === undefined || c === undefined) {
        return { ok: false, error: `invalid fields on ${kind} event` };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedC = parseConversationId(c);
      if (!parsedW.ok || !parsedC.ok) {
        return { ok: false, error: `invalid UUIDs on ${kind} event` };
      }
      return {
        ok: true,
        value: {
          t: kind,
          w: parsedW.value,
          c: parsedC.value,
        },
      };
    }
    case "approval.updated": {
      const w = parseWorkspaceId(readStringField(parsed, "w") ?? "");
      const c = parseConversationId(readStringField(parsed, "c") ?? "");
      const v = parseApprovalId(readStringField(parsed, "v") ?? "");
      if (w.ok && c.ok && v.ok && Object.keys(parsed).length === 4) {
        return {
          ok: true,
          value: { t: kind, w: w.value, c: c.value, v: v.value },
        };
      }
      return { ok: false, error: "invalid fields on approval.updated event" };
    }
    case "policy.updated": {
      const w = parseWorkspaceId(readStringField(parsed, "w") ?? "");
      if (w.ok === false) return w;
      const s = parsed.s;
      const fields = Object.keys(parsed).length;
      if (s === "w" && fields === 3) {
        return { ok: true, value: { t: kind, w: w.value, s } };
      }
      if (s === "p" && fields === 4) {
        const p = parseParticipantId(readStringField(parsed, "p") ?? "");
        if (p.ok)
          return { ok: true, value: { t: kind, w: w.value, s, p: p.value } };
      }
      if (s === "c" || s === "r") {
        const c = parseConversationId(readStringField(parsed, "c") ?? "");
        if (c.ok === false) return c;
        if (s === "c" && fields === 4) {
          return { ok: true, value: { t: kind, w: w.value, s, c: c.value } };
        }
        if (s === "r" && fields === 5) {
          const q = parseRequestId(readStringField(parsed, "q") ?? "");
          if (q.ok)
            return {
              ok: true,
              value: { t: kind, w: w.value, s, c: c.value, q: q.value },
            };
        }
      }
      return { ok: false, error: "invalid fields on policy.updated event" };
    }
    case "request.updated": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "c", "q"]))) {
        return {
          ok: false,
          error: "unexpected fields on request.updated event",
        };
      }
      const w = readStringField(parsed, "w");
      const c = readStringField(parsed, "c");
      const q = readStringField(parsed, "q");
      if (w === undefined || c === undefined || q === undefined) {
        return { ok: false, error: "invalid fields on request.updated event" };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedC = parseConversationId(c);
      const parsedQ = parseRequestId(q);
      if (!parsedW.ok || !parsedC.ok || !parsedQ.ok) {
        return { ok: false, error: "invalid UUIDs on request.updated event" };
      }
      return {
        ok: true,
        value: {
          t: "request.updated",
          w: parsedW.value,
          c: parsedC.value,
          q: parsedQ.value,
        },
      };
    }
    case "artefact.updated": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "c", "a", "p"]))) {
        return {
          ok: false,
          error: "unexpected fields on artefact.updated event",
        };
      }
      const w = readStringField(parsed, "w");
      const c = readStringField(parsed, "c");
      const a = readStringField(parsed, "a");
      if (w === undefined || c === undefined || a === undefined) {
        return {
          ok: false,
          error: "invalid fields on artefact.updated event",
        };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedC = parseConversationId(c);
      const parsedA = parseArtefactId(a);
      if (!parsedW.ok || !parsedC.ok || !parsedA.ok) {
        return { ok: false, error: "invalid UUIDs on artefact.updated event" };
      }
      let parsedP: ParticipantId | undefined;
      if (parsed.p !== undefined) {
        const p = readStringField(parsed, "p");
        if (p === undefined) {
          return {
            ok: false,
            error: "invalid participant id on artefact.updated event",
          };
        }
        const checkedP = parseParticipantId(p);
        if (!checkedP.ok) {
          return {
            ok: false,
            error: "invalid participant UUID on artefact.updated event",
          };
        }
        parsedP = checkedP.value;
      }
      return {
        ok: true,
        value: {
          t: "artefact.updated",
          w: parsedW.value,
          c: parsedC.value,
          a: parsedA.value,
          ...(parsedP !== undefined ? { p: parsedP } : {}),
        },
      };
    }
    case "handoff.updated": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "c", "h", "p"]))) {
        return {
          ok: false,
          error: "unexpected fields on handoff.updated event",
        };
      }
      const w = readStringField(parsed, "w");
      const c = readStringField(parsed, "c");
      const h = readStringField(parsed, "h");
      if (w === undefined || c === undefined || h === undefined) {
        return { ok: false, error: "invalid fields on handoff.updated event" };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedC = parseConversationId(c);
      const parsedH = parseHandoffId(h);
      if (!parsedW.ok || !parsedC.ok || !parsedH.ok) {
        return { ok: false, error: "invalid UUIDs on handoff.updated event" };
      }
      let parsedP: ParticipantId | undefined;
      if (parsed.p !== undefined) {
        const p = readStringField(parsed, "p");
        if (p === undefined) {
          return {
            ok: false,
            error: "invalid participant id on handoff.updated event",
          };
        }
        const checkedP = parseParticipantId(p);
        if (!checkedP.ok) {
          return {
            ok: false,
            error: "invalid participant UUID on handoff.updated event",
          };
        }
        parsedP = checkedP.value;
      }
      return {
        ok: true,
        value: {
          t: "handoff.updated",
          w: parsedW.value,
          c: parsedC.value,
          h: parsedH.value,
          ...(parsedP !== undefined ? { p: parsedP } : {}),
        },
      };
    }
    case "knowledge_request.updated": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "c", "k"]))) {
        return {
          ok: false,
          error: "unexpected fields on knowledge_request.updated event",
        };
      }
      const w = readStringField(parsed, "w");
      const c = readStringField(parsed, "c");
      const k = readStringField(parsed, "k");
      if (w === undefined || c === undefined || k === undefined) {
        return {
          ok: false,
          error: "invalid fields on knowledge_request.updated event",
        };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedC = parseConversationId(c);
      const parsedK = parseKnowledgeRequestId(k);
      if (!parsedW.ok || !parsedC.ok || !parsedK.ok) {
        return {
          ok: false,
          error: "invalid UUIDs on knowledge_request.updated event",
        };
      }
      return {
        ok: true,
        value: {
          t: "knowledge_request.updated",
          w: parsedW.value,
          c: parsedC.value,
          k: parsedK.value,
        },
      };
    }
    case "memory.updated": {
      const w = readStringField(parsed, "w");
      const m = readStringField(parsed, "m");
      const s = readStringField(parsed, "s");
      if (w === undefined || m === undefined || s === undefined) {
        return { ok: false, error: "invalid fields on memory.updated event" };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedM = parseMemoryId(m);
      if (!parsedW.ok || !parsedM.ok) {
        return { ok: false, error: "invalid UUIDs on memory.updated event" };
      }
      if (s === "p") {
        if (
          Object.keys(parsed).length !== 5 ||
          !hasOnlyKeys(parsed, new Set(["t", "w", "m", "s", "p"]))
        ) {
          return {
            ok: false,
            error: "unexpected fields on personal memory.updated event",
          };
        }
        const p = readStringField(parsed, "p");
        if (p === undefined) {
          return {
            ok: false,
            error: "missing owner on personal memory.updated event",
          };
        }
        const parsedP = parseParticipantId(p);
        if (!parsedP.ok) {
          return {
            ok: false,
            error: "invalid owner UUID on personal memory.updated event",
          };
        }
        return {
          ok: true,
          value: {
            t: "memory.updated",
            w: parsedW.value,
            m: parsedM.value,
            s: "p",
            p: parsedP.value,
          },
        };
      }
      if (s === "c") {
        if (
          Object.keys(parsed).length !== 5 ||
          !hasOnlyKeys(parsed, new Set(["t", "w", "m", "s", "c"]))
        ) {
          return {
            ok: false,
            error: "unexpected fields on conversation memory.updated event",
          };
        }
        const c = readStringField(parsed, "c");
        if (c === undefined) {
          return {
            ok: false,
            error: "missing conversation on conversation memory.updated event",
          };
        }
        const parsedC = parseConversationId(c);
        if (!parsedC.ok) {
          return {
            ok: false,
            error:
              "invalid conversation UUID on conversation memory.updated event",
          };
        }
        return {
          ok: true,
          value: {
            t: "memory.updated",
            w: parsedW.value,
            m: parsedM.value,
            s: "c",
            c: parsedC.value,
          },
        };
      }
      if (s === "w") {
        if (
          Object.keys(parsed).length !== 4 ||
          !hasOnlyKeys(parsed, new Set(["t", "w", "m", "s"]))
        ) {
          return {
            ok: false,
            error: "unexpected fields on workspace memory.updated event",
          };
        }
        return {
          ok: true,
          value: {
            t: "memory.updated",
            w: parsedW.value,
            m: parsedM.value,
            s: "w",
          },
        };
      }
      return { ok: false, error: "invalid scope on memory.updated event" };
    }
    case "auth.participant":
    case "pending_message.updated": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "p"]))) {
        return {
          ok: false,
          error: `unexpected fields on ${kind} event`,
        };
      }
      const w = readStringField(parsed, "w");
      const p = readStringField(parsed, "p");
      if (w === undefined || p === undefined) {
        return { ok: false, error: `invalid fields on ${kind} event` };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedP = parseParticipantId(p);
      if (!parsedW.ok || !parsedP.ok) {
        return { ok: false, error: `invalid UUIDs on ${kind} event` };
      }
      return {
        ok: true,
        value: {
          t: kind,
          w: parsedW.value,
          p: parsedP.value,
        },
      };
    }
    case "auth.connection": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "p", "k"]))) {
        return {
          ok: false,
          error: "unexpected fields on auth.connection event",
        };
      }
      const w = readStringField(parsed, "w");
      const p = readStringField(parsed, "p");
      const k = readStringField(parsed, "k");
      if (w === undefined || p === undefined || k === undefined) {
        return { ok: false, error: "invalid fields on auth.connection event" };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedP = parseParticipantId(p);
      const parsedK = parseConnectionId(k);
      if (!parsedW.ok || !parsedP.ok || !parsedK.ok) {
        return { ok: false, error: "invalid UUIDs on auth.connection event" };
      }
      return {
        ok: true,
        value: {
          t: "auth.connection",
          w: parsedW.value,
          p: parsedP.value,
          k: parsedK.value,
        },
      };
    }
    case "auth.contact": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "p", "k"]))) {
        return { ok: false, error: "unexpected fields on auth.contact event" };
      }
      const w = readStringField(parsed, "w");
      const p = readStringField(parsed, "p");
      const k = readStringField(parsed, "k");
      if (w === undefined || p === undefined || k === undefined) {
        return { ok: false, error: "invalid fields on auth.contact event" };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedP = parseParticipantId(p);
      const parsedK = parseContactId(k);
      if (!parsedW.ok || !parsedP.ok || !parsedK.ok) {
        return { ok: false, error: "invalid UUIDs on auth.contact event" };
      }
      return {
        ok: true,
        value: {
          t: "auth.contact",
          w: parsedW.value,
          p: parsedP.value,
          k: parsedK.value,
        },
      };
    }
    case "auth.credential": {
      if (!hasOnlyKeys(parsed, new Set(["t", "w", "p", "k"]))) {
        return {
          ok: false,
          error: "unexpected fields on auth.credential event",
        };
      }
      const w = readStringField(parsed, "w");
      const p = readStringField(parsed, "p");
      const k = readStringField(parsed, "k");
      if (w === undefined || p === undefined || k === undefined) {
        return { ok: false, error: "invalid fields on auth.credential event" };
      }
      const parsedW = parseWorkspaceId(w);
      const parsedP = parseParticipantId(p);
      const parsedK = parseCredentialId(k);
      if (!parsedW.ok || !parsedP.ok || !parsedK.ok) {
        return { ok: false, error: "invalid UUIDs on auth.credential event" };
      }
      return {
        ok: true,
        value: {
          t: "auth.credential",
          w: parsedW.value,
          p: parsedP.value,
          k: parsedK.value,
        },
      };
    }
    default:
      return {
        ok: false,
        error: `unknown realtime notification event type "${kind}"`,
      };
  }
}

export function validateRealtimeDirectUrl(
  input: RealtimeDirectUrlInput,
): Result<string, string> {
  const isProduction = input.nodeEnv === "production";
  const direct = input.directUrl?.trim() ?? "";
  const pooled = input.pooledUrl?.trim() ?? "";
  const chosen = direct !== "" ? direct : isProduction ? "" : pooled;
  if (chosen === "") {
    return {
      ok: false,
      error: isProduction
        ? "DATABASE_DIRECT_URL is required in production for PostgreSQL LISTEN"
        : "database connection string is required for PostgreSQL LISTEN",
    };
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(chosen);
  } catch {
    return { ok: false, error: "invalid PostgreSQL LISTEN connection URL" };
  }
  if (
    parsedUrl.protocol !== "postgres:" &&
    parsedUrl.protocol !== "postgresql:"
  ) {
    return {
      ok: false,
      error: "PostgreSQL LISTEN connection URL must use postgres protocol",
    };
  }
  if (parsedUrl.port === "6543") {
    return {
      ok: false,
      error:
        "PostgreSQL LISTEN cannot use transaction-pooler port 6543; configure direct port 5432 or 55322",
    };
  }
  return { ok: true, value: chosen };
}

export async function issueStreamTicketInTx(
  tx: RlsTx,
  input: IssueStreamTicketInput,
): Promise<Result<IssuedStreamTicket, RealtimeTicketFailure>> {
  const includeOversight = input.includeOversight ?? false;
  const rows = await tx.execute(
    sql`select outcome, expires_at, stream_expires_at, include_oversight
      from private.issue_stream_ticket(
        ${input.tokenHash},
        ${input.conversationId}::uuid,
        ${input.streamExpiresAt ? input.streamExpiresAt.toISOString() : null}::timestamptz,
        ${includeOversight}::boolean
      )`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "issue_stream_ticket returned no outcome",
      },
    };
  }
  switch (first.outcome) {
    case "ok": {
      const expiresAt = parseOptionalDate(first.expires_at);
      const streamExpiresAt = parseOptionalDate(first.stream_expires_at);
      if (
        !expiresAt.ok ||
        expiresAt.value === null ||
        !streamExpiresAt.ok ||
        streamExpiresAt.value === null ||
        typeof first.include_oversight !== "boolean"
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt stream ticket timestamps",
          },
        };
      }
      return {
        ok: true,
        value: {
          expiresAt: expiresAt.value,
          streamExpiresAt: streamExpiresAt.value,
          includeOversight: first.include_oversight,
        },
      };
    }
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid stream ticket input" },
      };
    case "expired":
      return {
        ok: false,
        error: {
          _tag: "Unauthenticated",
          reason: "caller credential has expired",
        },
      };
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "human participant with messages:read is required",
        },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is not accessible to this participant",
        },
      };
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected issue_stream_ticket outcome "${first.outcome}"`,
        },
      };
  }
}

export async function consumeStreamTicket(
  store: CredentialLookupStore,
  rawToken: string,
  workspaceId: WorkspaceId,
  now: () => Date = () => new Date(),
): Promise<Result<StreamPrincipal, AuthFailure>> {
  return authenticateStreamTicket(store, rawToken, workspaceId, now);
}

async function filterVisibleIdsInTx(
  tx: RlsTx,
  ids: RealtimeObjectIds,
): Promise<RealtimeObjectIds> {
  if (Object.values(ids).every((list: readonly string[]) => list.length === 0))
    return EMPTY_REALTIME_OBJECT_IDS;
  const rows = await tx.execute(sql`
    select 'message' as kind,id from public.messages where id=any(${"{" + ids.messageIds.join(",") + "}"}::uuid[])
    union all select 'approval',id from public.approvals where id=any(${"{" + ids.approvalIds.join(",") + "}"}::uuid[])
    union all select 'request',id from public.requests where id=any(${"{" + ids.requestIds.join(",") + "}"}::uuid[])
    union all select 'artefact',a.id from public.artefacts a where a.id=any(${"{" + ids.artefactIds.join(",") + "}"}::uuid[])
      and (a.revoked_at is not null or exists (
        select 1 from public.artefact_versions v
         where v.artefact_id=a.id and (v.version_number=a.latest_version_number or v.updated_at>a.updated_at)))
    union all select 'handoff',id from public.handoffs where id=any(${"{" + ids.handoffIds.join(",") + "}"}::uuid[])
    union all select 'knowledge',id from public.knowledge_requests where id=any(${"{" + ids.knowledgeRequestIds.join(",") + "}"}::uuid[])
  `);
  const visible = new Set<string>();
  for (const row of rows) {
    if (
      isRecord(row) &&
      typeof row.kind === "string" &&
      typeof row.id === "string"
    )
      visible.add(row.kind + ":" + row.id);
  }
  return {
    messageIds: ids.messageIds.filter((id) => visible.has("message:" + id)),
    approvalIds: ids.approvalIds.filter((id) => visible.has("approval:" + id)),
    requestIds: ids.requestIds.filter((id) => visible.has("request:" + id)),
    artefactIds: ids.artefactIds.filter((id) => visible.has("artefact:" + id)),
    handoffIds: ids.handoffIds.filter((id) => visible.has("handoff:" + id)),
    knowledgeRequestIds: ids.knowledgeRequestIds.filter((id) =>
      visible.has("knowledge:" + id),
    ),
  };
}

export async function verifyRealtimeAccess(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  conversationIds: readonly ConversationId[],
  objectIds: RealtimeObjectIds = EMPTY_REALTIME_OBJECT_IDS,
  options?: VerifyRealtimeAccessOptions,
): Promise<Result<VerifiedRealtimeAccess, DbFailure>> {
  const uniqueIds = [...new Set(conversationIds)];
  const includeOversight = options?.includeOversight === true;
  return withRlsTransaction<VerifiedRealtimeAccess, StorageFailure>(
    rlsDb,
    principal,
    async (tx) => {
      const statusRows = await tx.execute(
        sql`select
        private.is_active_principal() as active,
        private.has_scope('messages:read') as can_read,
        private.has_scope('approvals:read') as can_read_approvals,
        private.has_scope('requests:read') as can_read_requests,
        private.has_scope('artefacts:read') as can_read_artefacts,
        private.has_scope('handoffs:read') as can_read_handoffs,
        private.has_scope('knowledge:read') as can_read_knowledge,
        (private.current_principal_kind() is distinct from 'external-contact' and private.has_scope('memory:read')) as can_read_memory,
        private.current_credential_expires_at() as credential_expires_at`,
      );
      const status = statusRows[0];
      if (
        !isRecord(status) ||
        status.active !== true ||
        status.can_read !== true
      ) {
        return {
          ok: true,
          value: {
            active: false,
            visible: EMPTY_REALTIME_OBJECT_IDS,
            allowed: new Set<ConversationId>(),
            ...(includeOversight
              ? { oversightAllowed: new Set<ConversationId>() }
              : {}),
            credentialExpiresAt: null,
            canReadApprovals: false,
            canReadRequests: false,
            canReadArtefacts: false,
            canReadHandoffs: false,
            canReadKnowledge: false,
            canReadMemory: false,
          },
        };
      }
      const canReadApprovals = status.can_read_approvals === true;
      const canReadRequests = status.can_read_requests === true;
      const canReadArtefacts = status.can_read_artefacts === true;
      const canReadHandoffs = status.can_read_handoffs === true;
      const canReadKnowledge = status.can_read_knowledge === true;
      const canReadMemory =
        principal.kind !== "external-contact" &&
        status.can_read_memory === true;
      const parsedExpiry = parseOptionalDate(status.credential_expires_at);
      if (!parsedExpiry.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt credential expiry timestamp",
          },
        };
      }
      let visible =
        principal.kind === "external-contact" ||
        objectIds.approvalIds.length > 0
          ? await filterVisibleIdsInTx(tx, objectIds)
          : objectIds;

      let oversightAllowed: Set<ConversationId> | undefined;
      if (includeOversight) {
        const idArrayLiteral = `{${uniqueIds.join(",")}}`;
        const approvalArrayLiteral = `{${objectIds.approvalIds.join(",")}}`;
        const oversightRows = await tx.execute(
          sql`select outcome, oversight_conversation_ids, visible_approval_ids
            from private.verify_oversight_realtime_access_in_tx(
              ${idArrayLiteral}::uuid[],
              ${approvalArrayLiteral}::uuid[]
            )`,
        );
        const oversightRow = oversightRows[0];
        if (
          !isRecord(oversightRow) ||
          typeof oversightRow.outcome !== "string"
        ) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason:
                "verify_oversight_realtime_access_in_tx returned empty result",
            },
          };
        }
        if (oversightRow.outcome === "forbidden") {
          return {
            ok: true,
            value: {
              active: false,
              visible: EMPTY_REALTIME_OBJECT_IDS,
              allowed: new Set<ConversationId>(),
              oversightAllowed: new Set<ConversationId>(),
              credentialExpiresAt: null,
              canReadApprovals: false,
              canReadRequests: false,
              canReadArtefacts: false,
              canReadHandoffs: false,
              canReadKnowledge: false,
              canReadMemory: false,
            },
          };
        }
        if (oversightRow.outcome !== "ok") {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: `unexpected verify_oversight_realtime_access_in_tx outcome "${oversightRow.outcome}"`,
            },
          };
        }
        const rawConvs = parseUuidArray(
          oversightRow.oversight_conversation_ids,
        );
        const rawApprovals = parseUuidArray(oversightRow.visible_approval_ids);
        if (rawConvs === undefined || rawApprovals === undefined) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "corrupt oversight realtime access arrays",
            },
          };
        }
        oversightAllowed = new Set<ConversationId>();
        for (const rawConvId of rawConvs) {
          const parsed = parseConversationId(rawConvId);
          if (parsed.ok) oversightAllowed.add(parsed.value);
        }
        if (rawApprovals.length > 0) {
          const mergedApprovals = new Set<string>([
            ...visible.approvalIds,
            ...rawApprovals,
          ]);
          visible = {
            ...visible,
            approvalIds: objectIds.approvalIds.filter((id) =>
              mergedApprovals.has(id),
            ),
          };
        }
      }

      const listGroup =
        options?.listGroupMemberships === true &&
        options.groupPrefix !== undefined &&
        uniqueIds.length === 0;
      if (!listGroup && uniqueIds.length === 0) {
        return {
          ok: true,
          value: {
            active: true,
            visible,
            allowed: new Set<ConversationId>(),
            ...(oversightAllowed !== undefined ? { oversightAllowed } : {}),
            credentialExpiresAt: parsedExpiry.value,
            canReadApprovals,
            canReadRequests,
            canReadArtefacts,
            canReadHandoffs,
            canReadKnowledge,
            canReadMemory,
          },
        };
      }

      const idArrayLiteral = `{${uniqueIds.join(",")}}`;
      const groupFilter =
        options?.groupPrefix === undefined
          ? sql``
          : sql`and exists (
            select 1 from public.channels ch
            join public.conversations c on c.workspace_id = ch.workspace_id and c.id = ch.conversation_id
            where c.archived_at is null
              and ch.workspace_id = cm.workspace_id
              and ch.conversation_id = cm.conversation_id
              and util.channel_group_matches_prefix(ch.group_path, ${options.groupPrefix})
          )`;
      const memberRows = await tx.execute(
        sql`select cm.conversation_id::text as conversation_id
        from public.conversation_members cm
        where cm.workspace_id = ${principal.workspaceId}::uuid
          and cm.participant_id = ${principal.participantId}::uuid
          and cm.revoked_at is null
          ${listGroup ? sql`` : sql`and cm.conversation_id = any(${idArrayLiteral}::uuid[])`}
          ${groupFilter}
          and private.is_conversation_member(${principal.workspaceId}::uuid, cm.conversation_id)`,
      );
      const allowed = new Set<ConversationId>();
      for (const row of memberRows) {
        if (!isRecord(row) || typeof row.conversation_id !== "string") continue;
        const parsed = parseConversationId(row.conversation_id);
        if (parsed.ok) {
          allowed.add(parsed.value);
        }
      }
      return {
        ok: true,
        value: {
          active: true,
          visible,
          allowed,
          ...(oversightAllowed !== undefined ? { oversightAllowed } : {}),
          credentialExpiresAt: parsedExpiry.value,
          canReadApprovals,
          canReadRequests,
          canReadArtefacts,
          canReadHandoffs,
          canReadKnowledge,
          canReadMemory,
        },
      };
    },
  );
}

export async function readNotificationQueueUsage(
  rlsDb: RlsDb,
): Promise<Result<number, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unrecognized database handle",
      },
    };
  }
  try {
    const rows = await client<{ usage: number | string }[]>`
      select pg_catalog.pg_notification_queue_usage()::float8 as usage
    `;
    const first = rows[0];
    const parsed =
      first === undefined
        ? Number.NaN
        : typeof first.usage === "number"
          ? first.usage
          : Number.parseFloat(first.usage);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "invalid pg_notification_queue_usage result",
        },
      };
    }
    return { ok: true, value: parsed };
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export async function createRealtimeListener(
  config: RealtimeListenerConfig,
): Promise<Result<RealtimeListenerHandle, StorageFailure>> {
  let closed = false;
  let starting = true;
  let isConnected = false;
  let listenCount = 0;
  let reconnectAttempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnecting = false;
  let needsReconnect = false;
  let connectionEpoch = 0;

  const scheduleReconnect = (): void => {
    if (closed || starting || reconnecting || reconnectTimer !== null) return;
    const delayMs = Math.min(100 * 2 ** reconnectAttempts, 5000);
    reconnectAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void runReconnect();
    }, delayMs);
  };

  const runReconnect = async (): Promise<void> => {
    if (closed || reconnecting) return;
    reconnecting = true;
    needsReconnect = false;
    let succeeded = false;
    try {
      const roleRows = await client<{ current_user: string }[]>`
        select current_user::text as current_user
      `;
      if (closed) return;
      if (roleRows[0]?.current_user !== "nech_runtime") {
        throw new Error(
          `realtime listener must run as nech_runtime, got "${String(roleRows[0]?.current_user)}"`,
        );
      }
      const epochBeforeListen = connectionEpoch;
      await client.unsafe(`listen "${REALTIME_CHANNEL}"`);
      if (closed) return;
      if (connectionEpoch !== epochBeforeListen) {
        needsReconnect = true;
        return;
      }
      isConnected = true;
      reconnectAttempts = 0;
      listenCount += 1;
      succeeded = true;
      config.onListen?.({ reconnect: listenCount > 1 });
    } catch {
      succeeded = false;
    } finally {
      reconnecting = false;
      if (!closed && (!succeeded || needsReconnect || !isConnected)) {
        needsReconnect = false;
        scheduleReconnect();
      }
    }
  };

  const client = postgres(config.connectionString, {
    max: 1,
    prepare: false,
    idle_timeout: 0,
    max_lifetime: null,
    fetch_types: false,
    onnotice: false,
    onnotify: (channel, payload) => {
      if (!closed && channel === REALTIME_CHANNEL) {
        config.onNotification(payload);
      }
    },
    onclose: () => {
      if (closed) return;
      connectionEpoch += 1;
      if (isConnected) {
        isConnected = false;
        config.onClose?.();
      }
      if (starting) return;
      if (reconnecting) {
        needsReconnect = true;
        return;
      }
      scheduleReconnect();
    },
  });

  try {
    const roleRows = await client<{ current_user: string }[]>`
      select current_user::text as current_user
    `;
    const currentUser = roleRows[0]?.current_user;
    if (currentUser !== "nech_runtime") {
      closed = true;
      starting = false;
      await client.end({ timeout: 5 });
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `realtime listener must run as nech_runtime, got "${String(currentUser)}"`,
        },
      };
    }

    const epochBeforeListen = connectionEpoch;
    await client.unsafe(`listen "${REALTIME_CHANNEL}"`);
    if (connectionEpoch !== epochBeforeListen) {
      throw new Error(
        "realtime listener connection closed during startup LISTEN",
      );
    }
    starting = false;
    isConnected = true;
    listenCount = 1;
    config.onListen?.({ reconnect: false });

    return {
      ok: true,
      value: {
        async close(): Promise<void> {
          if (closed) return;
          closed = true;
          if (reconnectTimer !== null) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
          }
          if (isConnected) {
            isConnected = false;
            try {
              await client.unsafe(`unlisten "${REALTIME_CHANNEL}"`);
            } catch {
              void 0;
            }
          }
          await client.end({ timeout: 5 });
        },
      },
    };
  } catch (error) {
    closed = true;
    starting = false;
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    await client.end({ timeout: 5 }).catch(() => undefined);
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
