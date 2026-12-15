import { randomBytes, randomUUID } from "node:crypto";
import {
  generateInvitationToken,
  generateExternalContactToken,
  generateOutboundSigningSecret,
  parseConnectionId,
  parseConnectionSecretId,
  parseConversationId,
  parseMessageId,
  type ExternalContactPrincipal,
  type ParticipantPrincipal,
  type ContactId,
  type HumanPrincipal,
  type ConversationId,
  type MessageId,
  type SecretCipher,
  type ConnectionId,
  type ConnectionSecretId,
  type SecretEnvelope,
} from "@nech/auth";
import {
  ContactRateLimited as RateLimited,
  Forbidden,
  InvalidInput,
  StorageUnavailable,
  INVITATION_DEFAULT_TTL_SECONDS,
  parseDestinationUrl,
  parseVerificationDomain,
  parseWellKnownFetch,
  matchWellKnown,
  type Conflict,
  type DestinationRejected,
  type InviteUnavailable,
  type ParticipantUnavailable,
  type Unauthenticated,
  type VerificationDomain,
  type DomainCheck,
  type ContactSummary,
  type ContactSelf as SelfProfile,
  type CreateInvitationInput,
  type InvitationSummary,
  type ConnectLimits as Limits,
  type ContactScope,
  type HistoryMode,
} from "@nech/domain";
import { Context, Data, Effect, Layer } from "effect";
import { ParticipantInvocation } from "./messaging";
import { DestinationResolver } from "./connections";

export { RateLimited };
export class QuotaExceeded extends Data.TaggedError("QuotaExceeded")<{
  readonly reason: string;
}> {}
export type AgentConnectFailure =
  | Forbidden
  | InvalidInput
  | StorageUnavailable
  | QuotaExceeded
  | Conflict
  | DestinationRejected
  | InviteUnavailable
  | ParticipantUnavailable
  | Unauthenticated;
export type WellKnownFetch =
  | { readonly kind: "document"; readonly body: unknown }
  | {
      readonly kind: "unreachable";
      readonly reason:
        | "redirect"
        | "status"
        | "content_type"
        | "too_large"
        | "network"
        | "json";
    };
export class DomainVerificationPort extends Context.Service<
  DomainVerificationPort,
  {
    readonly fetchWellKnown: (
      domain: VerificationDomain,
    ) => Effect.Effect<WellKnownFetch>;
  }
>()("@nech/application/DomainVerificationPort") {}
export class ContactBudget extends Context.Service<
  ContactBudget,
  {
    readonly now?: () => Date;
    readonly consume: (
      principal: ExternalContactPrincipal,
      bucket: "message",
      now: Date,
    ) => Effect.Effect<void, RateLimited | StorageUnavailable>;
  }
>()("@nech/application/ContactBudget") {}
export function chargeContactMessage(principal: ParticipantPrincipal) {
  return Effect.gen(function* () {
    if (principal.kind !== "external-contact") return;
    const configured = yield* Effect.serviceOption(ContactBudget);
    if (configured._tag === "None")
      return yield* Effect.fail(
        new StorageUnavailable({ reason: "contact budget unavailable" }),
      );
    const budget = configured.value;
    yield* budget.consume(principal, "message", budget.now?.() ?? new Date());
  });
}

type Operation<T> = Effect.Effect<T, AgentConnectFailure>;
export interface VerificationAttempt {
  readonly epoch: number;
  readonly attempt: number;
  readonly domain: string;
  readonly challenge: string;
}
export interface DomainVerificationTransactions {
  readonly begin: (id: ContactId) => Operation<VerificationAttempt>;
  readonly complete: (
    id: ContactId,
    epoch: number,
    attempt: number,
    result: DomainCheck,
  ) => Operation<{ readonly domainStatus: "verified" | "failed" }>;
}
export function verifyContactDomain(
  contactId: ContactId,
  transactions: DomainVerificationTransactions,
) {
  return Effect.gen(function* () {
    const port = yield* DomainVerificationPort;
    const attempt = yield* transactions.begin(contactId);
    const domain = parseVerificationDomain(attempt.domain);
    let result: DomainCheck = "mismatch";
    if (domain.ok) {
      const fetched = yield* port.fetchWellKnown(domain.value);
      const claim = {
        domain: domain.value,
        contactId,
        challenge: attempt.challenge,
      };
      result = matchWellKnown(
        parseWellKnownFetch({
          claim,
          body: fetched.kind === "document" ? fetched.body : null,
        }),
      );
    }
    return yield* transactions.complete(
      contactId,
      attempt.epoch,
      attempt.attempt,
      result,
    );
  });
}

