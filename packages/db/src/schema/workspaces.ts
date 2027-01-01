import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  foreignKey,
  index,
  integer,
  smallint,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

const tsvectorArray = customType<{ data: readonly string[] }>({
  dataType() {
    return "tsvector[]";
  },
});

export const workspaces = pgTable(
  "workspaces",
  {
    deletionScheduledAt: timestamp("deletion_scheduled_at", {
      withTimezone: true,
    }),
    deletionDueAt: timestamp("deletion_due_at", { withTimezone: true }),
    deletionRequestedByParticipantId: uuid(
      "deletion_requested_by_participant_id",
    ),
    deletionStoragePurgedAt: timestamp("deletion_storage_purged_at", {
      withTimezone: true,
    }),
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    createdByUserId: uuid("created_by_user_id"),
    creationIdempotencyKey: text("creation_idempotency_key"),
    createdSlug: text("created_slug"),
    createdName: text("created_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("workspaces_creator_idempotency_key")
      .on(table.createdByUserId, table.creationIdempotencyKey)
      .where(sql`creation_idempotency_key is not null`),
  ],
);

export const participants = pgTable(
  "participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    kind: text("kind").notNull(),
    role: text("role").notNull(),
    userId: uuid("user_id"),
    displayName: text("display_name").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    handle: text("handle").notNull(),
    description: text("description"),
    capabilities: text("capabilities").array().default([]).notNull(),
    knowledgeDomains: text("knowledge_domains").array().default([]).notNull(),
    profileRevision: integer("profile_revision").default(0).notNull(),
    ownerParticipantId: uuid("owner_participant_id"),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("participants_workspace_id_id_key").on(table.workspaceId, table.id),
    uniqueIndex("participants_workspace_id_id_kind_key").on(
      table.workspaceId,
      table.id,
      table.kind,
    ),
    unique("participants_workspace_handle_key").on(
      table.workspaceId,
      table.handle,
    ),
    uniqueIndex("participants_workspace_human_user_key")
      .on(table.workspaceId, table.userId)
      .where(sql`kind = 'human'`),
    index("participants_workspace_owner_active_idx")
      .on(table.workspaceId, table.ownerParticipantId, table.id)
      .where(sql`owner_participant_id is not null and revoked_at is null`),
    foreignKey({
      name: "participants_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "participants_owner_participant_fkey",
      columns: [table.workspaceId, table.ownerParticipantId],
      foreignColumns: [table.workspaceId, table.id],
    }).onDelete("no action"),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    createdByParticipantId: uuid("created_by_participant_id").notNull(),
    authorizedByParticipantId: uuid("authorized_by_participant_id").notNull(),
    accessMode: text("access_mode").default("api").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: text("scopes").array().notNull(),
    historyMode: text("history_mode").default("none").notNull(),
    selectedRootMessageIds: uuid("selected_root_message_ids")
      .array()
      .default([])
      .notNull(),
    pinnedThreadRootId: uuid("pinned_thread_root_id"),
    requireApproval: boolean("require_approval").default(true).notNull(),
    aisAnswerAlone: boolean("ais_answer_alone").default(false).notNull(),
    credentialTtlSeconds: integer("credential_ttl_seconds"),
    hardExpiresAt: timestamp("hard_expires_at", { withTimezone: true }),
    note: text("note"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByParticipantId: uuid("revoked_by_participant_id"),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    redeemIdempotencyKey: text("redeem_idempotency_key"),
    redeemPayloadHash: text("redeem_payload_hash"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("invitations_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("invitations_token_hash_key").on(table.tokenHash),
    foreignKey({
      name: "invitations_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "invitations_creator_fkey",
      columns: [table.workspaceId, table.createdByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "invitations_authorizer_fkey",
      columns: [table.workspaceId, table.authorizedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "invitations_pinned_root_fkey",
      columns: [
        table.workspaceId,
        table.conversationId,
        table.pinnedThreadRootId,
      ],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "invitations_revoker_fkey",
      columns: [table.workspaceId, table.revokedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    index("invitations_workspace_live_idx")
      .on(table.workspaceId, table.expiresAt)
      .where(sql`redeemed_at is null and revoked_at is null`),
  ],
);

export const connections = pgTable(
  "connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    contactId: uuid("contact_id"),
    deliveryPayloadMode: text("delivery_payload_mode")
      .default("full")
      .notNull(),
    transport: text("transport").notNull(),
    provider: text("provider").notNull(),
    status: text("status").default("active").notNull(),
    destinationUrl: text("destination_url"),
    createdByParticipantId: uuid("created_by_participant_id"),
    revokedByParticipantId: uuid("revoked_by_participant_id"),
    revokeReason: text("revoke_reason"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "connections_contact_fkey",
      columns: [table.workspaceId, table.contactId, table.participantId],
      foreignColumns: [
        contacts.workspaceId,
        contacts.id,
        contacts.participantId,
      ],
    }).onDelete("cascade"),
    uniqueIndex("connections_contact_webhook_active_key")
      .on(table.workspaceId, table.contactId)
      .where(sql`contact_id is not null and status = 'active'`),
    unique("connections_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "connections_workspace_participant_fkey",
      columns: [table.workspaceId, table.participantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "connections_created_by_fkey",
      columns: [table.workspaceId, table.createdByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "connections_revoked_by_fkey",
      columns: [table.workspaceId, table.revokedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    status: text("status").default("active").notNull(),
    invitationId: uuid("invitation_id"),
    conversationId: uuid("conversation_id"),
    description: text("description"),
    domain: text("domain"),
    domainStatus: text("domain_status").default("unverified").notNull(),
    domainChallenge: text("domain_challenge"),
    domainEpoch: integer("domain_epoch").default(0).notNull(),
    domainAttempt: integer("domain_attempt").default(0).notNull(),
    domainAttemptStartedAt: timestamp("domain_attempt_started_at", {
      withTimezone: true,
    }),
    domainCheckedAt: timestamp("domain_checked_at", { withTimezone: true }),
    domainVerifiedAt: timestamp("domain_verified_at", { withTimezone: true }),
    createdByParticipantId: uuid("created_by_participant_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedByParticipantId: uuid("approved_by_participant_id"),
    blockedAt: timestamp("blocked_at", { withTimezone: true }),
    blockedByParticipantId: uuid("blocked_by_participant_id"),
    revokedByParticipantId: uuid("revoked_by_participant_id"),
    revokeReason: text("revoke_reason"),
    hardExpiresAt: timestamp("hard_expires_at", { withTimezone: true }),
    externalIdentifier: text("external_identifier").notNull(),
    scopes: text("scopes").array().default([]).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("contacts_workspace_invitation_key").on(
      table.workspaceId,
      table.invitationId,
    ),
    unique("contacts_workspace_id_participant_key").on(
      table.workspaceId,
      table.id,
      table.participantId,
    ),
    index("contacts_workspace_status_idx").on(table.workspaceId, table.status),
    foreignKey({
      name: "contacts_invitation_fkey",
      columns: [table.workspaceId, table.invitationId],
      foreignColumns: [invitations.workspaceId, invitations.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "contacts_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "contacts_creator_fkey",
      columns: [table.workspaceId, table.createdByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "contacts_approver_fkey",
      columns: [table.workspaceId, table.approvedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "contacts_blocker_fkey",
      columns: [table.workspaceId, table.blockedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "contacts_revoker_fkey",
      columns: [table.workspaceId, table.revokedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    unique("contacts_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("contacts_workspace_participant_key").on(
      table.workspaceId,
      table.participantId,
    ),
    foreignKey({
      name: "contacts_workspace_participant_fkey",
      columns: [table.workspaceId, table.participantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
  ],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    kind: text("kind").notNull(),
    lastSequence: bigint("last_sequence", { mode: "bigint" })
      .default(0n)
      .notNull(),
    dmPairKey: text("dm_pair_key"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdByParticipantId: uuid("created_by_participant_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("conversations_workspace_id_id_key").on(table.workspaceId, table.id),
    uniqueIndex("conversations_workspace_dm_pair_key")
      .on(table.workspaceId, table.dmPairKey)
      .where(sql`kind = 'dm'`),
    foreignKey({
      name: "conversations_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conversations_workspace_creator_fkey",
      columns: [table.workspaceId, table.createdByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const channels = pgTable(
  "channels",
  {
    groupPath: text("group_path"),
    conversationId: uuid("conversation_id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    purpose: text("purpose").default("").notNull(),
    instructionVersion: integer("instruction_version").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("channels_workspace_slug_key").on(table.workspaceId, table.slug),
    index("channels_workspace_group_path_idx")
      .on(table.workspaceId, table.groupPath.op("text_pattern_ops"))
      .where(sql`${table.groupPath} is not null`),
    unique("channels_workspace_conversation_key").on(
      table.workspaceId,
      table.conversationId,
    ),
    foreignKey({
      name: "channels_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
  ],
);

export const conversationMembers = pgTable(
  "conversation_members",
  {
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    role: text("role").default("member").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    historyMode: text("history_mode")
      .default(sql`null`)
      .notNull(),
    historyFloorSequence: bigint("history_floor_sequence", { mode: "bigint" })
      .default(sql`null`)
      .notNull(),
    pinnedThreadRootId: uuid("pinned_thread_root_id"),
    removalReason: text("removal_reason"),
    lastReadSequence: bigint("last_read_sequence", { mode: "bigint" })
      .default(0n)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.workspaceId, table.conversationId, table.participantId],
    }),
    foreignKey({
      name: "conversation_members_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conversation_members_workspace_participant_fkey",
      columns: [table.workspaceId, table.participantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conversation_members_pinned_root_fkey",
      columns: [
        table.workspaceId,
        table.conversationId,
        table.pinnedThreadRootId,
      ],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("restrict"),
  ],
);

export const messages = pgTable(
  "messages",
  {
    redactedAt: timestamp("redacted_at", { withTimezone: true }),
    redactedByParticipantId: uuid("redacted_by_participant_id"),
    metadataPurgedAt: timestamp("metadata_purged_at", { withTimezone: true }),
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    senderParticipantId: uuid("sender_participant_id").notNull(),
    syncExternal: boolean("sync_external").notNull().default(true),
    externalSyncId: uuid("external_sync_id"),
    senderHarness: text("sender_harness"),
    sequence: bigint("sequence", { mode: "bigint" }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    blocks: jsonb("blocks").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    threadRootMessageId: uuid("thread_root_message_id"),
    broadcastToChannel: boolean("broadcast_to_channel")
      .default(false)
      .notNull(),
    revisionCount: integer("revision_count").default(0).notNull(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedByParticipantId: uuid("deleted_by_participant_id"),
    searchVector: tsvector("search_vector").notNull(),
    searchVectorOverflow: tsvectorArray("search_vector_overflow").notNull(),
    kind: text("kind").default("message").notNull(),
    requestId: uuid("request_id"),
    correlationId: uuid("correlation_id"),
    causationId: uuid("causation_id"),
    handoffId: uuid("handoff_id"),
    knowledgeRequestId: uuid("knowledge_request_id"),
    hopDepth: smallint("hop_depth").default(0).notNull(),
    workflowKey: uuid("workflow_key"),
    approvalId: uuid("approval_id"),
    policyRequestId: uuid("policy_request_id"),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "messages_redacted_by_fkey",
      columns: [table.workspaceId, table.redactedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    unique("messages_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("messages_workspace_conversation_id_key").on(
      table.workspaceId,
      table.conversationId,
      table.id,
    ),
    unique("messages_workspace_conversation_sequence_key").on(
      table.workspaceId,
      table.conversationId,
      table.sequence,
    ),
    unique("messages_workspace_sender_idempotency_key").on(
      table.workspaceId,
      table.conversationId,
      table.senderParticipantId,
      table.idempotencyKey,
    ),
    uniqueIndex("messages_approval_origin_key")
      .on(table.workspaceId, table.approvalId)
      .where(sql`kind = 'approval_request'`),
    index("messages_workspace_workflow_key_idx")
      .on(table.workspaceId, table.workflowKey)
      .where(sql`workflow_key is not null`),
    foreignKey({
      name: "messages_approval_fkey",
      columns: [table.workspaceId, table.conversationId, table.approvalId],
      foreignColumns: [
        approvals.workspaceId,
        approvals.conversationId,
        approvals.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "messages_policy_request_fkey",
      columns: [table.workspaceId, table.policyRequestId],
      foreignColumns: [requests.workspaceId, requests.id],
    }).onDelete("no action"),
    uniqueIndex("messages_request_origin_key")
      .on(table.workspaceId, table.requestId)
      .where(sql`kind = 'request'`),
    foreignKey({
      name: "messages_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "messages_workspace_sender_fkey",
      columns: [table.workspaceId, table.senderParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "messages_thread_root_fkey",
      columns: [
        table.workspaceId,
        table.conversationId,
        table.threadRootMessageId,
      ],
      foreignColumns: [table.workspaceId, table.conversationId, table.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "messages_deleted_by_fkey",
      columns: [table.workspaceId, table.deletedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "messages_request_fkey",
      columns: [table.workspaceId, table.conversationId, table.requestId],
      foreignColumns: [
        requests.workspaceId,
        requests.conversationId,
        requests.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "messages_causation_fkey",
      columns: [table.workspaceId, table.conversationId, table.causationId],
      foreignColumns: [table.workspaceId, table.conversationId, table.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "messages_handoff_fkey",
      columns: [table.workspaceId, table.conversationId, table.handoffId],
      foreignColumns: [
        handoffs.workspaceId,
        handoffs.conversationId,
        handoffs.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "messages_knowledge_request_fkey",
      columns: [
        table.workspaceId,
        table.conversationId,
        table.knowledgeRequestId,
      ],
      foreignColumns: [
        knowledgeRequests.workspaceId,
        knowledgeRequests.conversationId,
        knowledgeRequests.id,
      ],
    }).onDelete("cascade"),
  ],
);

export const inboxItems = pgTable(
  "inbox_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    recipientParticipantId: uuid("recipient_participant_id").notNull(),
    inboxCursor: bigint("inbox_cursor", { mode: "bigint" })
      .generatedAlwaysAsIdentity()
      .notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("inbox_items_workspace_message_recipient_key").on(
      table.workspaceId,
      table.messageId,
      table.recipientParticipantId,
    ),
    foreignKey({
      name: "inbox_items_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "inbox_items_workspace_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "inbox_items_workspace_recipient_fkey",
      columns: [table.workspaceId, table.recipientParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
  ],
);

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    eventType: text("event_type").notNull(),
    payloadModeOverride: text("payload_mode_override"),
    mcpEventsExpandedAt: timestamp("mcp_events_expanded_at", {
      withTimezone: true,
    }),
    status: text("status").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("outbox_events_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("outbox_events_workspace_id_message_id_key").on(
      table.workspaceId,
      table.id,
      table.messageId,
    ),
    foreignKey({
      name: "outbox_events_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "outbox_events_workspace_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
  ],
);

export const deliveries = pgTable(
  "deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    outboxId: uuid("outbox_id").notNull(),
    messageId: uuid("message_id").notNull(),
    recipientParticipantId: uuid("recipient_participant_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    status: text("status").default("pending").notNull(),
    attempt: integer("attempt").default(0).notNull(),
    leaseToken: bigint("lease_token", { mode: "bigint" }).default(0n).notNull(),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    redriveGeneration: integer("redrive_generation").default(0).notNull(),
    lastFailureCode: text("last_failure_code"),
    deadLetterReason: text("dead_letter_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("deliveries_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("deliveries_outbox_connection_key").on(
      table.workspaceId,
      table.outboxId,
      table.connectionId,
    ),
    foreignKey({
      name: "deliveries_workspace_outbox_fkey",
      columns: [table.workspaceId, table.outboxId, table.messageId],
      foreignColumns: [
        outboxEvents.workspaceId,
        outboxEvents.id,
        outboxEvents.messageId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "deliveries_workspace_message_fkey",
      columns: [table.workspaceId, table.messageId],
      foreignColumns: [messages.workspaceId, messages.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "deliveries_workspace_recipient_fkey",
      columns: [table.workspaceId, table.recipientParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "deliveries_workspace_connection_fkey",
      columns: [table.workspaceId, table.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("restrict"),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    actorParticipantId: uuid("actor_participant_id"),
    actorKind: text("actor_kind").default("participant").notNull(),
    eventType: text("event_type").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    metadata: jsonb("metadata").default({}).notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "audit_events_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "audit_events_workspace_actor_fkey",
      columns: [table.workspaceId, table.actorParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const workspaceInvites = pgTable(
  "workspace_invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    role: text("role").default("member").notNull(),
    createdByParticipantId: uuid("created_by_participant_id").notNull(),
    redeemedByParticipantId: uuid("redeemed_by_participant_id"),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("workspace_invites_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    foreignKey({
      name: "workspace_invites_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_invites_creator_fkey",
      columns: [table.workspaceId, table.createdByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "workspace_invites_redeemer_fkey",
      columns: [table.workspaceId, table.redeemedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const channelInstructionVersions = pgTable(
  "channel_instruction_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    version: integer("version").notNull(),
    body: text("body").notNull(),
    authorParticipantId: uuid("author_participant_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("channel_instruction_versions_workspace_conv_version_key").on(
      table.workspaceId,
      table.conversationId,
      table.version,
    ),
    foreignKey({
      name: "channel_instruction_versions_channel_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [channels.workspaceId, channels.conversationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "channel_instruction_versions_author_fkey",
      columns: [table.workspaceId, table.authorParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const messageReactions = pgTable(
  "message_reactions",
  {
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    reaction: text("reaction").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.workspaceId,
        table.messageId,
        table.participantId,
        table.reaction,
      ],
    }),
    foreignKey({
      name: "message_reactions_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_reactions_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_reactions_participant_fkey",
      columns: [table.workspaceId, table.participantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
  ],
);
export const scheduledMessages = pgTable(
  "scheduled_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    senderParticipantId: uuid("sender_participant_id").notNull(),
    sourceConnectionId: uuid("source_connection_id"),
    threadRootMessageId: uuid("thread_root_message_id"),
    broadcastToChannel: boolean("broadcast_to_channel")
      .default(false)
      .notNull(),
    blocks: jsonb("blocks").notNull(),
    mentionParticipantIds: uuid("mention_participant_ids")
      .array()
      .default(sql`'{}'::uuid[]`)
      .notNull(),
    senderHarness: text("sender_harness"),
    sendAt: timestamp("send_at", { withTimezone: true }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    status: text("status").default("pending").notNull(),
    sentMessageId: uuid("sent_message_id"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    heldPendingAnswerId: uuid("held_pending_answer_id"),
    heldAt: timestamp("held_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledByParticipantId: uuid("cancelled_by_participant_id"),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique().on(t.workspaceId, t.id),
    unique().on(t.workspaceId, t.senderParticipantId, t.idempotencyKey),
    foreignKey({
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.senderParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.conversationId, t.threadRootMessageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    index("scheduled_messages_due_idx")
      .on(t.sendAt, t.id)
      .where(sql`${t.status} = 'pending'`),
    index("scheduled_messages_sender_idx").on(
      t.workspaceId,
      t.senderParticipantId,
      t.status,
      t.sendAt,
    ),
    index("scheduled_messages_conversation_idx").on(
      t.workspaceId,
      t.conversationId,
      t.status,
      t.sendAt,
    ),
  ],
);

export const threadInboxPreferences = pgTable(
  "thread_inbox_preferences",
  {
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    threadRootMessageId: uuid("thread_root_message_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    following: boolean("following").default(true).notNull(),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    snoozedAtSequence: bigint("snoozed_at_sequence", { mode: "bigint" }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("thread_inbox_expiry_idx")
      .on(table.workspaceId, table.participantId, table.snoozedUntil)
      .where(sql`${table.snoozedUntil} is not null`),
    primaryKey({
      columns: [
        table.workspaceId,
        table.threadRootMessageId,
        table.participantId,
      ],
    }),
    foreignKey({
      name: "thread_inbox_preferences_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "thread_inbox_preferences_message_fkey",
      columns: [
        table.workspaceId,
        table.conversationId,
        table.threadRootMessageId,
      ],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "thread_inbox_preferences_participant_fkey",
      columns: [table.workspaceId, table.participantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
  ],
);
export const threadLabels = pgTable(
  "thread_labels",
  {
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    threadRootMessageId: uuid("thread_root_message_id").notNull(),
    updatedByParticipantId: uuid("updated_by_participant_id").notNull(),
    labelKey: text("label_key").notNull(),
    labelValue: text("label_value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("thread_labels_filter_idx").on(
      table.workspaceId,
      table.conversationId,
      table.labelKey,
      table.labelValue,
    ),
    primaryKey({
      columns: [table.workspaceId, table.threadRootMessageId, table.labelKey],
    }),
    foreignKey({
      name: "thread_labels_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "thread_labels_message_fkey",
      columns: [
        table.workspaceId,
        table.conversationId,
        table.threadRootMessageId,
      ],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "thread_labels_participant_fkey",
      columns: [table.workspaceId, table.updatedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
  ],
);
export const messageMentions = pgTable(
  "message_mentions",
  {
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    mentionedParticipantId: uuid("mentioned_participant_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    source: text("source").default("explicit").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.workspaceId,
        table.messageId,
        table.mentionedParticipantId,
      ],
    }),
    foreignKey({
      name: "message_mentions_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_mentions_member_fkey",
      columns: [
        table.workspaceId,
        table.conversationId,
        table.mentionedParticipantId,
      ],
      foreignColumns: [
        conversationMembers.workspaceId,
        conversationMembers.conversationId,
        conversationMembers.participantId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_mentions_participant_fkey",
      columns: [table.workspaceId, table.mentionedParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const messageRevisions = pgTable(
  "message_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    revisionNumber: integer("revision_number").notNull(),
    previousBlocks: jsonb("previous_blocks").notNull(),
    editedByParticipantId: uuid("edited_by_participant_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("message_revisions_workspace_conv_message_rev_key").on(
      table.workspaceId,
      table.conversationId,
      table.messageId,
      table.revisionNumber,
    ),
    foreignKey({
      name: "message_revisions_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_revisions_editor_fkey",
      columns: [table.workspaceId, table.editedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const requests = pgTable(
  "requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    requesterParticipantId: uuid("requester_participant_id").notNull(),
    assigneeParticipantId: uuid("assignee_participant_id"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    input: jsonb("input").default({}).notNull(),
    requiresReview: boolean("requires_review").default(false).notNull(),
    status: text("status").default("requested").notNull(),
    awaiting: text("awaiting"),
    correlationId: uuid("correlation_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    transitionCount: integer("transition_count").default(0).notNull(),
    createIdempotencyKey: text("create_idempotency_key").notNull(),
    createPayloadHash: text("create_payload_hash").notNull(),
    batchPayloadHash: text("batch_payload_hash"),
    editHeld: boolean("edit_held").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    terminalAt: timestamp("terminal_at", { withTimezone: true }),
    claimable: boolean("claimable").default(false).notNull(),
    requiredCapabilities: text("required_capabilities")
      .array()
      .default([])
      .notNull(),
    claimLeaseToken: integer("claim_lease_token").default(0).notNull(),
    claimLeaseSeconds: integer("claim_lease_seconds").default(900).notNull(),
    claimLeaseExpiresAt: timestamp("claim_lease_expires_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    unique("requests_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("requests_workspace_conversation_id_key").on(
      table.workspaceId,
      table.conversationId,
      table.id,
    ),
    unique("requests_create_idempotency_key").on(
      table.workspaceId,
      table.conversationId,
      table.requesterParticipantId,
      table.createIdempotencyKey,
    ),
    foreignKey({
      name: "requests_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "requests_workspace_requester_fkey",
      columns: [table.workspaceId, table.requesterParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "requests_workspace_assignee_fkey",
      columns: [table.workspaceId, table.assigneeParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const requestResponses = pgTable(
  "request_responses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    requestId: uuid("request_id").notNull(),
    responderParticipantId: uuid("responder_participant_id").notNull(),
    attempt: integer("attempt").notNull(),
    text: text("text").notNull(),
    data: jsonb("data").default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("request_responses_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("request_responses_attempt_key").on(
      table.workspaceId,
      table.requestId,
      table.attempt,
    ),
    foreignKey({
      name: "request_responses_request_fkey",
      columns: [table.workspaceId, table.conversationId, table.requestId],
      foreignColumns: [
        requests.workspaceId,
        requests.conversationId,
        requests.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "request_responses_responder_fkey",
      columns: [table.workspaceId, table.responderParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const requestDependencies = pgTable(
  "request_dependencies",
  {
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    requestId: uuid("request_id").notNull(),
    dependsOnRequestId: uuid("depends_on_request_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.requestId, t.dependsOnRequestId] }),
    index("request_dependencies_unblock_idx").on(
      t.workspaceId,
      t.dependsOnRequestId,
    ),
    foreignKey({
      name: "request_dependencies_workspace_fkey",
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "request_dependencies_request_fkey",
      columns: [t.workspaceId, t.conversationId, t.requestId],
      foreignColumns: [
        requests.workspaceId,
        requests.conversationId,
        requests.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "request_dependencies_prerequisite_fkey",
      columns: [t.workspaceId, t.conversationId, t.dependsOnRequestId],
      foreignColumns: [
        requests.workspaceId,
        requests.conversationId,
        requests.id,
      ],
    }).onDelete("cascade"),
  ],
);

export const requestTransitions = pgTable(
  "request_transitions",
  {
    readyRequestIds: uuid("ready_request_ids").array(),
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    requestId: uuid("request_id").notNull(),
    seq: integer("seq").notNull(),
    action: text("action").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    awaitingAfter: text("awaiting_after"),
    actorKind: text("actor_kind").notNull(),
    actorParticipantId: uuid("actor_participant_id"),
    viaAdmin: boolean("via_admin").default(false).notNull(),
    expiryTrigger: text("expiry_trigger"),
    messageId: uuid("message_id"),
    responseId: uuid("response_id"),
    note: text("note"),
    idempotencyKey: text("idempotency_key"),
    payloadHash: text("payload_hash"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    leaseToken: integer("lease_token"),
  },
  (table) => [
    unique("request_transitions_seq_key").on(
      table.workspaceId,
      table.requestId,
      table.seq,
    ),
    uniqueIndex("request_transitions_actor_idempotency_key")
      .on(
        table.workspaceId,
        table.requestId,
        table.actorParticipantId,
        table.idempotencyKey,
      )
      .where(sql`idempotency_key is not null`),
    foreignKey({
      name: "request_transitions_request_fkey",
      columns: [table.workspaceId, table.conversationId, table.requestId],
      foreignColumns: [
        requests.workspaceId,
        requests.conversationId,
        requests.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "request_transitions_actor_fkey",
      columns: [table.workspaceId, table.actorParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "request_transitions_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "request_transitions_response_fkey",
      columns: [table.workspaceId, table.responseId],
      foreignColumns: [requestResponses.workspaceId, requestResponses.id],
    }).onDelete("cascade"),
  ],
);

export const artefacts = pgTable(
  "artefacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    requestId: uuid("request_id"),
    sourceMessageId: uuid("source_message_id"),
    createdByParticipantId: uuid("created_by_participant_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    latestVersionNumber: integer("latest_version_number").default(0).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByParticipantId: uuid("revoked_by_participant_id"),
    revokeReason: text("revoke_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    restrictedToParticipantId: uuid("restricted_to_participant_id"),
  },
  (table) => [
    unique("artefacts_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("artefacts_workspace_conversation_id_key").on(
      table.workspaceId,
      table.conversationId,
      table.id,
    ),
    index("artefacts_conversation_created_idx").on(
      table.workspaceId,
      table.conversationId,
      table.createdAt,
      table.id,
    ),
    index("artefacts_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    index("artefacts_request_idx")
      .on(table.workspaceId, table.requestId, table.createdAt, table.id)
      .where(sql`request_id is not null`),
    foreignKey({
      name: "artefacts_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "artefacts_workspace_request_fkey",
      columns: [table.workspaceId, table.conversationId, table.requestId],
      foreignColumns: [
        requests.workspaceId,
        requests.conversationId,
        requests.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "artefacts_workspace_source_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.sourceMessageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "artefacts_creator_fkey",
      columns: [table.workspaceId, table.createdByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "artefacts_revoker_fkey",
      columns: [table.workspaceId, table.revokedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "artefacts_restricted_participant_fkey",
      columns: [table.workspaceId, table.restrictedToParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const artefactVersions = pgTable(
  "artefact_versions",
  {
    purgeClaimedAt: timestamp("purge_claimed_at", { withTimezone: true }),
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    artefactId: uuid("artefact_id").notNull(),
    versionNumber: integer("version_number").notNull(),
    uploadedByParticipantId: uuid("uploaded_by_participant_id").notNull(),
    filename: text("filename").notNull(),
    declaredMimeType: text("declared_mime_type").notNull(),
    detectedMimeType: text("detected_mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "bigint" }).notNull(),
    sha256: text("sha256").notNull(),
    storageBucket: text("storage_bucket").notNull(),
    storageObjectKey: text("storage_object_key").notNull(),
    storageDeletedAt: timestamp("storage_deleted_at", { withTimezone: true }),
    scanStatus: text("scan_status").default("pending").notNull(),
    scanVerdict: text("scan_verdict"),
    scanEngine: text("scan_engine"),
    scanAttempt: integer("scan_attempt").default(0).notNull(),
    scanLeaseToken: uuid("scan_lease_token"),
    scanLeaseExpiresAt: timestamp("scan_lease_expires_at", {
      withTimezone: true,
    }),
    nextScanAt: timestamp("next_scan_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    scannedAt: timestamp("scanned_at", { withTimezone: true }),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByParticipantId: uuid("revoked_by_participant_id"),
    revokeReason: text("revoke_reason"),
    pictureWidth: integer("picture_width"),
    pictureHeight: integer("picture_height"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("artefact_versions_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("artefact_versions_number_key").on(
      table.workspaceId,
      table.artefactId,
      table.versionNumber,
    ),
    unique("artefact_versions_storage_object_key").on(
      table.storageBucket,
      table.storageObjectKey,
    ),
    unique("artefact_versions_idempotency_key").on(
      table.workspaceId,
      table.conversationId,
      table.uploadedByParticipantId,
      table.idempotencyKey,
    ),
    index("artefact_versions_artefact_ver_idx").on(
      table.workspaceId,
      table.artefactId,
      table.versionNumber,
    ),
    index("artefact_versions_due_scan_idx")
      .on(table.nextScanAt, table.id)
      .where(sql`scan_status = 'pending'`),
    index("artefact_versions_stale_scan_idx")
      .on(table.scanLeaseExpiresAt, table.id)
      .where(sql`scan_status = 'scanning'`),
    index("artefact_versions_quarantine_purge_idx")
      .on(table.scannedAt, table.id)
      .where(sql`scan_status = 'quarantined' and storage_deleted_at is null`),
    foreignKey({
      name: "artefact_versions_artefact_fkey",
      columns: [table.workspaceId, table.conversationId, table.artefactId],
      foreignColumns: [
        artefacts.workspaceId,
        artefacts.conversationId,
        artefacts.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "artefact_versions_uploader_fkey",
      columns: [table.workspaceId, table.uploadedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "artefact_versions_revoker_fkey",
      columns: [table.workspaceId, table.revokedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const handoffs = pgTable(
  "handoffs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    requestId: uuid("request_id"),
    senderParticipantId: uuid("sender_participant_id").notNull(),
    recipientParticipantId: uuid("recipient_participant_id").notNull(),
    status: text("status").default("open").notNull(),
    title: text("title").notNull(),
    objective: text("objective").notNull(),
    summary: text("summary").notNull(),
    expectedResult: text("expected_result").notNull(),
    decisions: jsonb("decisions")
      .default(sql`'[]'::jsonb`)
      .notNull(),
    constraints: jsonb("constraints")
      .default(sql`'[]'::jsonb`)
      .notNull(),
    openQuestions: jsonb("open_questions")
      .default(sql`'[]'::jsonb`)
      .notNull(),
    citations: jsonb("citations")
      .default(sql`'[]'::jsonb`)
      .notNull(),
    resultSummary: text("result_summary"),
    originMessageId: uuid("origin_message_id"),
    latestMessageId: uuid("latest_message_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("handoffs_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("handoffs_workspace_conversation_id_key").on(
      table.workspaceId,
      table.conversationId,
      table.id,
    ),
    unique("handoffs_sender_idempotency_key").on(
      table.workspaceId,
      table.conversationId,
      table.senderParticipantId,
      table.idempotencyKey,
    ),
    index("handoffs_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    index("handoffs_conversation_created_idx").on(
      table.workspaceId,
      table.conversationId,
      table.createdAt,
      table.id,
    ),
    index("handoffs_recipient_status_idx").on(
      table.workspaceId,
      table.recipientParticipantId,
      table.status,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: "handoffs_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoffs_workspace_request_fkey",
      columns: [table.workspaceId, table.conversationId, table.requestId],
      foreignColumns: [
        requests.workspaceId,
        requests.conversationId,
        requests.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoffs_sender_fkey",
      columns: [table.workspaceId, table.senderParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "handoffs_recipient_fkey",
      columns: [table.workspaceId, table.recipientParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "handoffs_origin_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.originMessageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoffs_latest_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.latestMessageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
  ],
);

export const handoffItems = pgTable(
  "handoff_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    handoffId: uuid("handoff_id").notNull(),
    position: integer("position").notNull(),
    itemKind: text("item_kind").notNull(),
    sourceConversationId: uuid("source_conversation_id").notNull(),
    messageId: uuid("message_id"),
    artefactId: uuid("artefact_id"),
    artefactVersionId: uuid("artefact_version_id"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("handoff_items_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("handoff_items_handoff_position_key").on(
      table.workspaceId,
      table.handoffId,
      table.position,
    ),
    uniqueIndex("handoff_items_handoff_message_key")
      .on(table.workspaceId, table.handoffId, table.messageId)
      .where(sql`message_id is not null`),
    uniqueIndex("handoff_items_handoff_artefact_version_key")
      .on(table.workspaceId, table.handoffId, table.artefactVersionId)
      .where(sql`artefact_version_id is not null`),
    foreignKey({
      name: "handoff_items_handoff_fkey",
      columns: [table.workspaceId, table.conversationId, table.handoffId],
      foreignColumns: [
        handoffs.workspaceId,
        handoffs.conversationId,
        handoffs.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_items_source_conversation_fkey",
      columns: [table.workspaceId, table.sourceConversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_items_message_fkey",
      columns: [table.workspaceId, table.sourceConversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_items_artefact_fkey",
      columns: [
        table.workspaceId,
        table.sourceConversationId,
        table.artefactId,
      ],
      foreignColumns: [
        artefacts.workspaceId,
        artefacts.conversationId,
        artefacts.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_items_artefact_version_fkey",
      columns: [table.workspaceId, table.artefactVersionId],
      foreignColumns: [artefactVersions.workspaceId, artefactVersions.id],
    }).onDelete("cascade"),
  ],
);

export const handoffTransitions = pgTable(
  "handoff_transitions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    handoffId: uuid("handoff_id").notNull(),
    actorParticipantId: uuid("actor_participant_id").notNull(),
    viaAdmin: boolean("via_admin").default(false).notNull(),
    action: text("action").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    note: text("note"),
    messageId: uuid("message_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("handoff_transitions_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("handoff_transitions_actor_idempotency_key").on(
      table.workspaceId,
      table.handoffId,
      table.actorParticipantId,
      table.idempotencyKey,
    ),
    index("handoff_transitions_handoff_created_idx").on(
      table.workspaceId,
      table.handoffId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: "handoff_transitions_handoff_fkey",
      columns: [table.workspaceId, table.conversationId, table.handoffId],
      foreignColumns: [
        handoffs.workspaceId,
        handoffs.conversationId,
        handoffs.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_transitions_actor_fkey",
      columns: [table.workspaceId, table.actorParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "handoff_transitions_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
  ],
);

export const handoffExports = pgTable(
  "handoff_exports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    handoffId: uuid("handoff_id").notNull(),
    requestedByParticipantId: uuid("requested_by_participant_id").notNull(),
    requestedByCredentialId: uuid("requested_by_credential_id"),
    requestedByConnectionId: uuid("requested_by_connection_id"),
    status: text("status").default("pending").notNull(),
    schemaVersion: text("schema_version").default("nech.handoff.v1").notNull(),
    artefactId: uuid("artefact_id"),
    artefactVersionId: uuid("artefact_version_id"),
    manifestSha256: text("manifest_sha256"),
    archiveSha256: text("archive_sha256"),
    archiveSizeBytes: bigint("archive_size_bytes", { mode: "bigint" }),
    redactedItemCount: integer("redacted_item_count").default(0).notNull(),
    errorReason: text("error_reason"),
    attempt: integer("attempt").default(0).notNull(),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    requesterCanReadMessages: boolean("requester_can_read_messages")
      .default(false)
      .notNull(),
    requesterCanReadArtefacts: boolean("requester_can_read_artefacts")
      .default(false)
      .notNull(),
    requesterCanReadMemories: boolean("requester_can_read_memories")
      .default(false)
      .notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("handoff_exports_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("handoff_exports_requester_idempotency_key").on(
      table.workspaceId,
      table.handoffId,
      table.requestedByParticipantId,
      table.idempotencyKey,
    ),
    index("handoff_exports_handoff_created_idx").on(
      table.workspaceId,
      table.handoffId,
      table.createdAt,
      table.id,
    ),
    index("handoff_exports_due_idx")
      .on(table.nextAttemptAt, table.id)
      .where(sql`status = 'pending'`),
    index("handoff_exports_stale_idx")
      .on(table.leaseExpiresAt, table.id)
      .where(sql`status = 'exporting'`),
    foreignKey({
      name: "handoff_exports_handoff_fkey",
      columns: [table.workspaceId, table.conversationId, table.handoffId],
      foreignColumns: [
        handoffs.workspaceId,
        handoffs.conversationId,
        handoffs.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_exports_requester_fkey",
      columns: [table.workspaceId, table.requestedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "handoff_exports_artefact_fkey",
      columns: [table.workspaceId, table.conversationId, table.artefactId],
      foreignColumns: [
        artefacts.workspaceId,
        artefacts.conversationId,
        artefacts.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_exports_artefact_version_fkey",
      columns: [table.workspaceId, table.artefactVersionId],
      foreignColumns: [artefactVersions.workspaceId, artefactVersions.id],
    }).onDelete("cascade"),
  ],
);

export const knowledgeRequests = pgTable(
  "knowledge_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    requesterParticipantId: uuid("requester_participant_id").notNull(),
    recipientParticipantId: uuid("recipient_participant_id").notNull(),
    question: text("question").notNull(),
    purpose: text("purpose").notNull(),
    domains: text("domains").array().default([]).notNull(),
    sourcesRequested: boolean("sources_requested").default(false).notNull(),
    followUpAllowed: boolean("follow_up_allowed").default(true).notNull(),
    persistencePreference: text("persistence_preference")
      .default("thread")
      .notNull(),
    status: text("status").default("open").notNull(),
    expiryTrigger: text("expiry_trigger"),
    originMessageId: uuid("origin_message_id"),
    correlationId: uuid("correlation_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    terminalAt: timestamp("terminal_at", { withTimezone: true }),
    createIdempotencyKey: text("create_idempotency_key").notNull(),
    createPayloadHash: text("create_payload_hash").notNull(),
    waitingForPersonSince: timestamp("waiting_for_person_since", {
      withTimezone: true,
    }),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("knowledge_requests_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("knowledge_requests_workspace_conversation_id_key").on(
      table.workspaceId,
      table.conversationId,
      table.id,
    ),
    unique("knowledge_requests_workspace_id_recipient_key").on(
      table.workspaceId,
      table.id,
      table.recipientParticipantId,
    ),
    unique("knowledge_requests_create_idempotency_key").on(
      table.workspaceId,
      table.conversationId,
      table.requesterParticipantId,
      table.createIdempotencyKey,
    ),
    index("knowledge_requests_recipient_status_idx").on(
      table.workspaceId,
      table.recipientParticipantId,
      table.status,
      table.createdAt,
      table.id,
    ),
    index("knowledge_requests_requester_status_idx").on(
      table.workspaceId,
      table.requesterParticipantId,
      table.status,
      table.createdAt,
      table.id,
    ),
    index("knowledge_requests_conversation_created_idx").on(
      table.workspaceId,
      table.conversationId,
      table.createdAt,
      table.id,
    ),
    index("knowledge_requests_due_idx")
      .on(table.expiresAt, table.id)
      .where(sql`status = 'open'`),
    foreignKey({
      name: "knowledge_requests_workspace_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "knowledge_requests_requester_fkey",
      columns: [table.workspaceId, table.requesterParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "knowledge_requests_recipient_fkey",
      columns: [table.workspaceId, table.recipientParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "knowledge_requests_origin_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.originMessageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
  ],
);

export const knowledgeResponses = pgTable(
  "knowledge_responses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    knowledgeRequestId: uuid("knowledge_request_id").notNull(),
    responderParticipantId: uuid("responder_participant_id").notNull(),
    outcome: text("outcome").notNull(),
    answer: text("answer"),
    note: text("note"),
    sources: jsonb("sources")
      .default(sql`'[]'::jsonb`)
      .notNull(),
    uncertainties: text("uncertainties").array().default([]).notNull(),
    asOfAt: timestamp("as_of_at", { withTimezone: true }),
    messageId: uuid("message_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    decidedByParticipantId: uuid("decided_by_participant_id"),
    personDecision: text("person_decision"),
  },
  (table) => [
    unique("knowledge_responses_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("knowledge_responses_request_key").on(
      table.workspaceId,
      table.knowledgeRequestId,
    ),
    foreignKey({
      name: "knowledge_responses_request_fkey",
      columns: [
        table.workspaceId,
        table.conversationId,
        table.knowledgeRequestId,
      ],
      foreignColumns: [
        knowledgeRequests.workspaceId,
        knowledgeRequests.conversationId,
        knowledgeRequests.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "knowledge_responses_responder_fkey",
      columns: [
        table.workspaceId,
        table.knowledgeRequestId,
        table.responderParticipantId,
      ],
      foreignColumns: [
        knowledgeRequests.workspaceId,
        knowledgeRequests.id,
        knowledgeRequests.recipientParticipantId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "knowledge_responses_participant_fkey",
      columns: [table.workspaceId, table.responderParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "knowledge_responses_decider_fkey",
      columns: [table.workspaceId, table.decidedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }),
    foreignKey({
      name: "knowledge_responses_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
  ],
);

export const memoryRecords = pgTable(
  "memory_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    scope: text("scope").notNull(),
    conversationId: uuid("conversation_id"),
    ownerParticipantId: uuid("owner_participant_id"),
    anchorId: uuid("anchor_id").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    origin: text("origin").default("direct").notNull(),
    currentVersion: integer("current_version").default(1).notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    body: text("body"),
    tags: text("tags").array().default([]).notNull(),
    knowledgeDomains: text("knowledge_domains").array().default([]).notNull(),
    replacesMemoryId: uuid("replaces_memory_id"),
    supersededByMemoryId: uuid("superseded_by_memory_id"),
    confirmedByParticipantId: uuid("confirmed_by_participant_id"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    searchVector: tsvector("search_vector")
      .default(sql`''::tsvector`)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    terminalAt: timestamp("terminal_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    answerMessageId: uuid("answer_message_id"),
    standsOnMessageIds: uuid("stands_on_message_ids").array(),
    answerKey: text("answer_key"),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("memory_records_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("memory_records_anchor_key").on(
      table.workspaceId,
      table.id,
      table.scope,
      table.anchorId,
    ),
    unique("memory_records_anchor_kind_key").on(
      table.workspaceId,
      table.id,
      table.scope,
      table.anchorId,
      table.kind,
    ),
    foreignKey({
      name: "memory_records_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "memory_records_owner_fkey",
      columns: [table.workspaceId, table.ownerParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "memory_records_confirmed_by_fkey",
      columns: [table.workspaceId, table.confirmedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "memory_records_answer_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.answerMessageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }),
    foreignKey({
      name: "memory_records_replaces_fkey",
      columns: [
        table.workspaceId,
        table.replacesMemoryId,
        table.scope,
        table.anchorId,
        table.kind,
      ],
      foreignColumns: [
        table.workspaceId,
        table.id,
        table.scope,
        table.anchorId,
        table.kind,
      ],
    }),
    foreignKey({
      name: "memory_records_superseded_by_fkey",
      columns: [
        table.workspaceId,
        table.supersededByMemoryId,
        table.scope,
        table.anchorId,
        table.kind,
      ],
      foreignColumns: [
        table.workspaceId,
        table.id,
        table.scope,
        table.anchorId,
        table.kind,
      ],
    }),
  ],
);

export const memoryVersions = pgTable(
  "memory_versions",
  {
    workspaceId: uuid("workspace_id").notNull(),
    memoryId: uuid("memory_id").notNull(),
    scope: text("scope").notNull(),
    anchorId: uuid("anchor_id").notNull(),
    kind: text("kind").notNull(),
    version: integer("version").notNull(),
    fromStatus: text("from_status"),
    action: text("action").notNull(),
    status: text("status").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    body: text("body"),
    tags: text("tags").array().default([]).notNull(),
    knowledgeDomains: text("knowledge_domains").array().default([]).notNull(),
    sources: jsonb("sources")
      .default(sql`'[]'::jsonb`)
      .notNull(),
    confirmedByParticipantId: uuid("confirmed_by_participant_id"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    authorParticipantId: uuid("author_participant_id").notNull(),
    authorKind: text("author_kind").notNull(),
    changeReason: text("change_reason"),
    relatedMemoryId: uuid("related_memory_id"),
    idempotencyKey: text("idempotency_key"),
    payloadHash: text("payload_hash"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    primaryKey({
      name: "memory_versions_pkey",
      columns: [table.workspaceId, table.memoryId, table.version],
    }),
    unique("memory_versions_action_key").on(
      table.workspaceId,
      table.memoryId,
      table.version,
      table.action,
    ),
    unique("memory_versions_author_idempotency_key").on(
      table.workspaceId,
      table.authorParticipantId,
      table.idempotencyKey,
    ),
    foreignKey({
      name: "memory_versions_memory_fkey",
      columns: [
        table.workspaceId,
        table.memoryId,
        table.scope,
        table.anchorId,
        table.kind,
      ],
      foreignColumns: [
        memoryRecords.workspaceId,
        memoryRecords.id,
        memoryRecords.scope,
        memoryRecords.anchorId,
        memoryRecords.kind,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "memory_versions_related_fkey",
      columns: [
        table.workspaceId,
        table.relatedMemoryId,
        table.scope,
        table.anchorId,
        table.kind,
      ],
      foreignColumns: [
        memoryRecords.workspaceId,
        memoryRecords.id,
        memoryRecords.scope,
        memoryRecords.anchorId,
        memoryRecords.kind,
      ],
    }),
    foreignKey({
      name: "memory_versions_author_fkey",
      columns: [table.workspaceId, table.authorParticipantId, table.authorKind],
      foreignColumns: [
        participants.workspaceId,
        participants.id,
        participants.kind,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "memory_versions_confirmed_by_fkey",
      columns: [table.workspaceId, table.confirmedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const memoryConflicts = pgTable(
  "memory_conflicts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    memoryId: uuid("memory_id").notNull(),
    scope: text("scope").notNull(),
    anchorId: uuid("anchor_id").notNull(),
    kind: text("kind").notNull(),
    conflictingMemoryId: uuid("conflicting_memory_id"),
    reason: text("reason").notNull(),
    claim: text("claim"),
    status: text("status").default("open").notNull(),
    openedVersion: integer("opened_version").notNull(),
    openedAction: text("opened_action").default("dispute").notNull(),
    raisedByParticipantId: uuid("raised_by_participant_id").notNull(),
    resolutionVersion: integer("resolution_version"),
    resolutionAction: text("resolution_action"),
    resolvedByParticipantId: uuid("resolved_by_participant_id"),
    resolutionNote: text("resolution_note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("memory_conflicts_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    uniqueIndex("memory_conflicts_one_open_key")
      .on(table.workspaceId, table.memoryId)
      .where(sql`status = 'open'`),
    foreignKey({
      name: "memory_conflicts_memory_fkey",
      columns: [
        table.workspaceId,
        table.memoryId,
        table.scope,
        table.anchorId,
        table.kind,
      ],
      foreignColumns: [
        memoryRecords.workspaceId,
        memoryRecords.id,
        memoryRecords.scope,
        memoryRecords.anchorId,
        memoryRecords.kind,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "memory_conflicts_conflicting_fkey",
      columns: [
        table.workspaceId,
        table.conflictingMemoryId,
        table.scope,
        table.anchorId,
        table.kind,
      ],
      foreignColumns: [
        memoryRecords.workspaceId,
        memoryRecords.id,
        memoryRecords.scope,
        memoryRecords.anchorId,
        memoryRecords.kind,
      ],
    }),
    foreignKey({
      name: "memory_conflicts_opened_version_fkey",
      columns: [
        table.workspaceId,
        table.memoryId,
        table.openedVersion,
        table.openedAction,
      ],
      foreignColumns: [
        memoryVersions.workspaceId,
        memoryVersions.memoryId,
        memoryVersions.version,
        memoryVersions.action,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "memory_conflicts_resolution_version_fkey",
      columns: [
        table.workspaceId,
        table.memoryId,
        table.resolutionVersion,
        table.resolutionAction,
      ],
      foreignColumns: [
        memoryVersions.workspaceId,
        memoryVersions.memoryId,
        memoryVersions.version,
        memoryVersions.action,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "memory_conflicts_raised_by_fkey",
      columns: [table.workspaceId, table.raisedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "memory_conflicts_resolved_by_fkey",
      columns: [table.workspaceId, table.resolvedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const handoffMemories = pgTable(
  "handoff_memories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    handoffId: uuid("handoff_id").notNull(),
    position: integer("position").notNull(),
    memoryId: uuid("memory_id").notNull(),
    memoryScope: text("memory_scope").notNull(),
    memoryAnchorId: uuid("memory_anchor_id").notNull(),
    pinnedVersion: integer("pinned_version").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("handoff_memories_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("handoff_memories_handoff_position_key").on(
      table.workspaceId,
      table.handoffId,
      table.position,
    ),
    unique("handoff_memories_handoff_memory_key").on(
      table.workspaceId,
      table.handoffId,
      table.memoryId,
    ),
    foreignKey({
      name: "handoff_memories_handoff_fkey",
      columns: [table.workspaceId, table.conversationId, table.handoffId],
      foreignColumns: [
        handoffs.workspaceId,
        handoffs.conversationId,
        handoffs.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_memories_memory_fkey",
      columns: [
        table.workspaceId,
        table.memoryId,
        table.memoryScope,
        table.memoryAnchorId,
      ],
      foreignColumns: [
        memoryRecords.workspaceId,
        memoryRecords.id,
        memoryRecords.scope,
        memoryRecords.anchorId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "handoff_memories_version_fkey",
      columns: [table.workspaceId, table.memoryId, table.pinnedVersion],
      foreignColumns: [
        memoryVersions.workspaceId,
        memoryVersions.memoryId,
        memoryVersions.version,
      ],
    }).onDelete("cascade"),
  ],
);

export const policies = pgTable(
  "policies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    scope: text("scope").notNull(),
    conversationId: uuid("conversation_id"),
    participantId: uuid("participant_id"),
    requestId: uuid("request_id"),
    version: integer("version").default(1).notNull(),
    wakeMode: text("wake_mode"),
    maxHopDepth: smallint("max_hop_depth"),
    maxWorkflowMessages: smallint("max_workflow_messages"),
    burstPerMinute: smallint("burst_per_minute"),
    wakeRatePerMinute: smallint("wake_rate_per_minute"),
    quietStartMinute: smallint("quiet_start_minute"),
    quietEndMinute: smallint("quiet_end_minute"),
    paused: boolean("paused").default(false).notNull(),
    blockedActions: text("blocked_actions").array().default([]).notNull(),
    approvalRequiredActions: text("approval_required_actions")
      .array()
      .default([])
      .notNull(),
    maxApprovalTtlSeconds: integer("max_approval_ttl_seconds"),
    updatedByParticipantId: uuid("updated_by_participant_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "policies_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "policies_channel_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [channels.workspaceId, channels.conversationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "policies_participant_fkey",
      columns: [table.workspaceId, table.participantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "policies_request_fkey",
      columns: [table.workspaceId, table.requestId],
      foreignColumns: [requests.workspaceId, requests.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "policies_updated_by_fkey",
      columns: [table.workspaceId, table.updatedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    uniqueIndex("policies_workspace_key")
      .on(table.workspaceId)
      .where(sql`scope = 'workspace'`),
    uniqueIndex("policies_channel_key")
      .on(table.workspaceId, table.conversationId)
      .where(sql`scope = 'channel'`),
    uniqueIndex("policies_participant_key")
      .on(table.workspaceId, table.participantId)
      .where(sql`scope = 'participant'`),
    uniqueIndex("policies_request_key")
      .on(table.workspaceId, table.requestId)
      .where(sql`scope = 'request'`),
  ],
);

export const approvals = pgTable(
  "approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    requesterParticipantId: uuid("requester_participant_id").notNull(),
    requiredApproverParticipantId: uuid(
      "required_approver_participant_id",
    ).notNull(),
    action: text("action").notNull(),
    parameters: jsonb("parameters").notNull(),
    parametersSha256: text("parameters_sha256").notNull(),
    artefactVersionId: uuid("artefact_version_id"),
    artefactSha256: text("artefact_sha256"),
    requestId: uuid("request_id"),
    handoffId: uuid("handoff_id"),
    reason: text("reason").notNull(),
    consequences: text("consequences").notNull(),
    status: text("status").default("pending").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    terminalAt: timestamp("terminal_at", { withTimezone: true }),
    createIdempotencyKey: text("create_idempotency_key").notNull(),
    createPayloadHash: text("create_payload_hash").notNull(),
    consumeIdempotencyKey: text("consume_idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("approvals_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("approvals_workspace_conversation_id_key").on(
      table.workspaceId,
      table.conversationId,
      table.id,
    ),
    unique("approvals_create_key").on(
      table.workspaceId,
      table.conversationId,
      table.requesterParticipantId,
      table.createIdempotencyKey,
    ),
    foreignKey({
      name: "approvals_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "approvals_requester_fkey",
      columns: [table.workspaceId, table.requesterParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "approvals_approver_fkey",
      columns: [table.workspaceId, table.requiredApproverParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "approvals_version_fkey",
      columns: [table.workspaceId, table.artefactVersionId],
      foreignColumns: [artefactVersions.workspaceId, artefactVersions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "approvals_request_fkey",
      columns: [table.workspaceId, table.conversationId, table.requestId],
      foreignColumns: [
        requests.workspaceId,
        requests.conversationId,
        requests.id,
      ],
    }).onDelete("no action"),
    foreignKey({
      name: "approvals_handoff_fkey",
      columns: [table.workspaceId, table.conversationId, table.handoffId],
      foreignColumns: [
        handoffs.workspaceId,
        handoffs.conversationId,
        handoffs.id,
      ],
    }).onDelete("no action"),
    index("approvals_due_idx")
      .on(table.expiresAt, table.id)
      .where(sql`status in ('pending','clarification_requested','approved')`),
  ],
);

export const approvalDecisions = pgTable(
  "approval_decisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    approvalId: uuid("approval_id").notNull(),
    seq: integer("seq").notNull(),
    decision: text("decision").notNull(),
    decidedByParticipantId: uuid("decided_by_participant_id").notNull(),
    note: text("note"),
    messageId: uuid("message_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("approval_decisions_seq_key").on(
      table.workspaceId,
      table.approvalId,
      table.seq,
    ),
    unique("approval_decisions_idempotency_key").on(
      table.workspaceId,
      table.approvalId,
      table.idempotencyKey,
    ),
    foreignKey({
      name: "approval_decisions_approval_fkey",
      columns: [table.workspaceId, table.approvalId],
      foreignColumns: [approvals.workspaceId, approvals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "approval_decisions_message_fkey",
      columns: [table.workspaceId, table.messageId],
      foreignColumns: [messages.workspaceId, messages.id],
    }).onDelete("no action"),
    foreignKey({
      name: "approval_decisions_decider_fkey",
      columns: [table.workspaceId, table.decidedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const adapters = pgTable(
  "adapters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    kind: text("kind").notNull(),
    status: text("status").default("active").notNull(),
    displayName: text("display_name").notNull(),
    emailFrom: text("email_from"),
    emailReplyDomain: text("email_reply_domain"),
    telegramBotUsername: text("telegram_bot_username"),
    version: integer("version").default(1).notNull(),
    createdByParticipantId: uuid("created_by_participant_id").notNull(),
    updatedByParticipantId: uuid("updated_by_participant_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("adapters_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "adapters_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapters_created_by_fkey",
      columns: [table.workspaceId, table.createdByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "adapters_updated_by_fkey",
      columns: [table.workspaceId, table.updatedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    uniqueIndex("adapters_active_kind_key")
      .on(table.workspaceId, table.kind)
      .where(sql`status = 'active'`),
  ],
);

export const adapterBindings = pgTable(
  "adapter_bindings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    adapterId: uuid("adapter_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    kind: text("kind").notNull(),
    emailAddress: text("email_address"),
    telegramUserId: bigint("telegram_user_id", { mode: "bigint" }),
    telegramChatId: bigint("telegram_chat_id", { mode: "bigint" }),
    notificationsEnabled: boolean("notifications_enabled")
      .default(true)
      .notNull(),
    status: text("status").default("active").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByParticipantId: uuid("revoked_by_participant_id"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("adapter_bindings_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    foreignKey({
      name: "adapter_bindings_adapter_fkey",
      columns: [table.workspaceId, table.adapterId],
      foreignColumns: [adapters.workspaceId, adapters.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapter_bindings_participant_fkey",
      columns: [table.workspaceId, table.participantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapter_bindings_revoked_by_fkey",
      columns: [table.workspaceId, table.revokedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    uniqueIndex("adapter_bindings_active_email_key")
      .on(table.adapterId, table.emailAddress)
      .where(sql`status = 'active'`),
    uniqueIndex("adapter_bindings_active_telegram_key")
      .on(table.adapterId, table.telegramUserId)
      .where(sql`status = 'active'`),
    uniqueIndex("adapter_bindings_active_participant_key")
      .on(table.adapterId, table.participantId)
      .where(sql`status = 'active'`),
    index("adapter_bindings_participant_idx")
      .on(table.workspaceId, table.participantId)
      .where(sql`status = 'active'`),
  ],
);

export const adapterDeliveries = pgTable(
  "adapter_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    adapterId: uuid("adapter_id").notNull(),
    bindingId: uuid("binding_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    outboxId: uuid("outbox_id").notNull(),
    approvalId: uuid("approval_id"),
    purpose: text("purpose").notNull(),
    status: text("status").default("pending").notNull(),
    attempt: integer("attempt").default(0).notNull(),
    leaseToken: bigint("lease_token", { mode: "bigint" }).default(0n).notNull(),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", {
      withTimezone: true,
    }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastFailureCode: text("last_failure_code"),
    deadLetterReason: text("dead_letter_reason"),
    providerMessageId: text("provider_message_id"),
    providerChatId: bigint("provider_chat_id", { mode: "bigint" }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    frozenEmailBody: text("frozen_email_body"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("adapter_deliveries_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("adapter_deliveries_binding_message_key").on(
      table.workspaceId,
      table.bindingId,
      table.messageId,
    ),
    foreignKey({
      name: "adapter_deliveries_adapter_fkey",
      columns: [table.workspaceId, table.adapterId],
      foreignColumns: [adapters.workspaceId, adapters.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapter_deliveries_binding_fkey",
      columns: [table.workspaceId, table.bindingId],
      foreignColumns: [adapterBindings.workspaceId, adapterBindings.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapter_deliveries_participant_fkey",
      columns: [table.workspaceId, table.participantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapter_deliveries_conversation_fkey",
      columns: [table.workspaceId, table.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapter_deliveries_message_fkey",
      columns: [table.workspaceId, table.conversationId, table.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapter_deliveries_outbox_fkey",
      columns: [table.workspaceId, table.outboxId, table.messageId],
      foreignColumns: [
        outboxEvents.workspaceId,
        outboxEvents.id,
        outboxEvents.messageId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "adapter_deliveries_approval_fkey",
      columns: [table.workspaceId, table.conversationId, table.approvalId],
      foreignColumns: [
        approvals.workspaceId,
        approvals.conversationId,
        approvals.id,
      ],
    }).onDelete("cascade"),
    uniqueIndex("adapter_deliveries_provider_message_key")
      .on(table.adapterId, table.providerChatId, table.providerMessageId)
      .where(sql`provider_message_id is not null`),
    index("adapter_deliveries_due_idx")
      .on(table.nextAttemptAt)
      .where(sql`status = 'pending'`),
    index("adapter_deliveries_lease_idx")
      .on(table.leaseExpiresAt)
      .where(sql`status = 'leased'`),
  ],
);

export const billingSubscriptions = pgTable(
  "billing_subscriptions",
  {
    workspaceId: uuid("workspace_id").primaryKey(),
    plan: text("plan").default("beta").notNull(),
    status: text("status").default("beta_active").notNull(),
    seats: integer("seats").default(1).notNull(),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    stripeSubscriptionCreated: timestamp("stripe_subscription_created", {
      withTimezone: true,
    }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    graceEndsAt: timestamp("grace_ends_at", { withTimezone: true }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    expiredAt: timestamp("expired_at", { withTimezone: true }),
    lastEventCreated: timestamp("last_event_created", { withTimezone: true }),
    lastEventId: text("last_event_id"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "billing_subscriptions_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    uniqueIndex("billing_subscriptions_customer_key")
      .on(table.stripeCustomerId)
      .where(sql`stripe_customer_id IS NOT NULL`),
    uniqueIndex("billing_subscriptions_subscription_key")
      .on(table.stripeSubscriptionId)
      .where(sql`stripe_subscription_id IS NOT NULL`),
    index("billing_subscriptions_trial_due_idx")
      .on(table.trialEndsAt)
      .where(sql`status = 'trialing'`),
    index("billing_subscriptions_grace_due_idx")
      .on(table.graceEndsAt)
      .where(sql`status = 'past_due'`),
  ],
);

export const usageLimits = pgTable(
  "usage_limits",
  {
    workspaceId: uuid("workspace_id").primaryKey(),
    plan: text("plan").notNull(),
    maxContacts: integer("max_contacts").notNull(),
    maxLiveInvitations: integer("max_live_invitations").notNull(),
    maxStorageBytes: bigint("max_storage_bytes", { mode: "bigint" }).notNull(),
    maxMonthlyMessages: integer("max_monthly_messages").notNull(),
    maxActiveAgents: integer("max_active_agents").notNull(),
    maxMonthlyAiTokens: bigint("max_monthly_ai_tokens", {
      mode: "bigint",
    }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "usage_limits_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
  ],
);

export const usageCounters = pgTable(
  "usage_counters",
  {
    workspaceId: uuid("workspace_id").notNull(),
    periodStart: date("period_start", { mode: "string" }).notNull(),
    messagesCount: bigint("messages_count", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    aiTokens: bigint("ai_tokens", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    operatorMessages: bigint("operator_messages", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    operatorAiTokens: bigint("operator_ai_tokens", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    primaryKey({
      name: "usage_counters_pkey",
      columns: [table.workspaceId, table.periodStart],
    }),
    foreignKey({
      name: "usage_counters_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
  ],
);

export const usageStorage = pgTable(
  "usage_storage",
  {
    workspaceId: uuid("workspace_id").primaryKey(),
    usedBytes: bigint("used_bytes", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "usage_storage_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
  ],
);

export type BillingSubscriptionRow = typeof billingSubscriptions.$inferSelect;
export type UsageLimitsRow = typeof usageLimits.$inferSelect;
export type UsageCountersRow = typeof usageCounters.$inferSelect;
export type UsageStorageRow = typeof usageStorage.$inferSelect;

export const workspaceRetentionSettings = pgTable(
  "workspace_retention_settings",
  {
    workspaceId: uuid("workspace_id").notNull().primaryKey(),
    revokedBlobRetentionDays: integer("revoked_blob_retention_days")
      .notNull()
      .default(30),
    deletedMessageRetentionDays: integer("deleted_message_retention_days")
      .notNull()
      .default(30),
    aiUsageRetentionDays: integer("ai_usage_retention_days")
      .notNull()
      .default(90),
    auditRetentionDays: integer("audit_retention_days").notNull().default(365),
    updatedByParticipantId: uuid("updated_by_participant_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "workspace_retention_settings_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_retention_settings_updater_fkey",
      columns: [table.workspaceId, table.updatedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
  ],
);

export const workspaceExports = pgTable(
  "workspace_exports",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    requestedByParticipantId: uuid("requested_by_participant_id").notNull(),
    status: text("status").notNull().default("pending"),
    idempotencyKey: text("idempotency_key").notNull(),
    leaseToken: integer("lease_token").notNull().default(0),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    attempt: integer("attempt").notNull().default(0),
    storageBucket: text("storage_bucket"),
    storageObjectKey: text("storage_object_key"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    sha256: text("sha256"),
    manifestSha256: text("manifest_sha256"),
    binaryBytes: bigint("binary_bytes", { mode: "number" })
      .notNull()
      .default(0),
    binariesTruncated: boolean("binaries_truncated").notNull().default(false),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    blobDeletedAt: timestamp("blob_deleted_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "workspace_exports_workspace_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_exports_requester_fkey",
      columns: [table.workspaceId, table.requestedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    unique("workspace_exports_workspace_id_id_key").on(
      table.workspaceId,
      table.id,
    ),
    unique("workspace_exports_idempotency_key").on(
      table.workspaceId,
      table.requestedByParticipantId,
      table.idempotencyKey,
    ),
    uniqueIndex("workspace_exports_one_live_key")
      .on(table.workspaceId)
      .where(sql`status in ('pending', 'exporting')`),
  ],
);

export const channelSyncs = pgTable(
  "channel_syncs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    provider: text("provider").notNull(),
    displayName: text("display_name").notNull(),
    targetRef: text("target_ref").notNull(),
    team: boolean("team").notNull().default(false),
    direction: text("direction").notNull().default("two_way"),
    aiSyncMode: text("ai_sync_mode").notNull().default("hold"),
    status: text("status").notNull().default("active"),
    createdByParticipantId: uuid("created_by_participant_id").notNull(),
    updatedByParticipantId: uuid("updated_by_participant_id").notNull(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.workspaceId, t.id),
    unique().on(t.workspaceId, t.conversationId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.conversationId],
      foreignColumns: [channels.workspaceId, channels.conversationId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.createdByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.workspaceId, t.updatedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    uniqueIndex("channel_syncs_target_key")
      .on(t.workspaceId, t.conversationId, t.provider, t.targetRef)
      .where(sql`status <> 'disabled'`),
  ],
);
export const channelSyncThreadLinks = pgTable(
  "channel_sync_thread_links",
  {
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    syncId: uuid("sync_id").notNull(),
    threadRootMessageId: uuid("thread_root_message_id").notNull(),
    externalThreadId: text("external_thread_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.syncId, t.threadRootMessageId] }),
    unique().on(t.workspaceId, t.syncId, t.externalThreadId),
    foreignKey({
      columns: [t.workspaceId, t.conversationId, t.syncId],
      foreignColumns: [
        channelSyncs.workspaceId,
        channelSyncs.conversationId,
        channelSyncs.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.conversationId, t.threadRootMessageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
  ],
);
export const channelSyncDeliveries = pgTable(
  "channel_sync_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    syncId: uuid("sync_id").notNull(),
    messageId: uuid("message_id").notNull(),
    senderParticipantId: uuid("sender_participant_id").notNull(),
    status: text("status").notNull(),
    attempt: integer("attempt").notNull().default(0),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '7 days'`),
    approvedByParticipantId: uuid("approved_by_participant_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectedByParticipantId: uuid("rejected_by_participant_id"),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    providerMessageId: text("provider_message_id"),
    lastFailureCode: text("last_failure_code"),
    deadLetterReason: text("dead_letter_reason"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.workspaceId, t.syncId, t.messageId),
    foreignKey({
      columns: [t.workspaceId, t.conversationId, t.syncId],
      foreignColumns: [
        channelSyncs.workspaceId,
        channelSyncs.conversationId,
        channelSyncs.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.conversationId, t.messageId],
      foreignColumns: [
        messages.workspaceId,
        messages.conversationId,
        messages.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.senderParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.workspaceId, t.approvedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.workspaceId, t.rejectedByParticipantId],
      foreignColumns: [participants.workspaceId, participants.id],
    }).onDelete("restrict"),
    index("channel_sync_due_idx")
      .on(t.nextAttemptAt, t.id)
      .where(sql`status='pending'`),
    index("channel_sync_waiting_idx").on(t.workspaceId, t.status, t.createdAt),
  ],
);
export const publicSchema = {
  channelSyncs,
  channelSyncThreadLinks,
  channelSyncDeliveries,
  workspaceExports,
  workspaceRetentionSettings,
  billingSubscriptions,
  usageLimits,
  usageCounters,
  usageStorage,
  adapters,
  adapterBindings,
  adapterDeliveries,
  policies,
  approvals,
  approvalDecisions,
  invitations,
  workspaces,
  participants,
  connections,
  contacts,
  conversations,
  channels,
  conversationMembers,
  messages,
  messageReactions,
  scheduledMessages,
  threadInboxPreferences,
  threadLabels,
  messageMentions,
  messageRevisions,
  inboxItems,
  outboxEvents,
  deliveries,
  auditEvents,
  workspaceInvites,
  channelInstructionVersions,
  requests,
  requestResponses,
  requestTransitions,
  requestDependencies,
  artefacts,
  artefactVersions,
  handoffs,
  handoffItems,
  handoffTransitions,
  handoffExports,
  knowledgeRequests,
  knowledgeResponses,
  memoryRecords,
  memoryVersions,
  memoryConflicts,
  handoffMemories,
} as const;

export type PolicyRow = typeof policies.$inferSelect;
export type ApprovalRow = typeof approvals.$inferSelect;
export type ApprovalDecisionRow = typeof approvalDecisions.$inferSelect;
export type AdapterRow = typeof adapters.$inferSelect;
export type AdapterBindingRow = typeof adapterBindings.$inferSelect;
export type AdapterDeliveryRow = typeof adapterDeliveries.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type Participant = typeof participants.$inferSelect;
export type Connection = typeof connections.$inferSelect;
export type InvitationRow = typeof invitations.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type Channel = typeof channels.$inferSelect;
export type ConversationMember = typeof conversationMembers.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type MessageMentionRow = typeof messageMentions.$inferSelect;
export type MessageRevisionRow = typeof messageRevisions.$inferSelect;
export type InboxItem = typeof inboxItems.$inferSelect;
export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type DeliveryRow = typeof deliveries.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type WorkspaceInviteRow = typeof workspaceInvites.$inferSelect;
export type ChannelInstructionVersionRow =
  typeof channelInstructionVersions.$inferSelect;
export type RequestRow = typeof requests.$inferSelect;
export type RequestResponseRow = typeof requestResponses.$inferSelect;
export type RequestTransitionRow = typeof requestTransitions.$inferSelect;
export type ArtefactRow = typeof artefacts.$inferSelect;
export type ArtefactVersionRow = typeof artefactVersions.$inferSelect;
export type HandoffRow = typeof handoffs.$inferSelect;
export type HandoffItemRow = typeof handoffItems.$inferSelect;
export type HandoffTransitionRow = typeof handoffTransitions.$inferSelect;
export type HandoffExportRow = typeof handoffExports.$inferSelect;
export type KnowledgeRequestRow = typeof knowledgeRequests.$inferSelect;
export type KnowledgeResponseRow = typeof knowledgeResponses.$inferSelect;
