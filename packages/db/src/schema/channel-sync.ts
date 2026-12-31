import {
  customType,
  pgSchema,
  uuid,
  text,
  timestamp,
  integer,
  unique,
  primaryKey,
  foreignKey,
} from "drizzle-orm/pg-core";
import { channelSyncs } from "./workspaces";
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const channelSyncCredentials = pgSchema("private").table(
  "channel_sync_credentials",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    syncId: uuid("sync_id").notNull(),
    credentialKind: text("credential_kind").notNull(),
    version: integer("version").notNull().default(1),
    keyId: text("key_id").notNull(),
    iv: bytea("iv").notNull(),
    ciphertext: bytea("ciphertext").notNull(),
    authTag: bytea("auth_tag").notNull(),
    createdByParticipantId: uuid("created_by_participant_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.workspaceId, t.syncId, t.credentialKind),
    foreignKey({
      columns: [t.workspaceId, t.syncId],
      foreignColumns: [channelSyncs.workspaceId, channelSyncs.id],
    }).onDelete("cascade"),
  ],
);
export const channelSyncReplays = pgSchema("private").table(
  "channel_sync_replays",
  {
    workspaceId: uuid("workspace_id").notNull(),
    syncId: uuid("sync_id").notNull(),
    eventId: text("event_id").notNull(),
    digest: text("digest").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.syncId, t.eventId] }),
    unique().on(t.workspaceId, t.syncId, t.digest),
    foreignKey({
      columns: [t.workspaceId, t.syncId],
      foreignColumns: [channelSyncs.workspaceId, channelSyncs.id],
    }).onDelete("cascade"),
  ],
);
