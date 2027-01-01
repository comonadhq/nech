import { randomUUID } from "node:crypto";
import {
  parseArtefactVersionId,
  parseMessageId,
  type ArtefactVersionId,
  type ConversationId,
  type MessageId,
} from "@nech/auth";
import { withRlsTransaction, type RlsTx } from "@nech/db";
import { sql, type SQL } from "drizzle-orm";
import { must, type Fixture } from "./b17-schema-counts.test";
import { type Somebody } from "./pending-messages-fixture";

export interface StoredFile {
  readonly artefact: string;
  readonly version: ArtefactVersionId;
}

const rowsOf = async (tx: RlsTx, query: SQL) => ({
  ok: true as const,
  value: [...(await tx.execute<Record<string, unknown>>(query))],
});

const ask = async (f: Fixture, by: Somebody, query: SQL) =>
  must(await withRlsTransaction(f.db, by.principal, (tx) => rowsOf(tx, query)));

export async function holdOpen(
  f: Fixture,
  by: Somebody,
  write: (tx: RlsTx) => Promise<{ readonly ok: boolean }>,
) {
  const written = Promise.withResolvers<number>();
  const goOn = Promise.withResolvers<void>();
  const whole = withRlsTransaction(f.db, by.principal, async (tx) => {
    const result = await write(tx);
    if (!result.ok) throw new Error(JSON.stringify(result));
    const [self] = await tx.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`,
    );
    written.resolve(self?.pid ?? 0);
    await goOn.promise;
    return { ok: true as const, value: null };
  });
  whole.catch(written.reject);
  const pid = await written.promise;
  return {
    hasWaiting: async () => {
      const end = Date.now() + 1500;
      while (Date.now() < end) {
        const [row] = await f.admin<{ waits: number }[]>`
          select count(*)::int as waits from pg_stat_activity
           where datname = current_database() and ${pid} = any(pg_blocking_pids(pid))`;
        if ((row?.waits ?? 0) > 0) return true;
        await Bun.sleep(15);
      }
      return false;
    },
    commit: async () => {
      goOn.resolve();
      must(await whole);
    },
  };
}

export async function holdVersion(f: Fixture, { version }: StoredFile) {
  const locked = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const whole = f.admin.begin(async (tx) => {
    await tx`select 1 from public.artefact_versions where id = ${version} for update`;
    locked.resolve();
    await goOn.promise;
  });
  whole.catch(locked.reject);
  await locked.promise;
  return async () => {
    goOn.resolve();
    await whole;
  };
}

const uuids = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

export async function addVersion(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  artefact: string,
  versionNumber: number,
  filename: string,
) {
  const version = must(parseArtefactVersionId(randomUUID()));
  await f.admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
    values (${version}, ${f.ws}, ${conversationId}, ${artefact}, ${versionNumber}, ${by.id}, ${filename}, 'image/png', 'image/png', 128, ${"a".repeat(64)}, 'artefacts', ${[f.ws, artefact, version].join("/")}, 'clean', now(), ${randomUUID()}, ${"b".repeat(64)})`;
  await f.admin`update public.artefacts set latest_version_number = ${versionNumber} where id = ${artefact} and latest_version_number < ${versionNumber}`;
  return version;
}

export async function storeFile(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  filename = "photo.png",
  requestId: string | null = null,
): Promise<StoredFile> {
  const artefact = randomUUID();
  await f.admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, request_id)
    values (${artefact}, ${f.ws}, ${conversationId}, ${by.id}, ${filename}, 1, ${requestId})`;
  return {
    artefact,
    version: await addVersion(f, by, conversationId, artefact, 1, filename),
  };
}

interface Outgoing {
  readonly text?: string | null;
  readonly files?: readonly StoredFile[] | null;
  readonly key?: string;
  readonly mentions?: readonly string[];
}

function sendQuery(conversationId: ConversationId, options: Outgoing): SQL {
  const blocks =
    options.text === undefined || options.text === null
      ? []
      : [{ type: "text", text: options.text }];
  const files = options.files?.map(({ version }) => version) ?? null;
  const hash = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([blocks, files]))
    .digest("hex");
  return sql`select outcome, message_id from private.append_or_hold_message_in_tx(
    ${conversationId}::uuid, ${options.key ?? randomUUID()}, ${hash}, ${JSON.stringify(blocks)}::text::jsonb,
    null, false, ${uuids(options.mentions ?? [])}, null, null, null,
    ${files === null ? sql`null` : uuids(files)}, null, null, null)`;
}

export const sendInTx = (
  tx: RlsTx,
  conversationId: ConversationId,
  options: Outgoing,
) => rowsOf(tx, sendQuery(conversationId, options));

export async function send(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  options: Outgoing,
) {
  const [row] = await ask(f, by, sendQuery(conversationId, options));
  if (row === undefined) throw new Error("no answer to the send");
  return row;
}

export async function sent(
  ...args: Parameters<typeof send>
): Promise<MessageId> {
  const row = await send(...args);
  if (row.outcome !== "ok" || typeof row.message_id !== "string")
    throw new Error(`the send ended with ${String(row.outcome)}`);
  return must(parseMessageId(row.message_id));
}

const removalQuery = (
  conversationId: ConversationId,
  messageId: MessageId,
  deleteFiles: boolean,
  only: readonly StoredFile[] | null,
) => sql`select outcome, already_deleted, files
  from private.delete_message_with_files_in_tx(${conversationId}::uuid, ${messageId}::uuid, ${deleteFiles},
    ${only === null ? sql`null` : uuids(only.map(({ artefact }) => artefact))})`;

export const removeMessageInTx = (
  tx: RlsTx,
  conversationId: ConversationId,
  messageId: MessageId,
) => rowsOf(tx, removalQuery(conversationId, messageId, true, null));

export async function removeMessage(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  messageId: MessageId,
  deleteFiles = true,
  only: readonly StoredFile[] | null = null,
) {
  const [row] = await ask(
    f,
    by,
    removalQuery(conversationId, messageId, deleteFiles, only),
  );
  if (row === undefined) throw new Error("no answer to the deletion");
  return row;
}

export const preview = async (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  messageId: MessageId,
) =>
  (
    await ask(
      f,
      by,
      sql`select stays_because from private.preview_message_deletion_in_tx(${conversationId}::uuid, ${messageId}::uuid)`,
    )
  ).map(({ stays_because }) => stays_because);

export const isOpen = async (f: Fixture, file: StoredFile) => {
  const [row] = await f.admin<{ is_open: boolean }[]>`
    select revoked_at is null as is_open from public.artefacts where id = ${file.artefact}`;
  return row?.is_open;
};

export const blocksOf = async (f: Fixture, messageId: MessageId) => {
  const [row] = await f.admin<{ kinds: string[] }[]>`
    select array(select b.value ->> 'type' from jsonb_array_elements(blocks) b) as kinds
      from public.messages where id = ${messageId}`;
  return row?.kinds;
};
