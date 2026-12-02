import { createHash } from "node:crypto";
import type { Result } from "./result";

declare const idBrand: unique symbol;
const verifiedAuthority: unique symbol = Symbol("nech.verifiedAuthority");

type Brand<Tag extends string> = { readonly [idBrand]: Tag };
type Id<Tag extends string> = string & Brand<Tag>;

export type WorkspaceId = Id<"Workspace">;
export type ParticipantId = Id<"Participant">;
export type ConversationId = Id<"Conversation">;
export type UserId = Id<"User">;
export type ConnectionId = Id<"Connection">;
export type CredentialId = Id<"Credential">;
export type ContactId = Id<"Contact">;
export type MessageId = Id<"Message">;
export type OutboxId = Id<"Outbox">;
export type IdempotencyKey = Id<"IdempotencyKey">;

export const PARTICIPANT_SCOPES = ["messages:send", "messages:read"] as const;
export type ParticipantScope = (typeof PARTICIPANT_SCOPES)[number];

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuidFor<Tag extends string>(value: string): value is Id<Tag> {
  return UUID_PATTERN.test(value);
}

function parseUuid<Tag extends string>(
  raw: string,
  label: Tag,
): Result<Id<Tag>, string> {
  const normalized = raw.trim().toLowerCase();
  if (!isUuidFor<Tag>(normalized)) {
    return { ok: false, error: `invalid ${label} UUID "${raw}"` };
  }
  return { ok: true, value: normalized };
}

export function parseWorkspaceId(raw: string): Result<WorkspaceId, string> {
  return parseUuid(raw, "Workspace");
}

export function parseParticipantId(raw: string): Result<ParticipantId, string> {
  return parseUuid(raw, "Participant");
}

export function parseConversationId(
  raw: string,
): Result<ConversationId, string> {
  return parseUuid(raw, "Conversation");
}

export function parseUserId(raw: string): Result<UserId, string> {
  return parseUuid(raw, "User");
}

export function parseConnectionId(raw: string): Result<ConnectionId, string> {
  return parseUuid(raw, "Connection");
}

export function parseCredentialId(raw: string): Result<CredentialId, string> {
  return parseUuid(raw, "Credential");
}

export function parseContactId(raw: string): Result<ContactId, string> {
  return parseUuid(raw, "Contact");
}

export function parseMessageId(raw: string): Result<MessageId, string> {
  return parseUuid(raw, "Message");
}

export function parseOutboxId(raw: string): Result<OutboxId, string> {
  return parseUuid(raw, "Outbox");
}

function isIdempotencyKey(value: string): value is IdempotencyKey {
  return value.length >= 1 && value.length <= 256;
}

export function parseIdempotencyKey(
  raw: string,
): Result<IdempotencyKey, string> {
  const trimmed = raw.trim();
  if (!isIdempotencyKey(trimmed)) {
    return {
      ok: false,
      error: "idempotencyKey must be between 1 and 256 characters",
    };
  }
  return { ok: true, value: trimmed };
}

function isParticipantScope(value: string): value is ParticipantScope {
  for (const candidate of PARTICIPANT_SCOPES) {
    if (candidate === value) return true;
  }
  return false;
}

export function parseScopes(
  rawScopes: readonly string[],
): Result<readonly ParticipantScope[], string> {
  const valid: ParticipantScope[] = [];
  for (const raw of rawScopes) {
    if (!isParticipantScope(raw)) {
      return { ok: false, error: `unknown scope "${raw}"` };
    }
    if (!valid.includes(raw)) {
      valid.push(raw);
    }
  }
  return { ok: true, value: Object.freeze(valid) };
}

interface VerifiedWorkspace {
  readonly [verifiedAuthority]: true;
  readonly workspaceId: WorkspaceId;
}

interface ParticipantAuthority extends VerifiedWorkspace {
  readonly participantId: ParticipantId;
  readonly scopes: readonly ParticipantScope[];
}

export interface HumanPrincipal extends ParticipantAuthority {
  readonly kind: "human";
  readonly userId: UserId;
}

export type MachineAuthentication =
  | { readonly kind: "participant-token"; readonly credentialId: CredentialId }
  | { readonly kind: "provider-webhook" };

export interface MachinePrincipal extends ParticipantAuthority {
  readonly kind: "machine";
  readonly connectionId: ConnectionId;
  readonly authentication: MachineAuthentication;
}