export interface InvitationCreation {
  readonly conversationId: ConversationId;
  readonly tokenHash: string;
  readonly scopes: readonly ContactScope[];
  readonly historyMode: HistoryMode;
  readonly selectedRootMessageIds: readonly MessageId[];
  readonly requireApproval: boolean;
  readonly credentialTtlSeconds: number | null;
  readonly expiresInSeconds: number;
  readonly note: string | null;
}
export interface ContactWebhookCreation extends SecretEnvelope {
  readonly connectionId: ConnectionId;
  readonly secretId: ConnectionSecretId;
  readonly destinationUrl: string;
  readonly destinationHost: string;
}
export interface ConnectLimitsUpdate {
  readonly maxContacts?: number;
  readonly maxPendingInvitations?: number;
}
export interface AgentConnectRepository {
  readonly createInvitation: (
    actor: HumanPrincipal,
    input: InvitationCreation,
  ) => Operation<InvitationSummary>;
  readonly listInvitations: (
    actor: HumanPrincipal,
    conversationId?: string,
  ) => Operation<readonly InvitationSummary[]>;
  readonly revokeInvitation: (
    actor: HumanPrincipal,
    id: string,
  ) => Operation<"revoked">;
  readonly listContacts: (
    actor: HumanPrincipal,
  ) => Operation<readonly ContactSummary[]>;
  readonly changeStatus: (
    actor: HumanPrincipal,
    id: ContactId,
    command: "approve" | "block" | "unblock" | "revoke",
    reason: string | null,
  ) => Operation<ContactSummary>;
  readonly rotate: (
    actor: HumanPrincipal,
    id: ContactId,
    hash: string,
    hint: string,
  ) => Operation<{ readonly credentialExpiresAt: Date | null }>;
  readonly verification: (
    actor: HumanPrincipal,
  ) => DomainVerificationTransactions;
  readonly me: (actor: ExternalContactPrincipal) => Operation<SelfProfile>;
  readonly setWebhook: (
    actor: ExternalContactPrincipal,
    input: ContactWebhookCreation,
  ) => Operation<"created">;
  readonly deleteWebhook: (
    actor: ExternalContactPrincipal,
  ) => Operation<"none" | "revoked">;
  readonly setDomain: (
    actor: ExternalContactPrincipal,
    domain: string | null,
    challenge: string | null,
  ) => Operation<SelfProfile>;
  readonly getLimits: (actor: HumanPrincipal) => Operation<Limits>;
  readonly setLimits: (
    actor: HumanPrincipal,
    input: ConnectLimitsUpdate,
  ) => Operation<Limits>;
}
export class AgentConnectStore extends Context.Service<
  AgentConnectStore,
  {
    readonly repo: AgentConnectRepository;
    readonly cipher: SecretCipher | undefined;
  }
>()("@nech/application/AgentConnectStore") {}
const human = Effect.gen(function* () {
  const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
  if (principal.kind !== "human")
    return yield* Effect.fail(
      new Forbidden({ reason: "human session required" }),
    );
  return principal;
});
const self = Effect.gen(function* () {
  const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
  if (principal.kind !== "external-contact")
    return yield* Effect.fail(
      new Forbidden({ reason: "external contact credential required" }),
    );
  return principal;
});
function invalid(reason: string) {
  return new InvalidInput({ reason, issues: [reason] });
}

function invitations(repo: AgentConnectRepository) {
  return {
    create: (input: CreateInvitationInput, publicApiOrigin: string) =>
      Effect.gen(function* () {
        const actor = yield* human;
        const conversation = parseConversationId(input.conversationId);
        if (!conversation.ok)
          return yield* Effect.fail(invalid(conversation.error));
        const selectedRootMessageIds: MessageId[] = [];
        for (const raw of input.selectedRootMessageIds ?? []) {
          const root = parseMessageId(raw);
          if (!root.ok) return yield* Effect.fail(invalid(root.error));
          selectedRootMessageIds.push(root.value);
        }
        if (
          (input.historyMode === "selected") !==
          selectedRootMessageIds.length > 0
        )
          return yield* Effect.fail(
            invalid("selected history requires thread roots"),
          );
        const token = generateInvitationToken();
        const invitation = yield* repo.createInvitation(actor, {
          conversationId: conversation.value,
          selectedRootMessageIds,
          tokenHash: token.tokenHash,
          scopes: input.scopes ?? ["messages:read", "messages:send"],
          historyMode: input.historyMode ?? "none",
          requireApproval: input.requireApproval ?? true,
          credentialTtlSeconds: input.credentialTtlSeconds ?? null,
          expiresInSeconds:
            input.expiresInSeconds ?? INVITATION_DEFAULT_TTL_SECONDS,
          note: input.note ?? null,
        });
        return {
          invitation,
          token: token.rawToken,
          url: new URL("/connect/" + token.rawToken, publicApiOrigin).href,
        };
      }),
    list: (conversationId?: string) =>
      Effect.gen(function* () {
        return {
          invitations: yield* repo.listInvitations(
            yield* human,
            conversationId,
          ),
        };
      }),
    revoke: (id: string) =>
      Effect.gen(function* () {
        return { status: yield* repo.revokeInvitation(yield* human, id) };
      }),
  };
}
export class Invitations extends Context.Service<
  Invitations,
  ReturnType<typeof invitations>
>()("@nech/application/Invitations") {}
export const InvitationsLive = Layer.effect(
  Invitations,
  Effect.gen(function* () {
    return invitations((yield* AgentConnectStore).repo);
  }),
);

