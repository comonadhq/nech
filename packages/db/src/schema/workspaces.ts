import {
  bigint,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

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
  },
  (table) => [
    unique("participants_workspace_id_id_key").on(table.workspaceId, table.id),
  ],
);

export const connections = pgTable(
  "connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    transport: text("transport").notNull(),
    provider: text("provider").notNull(),
    status: text("status").default("active").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("connections_workspace_id_id_key").on(table.workspaceId, table.id),
  ],
);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    participantId: uuid("participant_id").notNull(),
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
    unique("contacts_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("contacts_workspace_participant_key").on(
      table.workspaceId,
      table.participantId,
    ),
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
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("conversations_workspace_id_id_key").on(table.workspaceId, table.id),
  ],
);

export const channels = pgTable(
  "channels",
  {
    conversationId: uuid("conversation_id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    purpose: text("purpose").default("").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("channels_workspace_slug_key").on(table.workspaceId, table.slug),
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
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    senderParticipantId: uuid("sender_participant_id").notNull(),
    sequence: bigint("sequence", { mode: "bigint" }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    blocks: jsonb("blocks").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("messages_workspace_id_id_key").on(table.workspaceId, table.id),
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
  ],
);

export const deliveries = pgTable("deliveries", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  outboxId: uuid("outbox_id").notNull(),
  messageId: uuid("message_id").notNull(),
  recipientParticipantId: uuid("recipient_participant_id").notNull(),
  status: text("status").default("queued").notNull(),
  attempt: integer("attempt").default(1).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const auditEvents = pgTable("audit_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  actorParticipantId: uuid("actor_participant_id").notNull(),
  eventType: text("event_type").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(),
  metadata: jsonb("metadata").default({}).notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const publicSchema = {
  workspaces,
  participants,
  connections,
  contacts,
  conversations,
  channels,
  conversationMembers,
  messages,
  inboxItems,
  outboxEvents,
  deliveries,
  auditEvents,
} as const;

export type Workspace = typeof workspaces.$inferSelect;
export type Participant = typeof participants.$inferSelect;
export type Connection = typeof connections.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type Channel = typeof channels.$inferSelect;
export type ConversationMember = typeof conversationMembers.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type InboxItem = typeof inboxItems.$inferSelect;
export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type DeliveryRow = typeof deliveries.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