export interface ExternalContactPrincipal extends ParticipantAuthority {
  readonly kind: "external-contact";
  readonly contactId: ContactId;
  readonly credentialId: CredentialId;
}

export interface WorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "deliver-message";
  readonly outboxId: OutboxId;
}

export type ParticipantPrincipal =
  HumanPrincipal | MachinePrincipal | ExternalContactPrincipal;

export type Principal = ParticipantPrincipal | WorkerPrincipal;

export type AuthFailure =
  | { readonly _tag: "Unauthenticated"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "AuthUnavailable"; readonly reason: string };

export interface CredentialLookupRow {
  readonly credentialId: string;
  readonly workspaceId: string;
  readonly participantId: string;
  readonly connectionId: string | null;
  readonly contactId: string | null;
  readonly principalKind: "machine" | "external-contact";
  readonly scopes: readonly string[];
  readonly revokedAt: Date | null;
  readonly expiresAt: Date | null;
}

export interface HumanLookupRow {
  readonly workspaceId: string;
  readonly participantId: string;
  readonly userId: string;
  readonly role: "owner" | "admin" | "member";
  readonly revokedAt: Date | null;
}

export interface WorkerOutboxLookupRow {
  readonly workspaceId: string;
  readonly outboxId: string;
}

export interface CredentialLookupStore {
  lookupCredentialByHash(
    tokenHash: string,
  ): Promise<Result<CredentialLookupRow | undefined, AuthFailure>>;
  lookupHumanParticipant(
    userId: UserId,
    workspaceId: WorkspaceId,
  ): Promise<Result<HumanLookupRow | undefined, AuthFailure>>;
  lookupOutboxForWorker(
    workspaceId: WorkspaceId,
    outboxId: OutboxId,
  ): Promise<Result<WorkerOutboxLookupRow | undefined, AuthFailure>>;
}

export function isVerifiedPrincipal(value: Principal): boolean {
  return value[verifiedAuthority] === true;
}

export function hashBearerToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function verifyMachineWebhookPrincipal(input: {
  readonly workspaceId: WorkspaceId;
  readonly participantId: ParticipantId;
  readonly connectionId: ConnectionId;
  readonly scopes: readonly ParticipantScope[];
}): MachinePrincipal {
  return Object.freeze({
    [verifiedAuthority]: true as const,
    kind: "machine" as const,
    workspaceId: input.workspaceId,
    participantId: input.participantId,
    connectionId: input.connectionId,
    authentication: Object.freeze({ kind: "provider-webhook" as const }),
    scopes: Object.freeze([...input.scopes]),
  });
}

export async function authenticateHumanUser(
  store: CredentialLookupStore,
  userId: UserId,
  workspaceId: WorkspaceId,
): Promise<Result<HumanPrincipal, AuthFailure>> {
  const lookup = await store.lookupHumanParticipant(userId, workspaceId);
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined || row.revokedAt !== null) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "human participant is not active" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedParticipant = parseParticipantId(row.participantId);
  const parsedUser = parseUserId(row.userId);
  if (!parsedWorkspace.ok || !parsedParticipant.ok || !parsedUser.ok) {
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "invalid human lookup row" },
    };
  }
  if (parsedWorkspace.value !== workspaceId || parsedUser.value !== userId) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "workspace or user mismatch" },
    };
  }
  return {
    ok: true,
    value: Object.freeze({
      [verifiedAuthority]: true as const,
      kind: "human" as const,
      workspaceId: parsedWorkspace.value,
      participantId: parsedParticipant.value,
      userId: parsedUser.value,
      scopes: Object.freeze([...PARTICIPANT_SCOPES]),
    }),
  };
}