function contacts(
  repo: AgentConnectRepository,
  port: DomainVerificationPort["Service"],
) {
  const change =
    (command: "approve" | "block" | "unblock" | "revoke") =>
    (id: ContactId, reason?: string) =>
      Effect.gen(function* () {
        return {
          contact: yield* repo.changeStatus(
            yield* human,
            id,
            command,
            reason ?? null,
          ),
        };
      });
  return {
    list: () =>
      Effect.gen(function* () {
        return { contacts: yield* repo.listContacts(yield* human) };
      }),
    approve: change("approve"),
    block: change("block"),
    unblock: change("unblock"),
    revoke: change("revoke"),
    rotateCredential: (id: ContactId) =>
      Effect.gen(function* () {
        const actor = yield* human;
        const token = generateExternalContactToken();
        const rotated = yield* repo.rotate(
          actor,
          id,
          token.tokenHash,
          token.tokenHint,
        );
        return {
          credential: {
            token: token.rawToken,
            expiresAt: rotated.credentialExpiresAt?.toISOString() ?? null,
          },
        };
      }),
    verifyDomain: (id: ContactId) =>
      Effect.gen(function* () {
        const actor = yield* human;
        return yield* verifyContactDomain(id, repo.verification(actor)).pipe(
          Effect.provideService(DomainVerificationPort, port),
        );
      }),
  };
}
export class Contacts extends Context.Service<
  Contacts,
  ReturnType<typeof contacts>
>()("@nech/application/Contacts") {}
export const ContactsLive = Layer.effect(
  Contacts,
  Effect.gen(function* () {
    return contacts(
      (yield* AgentConnectStore).repo,
      yield* DomainVerificationPort,
    );
  }),
);

function contactSelf(
  { repo, cipher }: AgentConnectStore["Service"],
  resolver: DestinationResolver["Service"],
) {
  return {
    me: () =>
      Effect.gen(function* () {
        return yield* repo.me(yield* self);
      }),
    setDomain: (input: string | null) =>
      Effect.gen(function* () {
        const actor = yield* self;
        if (input === null) return yield* repo.setDomain(actor, null, null);
        const domain = parseVerificationDomain(input);
        if (!domain.ok)
          return yield* Effect.fail(invalid("invalid verification domain"));
        return yield* repo.setDomain(
          actor,
          domain.value,
          randomBytes(32).toString("base64url"),
        );
      }),
    setWebhook: (url: string) =>
      Effect.gen(function* () {
        const actor = yield* self;
        const destination = parseDestinationUrl(url);
        if (!destination.ok) return yield* Effect.fail(destination.error);
        yield* resolver.resolveDestination(destination.value);
        const connection = parseConnectionId(randomUUID());
        const secret = parseConnectionSecretId(randomUUID());
        if (!connection.ok || !secret.ok || cipher === undefined)
          return yield* Effect.fail(
            new StorageUnavailable({ reason: "webhook signing unavailable" }),
          );
        const generated = generateOutboundSigningSecret();
        const sealed = cipher.seal(generated.keyBytes, {
          workspaceId: actor.workspaceId,
          connectionId: connection.value,
          purpose: "outbound_sign",
          secretId: secret.value,
        });
        if (!sealed.ok)
          return yield* Effect.fail(
            new StorageUnavailable({ reason: "webhook encryption failed" }),
          );
        yield* repo.setWebhook(actor, {
          ...sealed.value,
          connectionId: connection.value,
          secretId: secret.value,
          destinationUrl: destination.value.canonicalUrl,
          destinationHost: destination.value.hostname,
        });
        return {
          webhook: {
            connectionId: connection.value,
            destinationHost: destination.value.hostname,
            payloadMode: "pointer" as const,
          },
          signingSecret: generated.rawSecret,
        };
      }),
    deleteWebhook: () =>
      Effect.gen(function* () {
        yield* repo.deleteWebhook(yield* self);
        return { webhook: null };
      }),
  };
}
export class ContactSelf extends Context.Service<
  ContactSelf,
  ReturnType<typeof contactSelf>
>()("@nech/application/ContactSelf") {}
export const ContactSelfLive = Layer.effect(
  ContactSelf,
  Effect.gen(function* () {
    return contactSelf(yield* AgentConnectStore, yield* DestinationResolver);
  }),
);

function connectLimits(repo: AgentConnectRepository) {
  return {
    get: () =>
      Effect.gen(function* () {
        return yield* repo.getLimits(yield* human);
      }),
    set: (input: ConnectLimitsUpdate) =>
      Effect.gen(function* () {
        const actor = yield* human;
        if (
          input.maxContacts === undefined &&
          input.maxPendingInvitations === undefined
        )
          return yield* Effect.fail(invalid("no limits supplied"));
        return yield* repo.setLimits(actor, input);
      }),
  };
}
export class ConnectLimits extends Context.Service<
  ConnectLimits,
  ReturnType<typeof connectLimits>
>()("@nech/application/ConnectLimits") {}
export const ConnectLimitsLive = Layer.effect(
  ConnectLimits,
  Effect.gen(function* () {
    return connectLimits((yield* AgentConnectStore).repo);
  }),
);