export async function authenticateBearerToken(
  store: CredentialLookupStore,
  rawToken: string,
  expectedWorkspaceId: WorkspaceId,
  now: () => Date = () => new Date(),
): Promise<Result<MachinePrincipal | ExternalContactPrincipal, AuthFailure>> {
  const trimmed = rawToken.trim();
  if (trimmed === "") {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "empty bearer token" },
    };
  }
  const lookup = await store.lookupCredentialByHash(hashBearerToken(trimmed));
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "credential not found" },
    };
  }
  if (row.revokedAt !== null) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "credential revoked" },
    };
  }
  if (row.expiresAt !== null && row.expiresAt.getTime() <= now().getTime()) {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "credential expired" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedParticipant = parseParticipantId(row.participantId);
  const parsedCredential = parseCredentialId(row.credentialId);
  const parsedScopes = parseScopes(row.scopes);
  if (
    !parsedWorkspace.ok ||
    !parsedParticipant.ok ||
    !parsedCredential.ok ||
    !parsedScopes.ok
  ) {
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "corrupt credential metadata" },
    };
  }
  if (parsedWorkspace.value !== expectedWorkspaceId) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "credential workspace mismatch" },
    };
  }

  switch (row.principalKind) {
    case "machine": {
      if (row.connectionId === null) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "machine credential missing connection",
          },
        };
      }
      const parsedConnection = parseConnectionId(row.connectionId);
      if (!parsedConnection.ok) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: parsedConnection.error },
        };
      }
      return {
        ok: true,
        value: Object.freeze({
          [verifiedAuthority]: true as const,
          kind: "machine" as const,
          workspaceId: parsedWorkspace.value,
          participantId: parsedParticipant.value,
          connectionId: parsedConnection.value,
          authentication: Object.freeze({
            kind: "participant-token" as const,
            credentialId: parsedCredential.value,
          }),
          scopes: parsedScopes.value,
        }),
      };
    }
    case "external-contact": {
      if (row.contactId === null) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "external contact credential missing contact",
          },
        };
      }
      const parsedContact = parseContactId(row.contactId);
      if (!parsedContact.ok) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: parsedContact.error },
        };
      }
      return {
        ok: true,
        value: Object.freeze({
          [verifiedAuthority]: true as const,
          kind: "external-contact" as const,
          workspaceId: parsedWorkspace.value,
          participantId: parsedParticipant.value,
          contactId: parsedContact.value,
          credentialId: parsedCredential.value,
          scopes: parsedScopes.value,
        }),
      };
    }
    default: {
      const unhandled: never = row.principalKind;
      return unhandled;
    }
  }
}

export async function authorizeWorkerOutbox(
  store: CredentialLookupStore,
  workspaceId: WorkspaceId,
  outboxId: OutboxId,
): Promise<Result<WorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupOutboxForWorker(workspaceId, outboxId);
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "outbox row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedOutbox = parseOutboxId(row.outboxId);
  if (!parsedWorkspace.ok || !parsedOutbox.ok) {
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "invalid outbox lookup row" },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedOutbox.value !== outboxId
  ) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "outbox workspace mismatch" },
    };
  }
  return {
    ok: true,
    value: Object.freeze({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "deliver-message" as const,
      outboxId: parsedOutbox.value,
    }),
  };
}

export interface RlsBinding {
  readonly role: "nech_tenant" | "nech_worker";
  readonly workspaceId: WorkspaceId;
  readonly principalKind: Principal["kind"];
  readonly participantId: string;
  readonly userId: string;
  readonly credentialId: string;
  readonly connectionId: string;
  readonly contactId: string;
  readonly outboxId: string;
  readonly authMode: string;
}

export function toRlsBinding(principal: Principal): RlsBinding {
  switch (principal.kind) {
    case "human":
      return {
        role: "nech_tenant",
        workspaceId: principal.workspaceId,
        principalKind: "human",
        participantId: principal.participantId,
        userId: principal.userId,
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: "",
        authMode: "supabase-jwt",
      };
    case "machine":
      return {
        role: "nech_tenant",
        workspaceId: principal.workspaceId,
        principalKind: "machine",
        participantId: principal.participantId,
        userId: "",
        credentialId:
          principal.authentication.kind === "participant-token"
            ? principal.authentication.credentialId
            : "",
        connectionId: principal.connectionId,
        contactId: "",
        outboxId: "",
        authMode: principal.authentication.kind,
      };
    case "external-contact":
      return {
        role: "nech_tenant",
        workspaceId: principal.workspaceId,
        principalKind: "external-contact",
        participantId: principal.participantId,
        userId: "",
        credentialId: principal.credentialId,
        connectionId: "",
        contactId: principal.contactId,
        outboxId: "",
        authMode: "external-contact-token",
      };
    case "worker":
      return {
        role: "nech_worker",
        workspaceId: principal.workspaceId,
        principalKind: "worker",
        participantId: "",
        userId: "",
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: principal.outboxId,
        authMode: "worker-task",
      };
    default: {
      const unhandled: never = principal;
      return unhandled;
    }
  }
}
