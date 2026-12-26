import {
  parseArtefactId,
  parseUploadAddressId,
  UPLOAD_ADDRESS_CHAT_KINDS,
  UPLOAD_ADDRESS_OWNER_KINDS,
  UPLOAD_ADDRESS_STATES,
  type ArtefactId,
  type ArtefactVersionId,
  type AuthFailure,
  type ConversationId,
  type Result,
  type UploadAddressId,
  type UploadAddressLookupRow,
} from "@nech/auth";
import type { UploadLimit, UploadLimits } from "@nech/domain";
import { sql, type SQL } from "drizzle-orm";
import {
  mapPublishOutcomeFailure,
  preflightPublishArtefactInTx,
  publishArtefactVersionInTx,
  recordArtefactPictureShapeInTx,
  type ArtefactDbFailure,
  type PreflightPublishArtefactInputRecord,
  type PreflightPublishArtefactOutcome,
  type PublishArtefactVersionInputRecord,
  type PublishedArtefactRecord,
} from "./artefacts";
import { mapQuotaError } from "./billing";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  parseStringArray,
  readPgErrorCode,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export interface CreateUploadAddressRecord {
  readonly tokenHash: string;
  readonly conversationId: ConversationId;
  readonly title: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly lifeSeconds: number;
  readonly limits: UploadLimits;
}

export interface CreatedUploadAddress {
  readonly addressId: UploadAddressId;
  readonly artefactId: ArtefactId;
  readonly expiresAt: Date;
  readonly certainUntil: Date;
}

export interface UploadTryRecord {
  readonly addressId: UploadAddressId;
  readonly versionId: ArtefactVersionId;
  readonly sizeBytes: number;
  readonly limits: UploadLimits;
}

export interface EndedUploadAddress {
  readonly addressId: UploadAddressId;
  readonly storageObjectKeys: readonly string[];
}

export type ClosedUploadAddress =
  "deleted" | "kept" | "not_due" | "busy_or_gone";

function unavailable(reason: string): StorageFailure {
  return { _tag: "StorageUnavailable", reason };
}

function uploadLimitReached(limit: UploadLimit): ArtefactDbFailure {
  return {
    _tag: "QuotaExceeded",
    reason: `upload limit reached: ${limit}`,
    refusal: { kind: "uploads", limit },
  };
}

function mapUploadAddressFailure(outcome: string): ArtefactDbFailure {
  switch (outcome) {
    case "address_unavailable":
      return {
        _tag: "ArtefactUnavailable",
        reason: "upload address is unavailable",
      };
    case "already_used":
      return {
        _tag: "Conflict",
        reason: "the upload address already has a file",
      };
    case "too_many_open":
      return uploadLimitReached("open_addresses");
    case "too_many_tries":
      return uploadLimitReached("tries");
    case "too_many_today":
      return uploadLimitReached("day");
    case "workspace_full":
      return uploadLimitReached("workspace");
    case "guests_full":
      return uploadLimitReached("guests");
    case "all_full":
      return uploadLimitReached("all_workspaces");
    default:
      return mapPublishOutcomeFailure(outcome);
  }
}

async function callUploadFunction<T>(
  tx: RlsTx,
  name: string,
  query: SQL,
  parse: (row: Record<string, unknown>) => T | undefined,
  good: readonly string[] = ["ok"],
): Promise<Result<T, ArtefactDbFailure>> {
  try {
    const [row] = await tx.execute(query);
    if (!isRecord(row) || typeof row.outcome !== "string")
      return { ok: false, error: unavailable(`${name} returned no row`) };
    if (!good.includes(row.outcome))
      return { ok: false, error: mapUploadAddressFailure(row.outcome) };
    const value = parse(row);
    return value === undefined
      ? { ok: false, error: unavailable(`malformed ${name} row`) }
      : { ok: true, value };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        unavailable(`${name} failed (${readPgErrorCode(error) ?? "unknown"})`),
    };
  }
}

const WAITS_OF_A_STORE = { lock: "2s", statement: "10s" };
const WAITS_FOR_A_STORE = { lock: "8s", statement: "10s" };

async function limitWaitsInTx(
  tx: RlsTx,
  { lock, statement }: typeof WAITS_OF_A_STORE,
): Promise<Result<true, StorageFailure>> {
  try {
    await tx.execute(sql`select
      set_config('lock_timeout', ${lock}, true),
      set_config('statement_timeout', ${statement}, true),
      set_config('idle_in_transaction_session_timeout', '5s', true)`);
    return { ok: true, value: true };
  } catch (error) {
    return {
      ok: false,
      error: unavailable(
        `limits of the upload transaction failed (${readPgErrorCode(error) ?? "unknown"})`,
      ),
    };
  }
}

export const callAfterLimits: typeof callUploadFunction = async (
  tx,
  ...call
) => {
  const limited = await limitWaitsInTx(tx, WAITS_FOR_A_STORE);
  return limited.ok ? callUploadFunction(tx, ...call) : limited;
};

export function createUploadAddressInTx(
  tx: RlsTx,
  input: CreateUploadAddressRecord,
): Promise<Result<CreatedUploadAddress, ArtefactDbFailure>> {
  return callAfterLimits(
    tx,
    "create_upload_address_in_tx",
    sql`select * from private.create_upload_address_in_tx(
      ${input.tokenHash}::text,
      ${input.conversationId}::uuid,
      ${input.title}::text,
      ${input.filename}::text,
      ${input.declaredMimeType}::text,
      ${input.lifeSeconds}::integer,
      ${input.limits.openForOneCaller}::integer,
      ${input.limits.filesInOneDay}::integer,
      ${input.limits.bytesInOneDay}::bigint,
      ${input.limits.bytesInOneWorkspace}::bigint,
      ${input.limits.bytesOfGuestsInOneWorkspace}::bigint
    )`,
    (row) => {
      const addressId = parseUploadAddressId(String(row.address_id));
      const artefactId = parseArtefactId(String(row.artefact_id));
      const expiresAt = parseOptionalDate(row.expires_at);
      const certainUntil = parseOptionalDate(row.certain_until);
      if (
        !addressId.ok ||
        !artefactId.ok ||
        !expiresAt.ok ||
        !certainUntil.ok ||
        expiresAt.value === null ||
        certainUntil.value === null
      )
        return undefined;
      return {
        addressId: addressId.value,
        artefactId: artefactId.value,
        expiresAt: expiresAt.value,
        certainUntil: certainUntil.value,
      };
    },
  );
}

export function takeUploadTryInTx(
  tx: RlsTx,
  addressId: UploadAddressId,
): Promise<Result<true, ArtefactDbFailure>> {
  return callAfterLimits(
    tx,
    "take_upload_try_in_tx",
    sql`select outcome from private.take_upload_try_in_tx(${addressId}::uuid)`,
    () => true,
  );
}

export function beginUploadTryInTx(
  tx: RlsTx,
  input: UploadTryRecord,
): Promise<Result<true, ArtefactDbFailure>> {
  return callAfterLimits(
    tx,
    "begin_upload_try_in_tx",
    sql`select outcome from private.begin_upload_try_in_tx(
      ${input.addressId}::uuid,
      ${input.versionId}::uuid,
      ${input.sizeBytes}::bigint,
      ${input.limits.bytesInOneDay}::bigint,
      ${input.limits.bytesInOneWorkspace}::bigint,
      ${input.limits.bytesOfGuestsInOneWorkspace}::bigint
    )`,
    () => true,
  );
}

export function finishUploadInTx(
  tx: RlsTx,
  input: Omit<UploadTryRecord, "sizeBytes">,
): Promise<Result<true, ArtefactDbFailure>> {
  return callUploadFunction(
    tx,
    "finish_upload_in_tx",
    sql`select outcome from private.finish_upload_in_tx(
      ${input.addressId}::uuid,
      ${input.versionId}::uuid,
      ${input.limits.bytesInOneDay}::bigint,
      ${input.limits.bytesInOneWorkspace}::bigint,
      ${input.limits.bytesOfGuestsInOneWorkspace}::bigint
    )`,
    () => true,
  );
}

export function checkStorageLimitInTx(
  tx: RlsTx,
  bytesInAllWorkspaces: number,
): Promise<Result<{ readonly nearlyFull: boolean }, ArtefactDbFailure>> {
  return callUploadFunction(
    tx,
    "check_storage_limit_in_tx",
    sql`select space.*, set_config('idle_in_transaction_session_timeout', '5s', true)
      from private.check_storage_limit_in_tx(${bytesInAllWorkspaces}::bigint) as space`,
    (row) =>
      typeof row.nearly_full === "boolean"
        ? { nearlyFull: row.nearly_full }
        : undefined,
  );
}

export function hasStorageForInTx(
  tx: RlsTx,
  moreBytes: number,
  bytesInAllWorkspaces: number,
): Promise<Result<true, ArtefactDbFailure>> {
  return callUploadFunction(
    tx,
    "has_storage_for_in_tx",
    sql`select case when private.has_storage_for_in_tx(
      ${moreBytes}::bigint, ${bytesInAllWorkspaces}::bigint
    ) then 'ok' else 'all_full' end as outcome`,
    () => true,
  );
}

export async function prepareUploadInTx(
  tx: RlsTx,
  input: PreflightPublishArtefactInputRecord,
  uploadTry: Pick<UploadTryRecord, "addressId" | "versionId"> | null,
  limits: UploadLimits,
): Promise<Result<PreflightPublishArtefactOutcome, ArtefactDbFailure>> {
  const allowed = await preflightPublishArtefactInTx(tx, input);
  if (!allowed.ok || allowed.value._tag === "Replayed") return allowed;
  const room = await hasStorageForInTx(
    tx,
    input.sizeBytes,
    limits.bytesInAllWorkspaces,
  );
  if (!room.ok) return room;
  if (uploadTry === null) return allowed;
  const begun = await beginUploadTryInTx(tx, {
    ...uploadTry,
    sizeBytes: input.sizeBytes,
    limits,
  });
  if (begun.ok) return allowed;
  return begun.error._tag === "Conflict"
    ? preflightPublishArtefactInTx(tx, input)
    : begun;
}

export interface StoredUpload {
  readonly published: PublishedArtefactRecord;
  readonly isStorageNearlyFull: boolean;
}

export async function storeUploadInTx(
  tx: RlsTx,
  input: PublishArtefactVersionInputRecord & {
    readonly picture: {
      readonly width: number;
      readonly height: number;
    } | null;
    readonly uploadAddressId: UploadAddressId | null;
  },
  limits: UploadLimits,
): Promise<Result<StoredUpload, ArtefactDbFailure>> {
  const limited = await limitWaitsInTx(tx, WAITS_OF_A_STORE);
  if (!limited.ok) return limited;
  const published = await publishArtefactVersionInTx(tx, input);
  if (!published.ok) return published;
  if (published.value.replayed)
    return {
      ok: true,
      value: { published: published.value, isStorageNearlyFull: false },
    };
  if (input.picture !== null) {
    const recorded = await recordArtefactPictureShapeInTx(tx, {
      versionId: input.versionId,
      width: input.picture.width,
      height: input.picture.height,
    });
    if (!recorded.ok) return recorded;
  }
  if (input.uploadAddressId !== null) {
    const finished = await finishUploadInTx(tx, {
      addressId: input.uploadAddressId,
      versionId: input.versionId,
      limits,
    });
    if (!finished.ok) return finished;
  }
  const storage = await checkStorageLimitInTx(tx, limits.bytesInAllWorkspaces);
  return storage.ok
    ? {
        ok: true,
        value: {
          published: published.value,
          isStorageNearlyFull: storage.value.nearlyFull,
        },
      }
    : storage;
}

export type ExportSpace = "ok" | "older_export_takes_space" | "no_space";

export async function readExportSpaceInTx(
  tx: RlsTx,
  input: {
    readonly exportId: string;
    readonly bytes: number;
    readonly bytesInAllWorkspaces: number;
    readonly bytesOfOneWorkspace: number;
  },
): Promise<Result<ExportSpace, StorageFailure>> {
  const [row] = await tx.execute(sql`select private.export_space_in_tx(
    ${input.exportId}::uuid,
    ${input.bytes}::bigint,
    ${input.bytesInAllWorkspaces}::bigint,
    ${input.bytesOfOneWorkspace}::bigint
  ) as space`);
  const space = isRecord(row) ? row.space : undefined;
  return space === "ok" ||
    space === "older_export_takes_space" ||
    space === "no_space"
    ? { ok: true, value: space }
    : { ok: false, error: unavailable("the space for an export is unknown") };
}

function parseUploadAddressOwner(
  row: Record<string, unknown>,
): UploadAddressLookupRow["owner"] | undefined {
  if (row.principal_kind === "human")
    return typeof row.user_id === "string"
      ? { kind: "human", userId: row.user_id }
      : undefined;
  const credentialExpiresAt = parseOptionalDate(row.credential_expires_at);
  if (typeof row.credential_id !== "string" || !credentialExpiresAt.ok)
    return undefined;
  const credential = {
    credentialId: row.credential_id,
    credentialExpiresAt: credentialExpiresAt.value,
  };
  if (row.principal_kind === "machine" && typeof row.connection_id === "string")
    return { kind: "machine", connectionId: row.connection_id, ...credential };
  if (
    row.principal_kind === "external-contact" &&
    typeof row.contact_id === "string"
  )
    return {
      kind: "external-contact",
      contactId: row.contact_id,
      ...credential,
    };
  return undefined;
}

function parseAppUpload(
  row: Record<string, unknown>,
): UploadAddressLookupRow["appUpload"] | undefined {
  if (row.purpose === "link") return null;
  const sizeBytes = Number(row.declared_size_bytes);
  const { request_key: requestKey, description } = row;
  return row.purpose === "app" &&
    typeof requestKey === "string" &&
    Number.isSafeInteger(sizeBytes) &&
    sizeBytes > 0 &&
    (description === null || typeof description === "string")
    ? { requestKey, sizeBytes, description }
    : undefined;
}

function parseUploadAddress(row: unknown): UploadAddressLookupRow | undefined {
  if (!isRecord(row)) return undefined;
  const appUpload = parseAppUpload(row);
  const owner = parseUploadAddressOwner(row);
  const expiresAt = parseOptionalDate(row.expires_at);
  const state = UPLOAD_ADDRESS_STATES.find((known) => known === row.state);
  const ownerKind = UPLOAD_ADDRESS_OWNER_KINDS.find(
    (known) => known === row.owner_kind,
  );
  const kind = UPLOAD_ADDRESS_CHAT_KINDS.find(
    (known) => known === row.conversation_kind,
  );
  if (
    appUpload === undefined ||
    owner === undefined ||
    state === undefined ||
    !expiresAt.ok ||
    expiresAt.value === null ||
    typeof row.address_id !== "string" ||
    typeof row.workspace_id !== "string" ||
    typeof row.conversation_id !== "string" ||
    kind === undefined ||
    typeof row.has_tries_left !== "boolean" ||
    (row.conversation_name !== null &&
      typeof row.conversation_name !== "string") ||
    typeof row.owner_participant_id !== "string" ||
    typeof row.owner_name !== "string" ||
    typeof row.workspace_name !== "string" ||
    ownerKind === undefined ||
    typeof row.artefact_id !== "string" ||
    typeof row.title !== "string" ||
    typeof row.filename !== "string" ||
    typeof row.declared_mime_type !== "string"
  )
    return undefined;
  return {
    addressId: row.address_id,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    conversationId: row.conversation_id,
    conversationKind: kind,
    conversationName: row.conversation_name,
    participantId: row.owner_participant_id,
    ownerName: row.owner_name,
    ownerKind,
    owner,
    artefactId: row.artefact_id,
    title: row.title,
    filename: row.filename,
    declaredMimeType: row.declared_mime_type,
    expiresAt: expiresAt.value,
    state,
    hasTriesLeft: row.has_tries_left,
    appUpload,
  };
}

export async function lookupUploadAddress(
  db: RlsDb,
  tokenHash: string,
  graceSeconds: number,
): Promise<Result<UploadAddressLookupRow | undefined, AuthFailure>> {
  const failed = (reason: string) =>
    ({ ok: false, error: { _tag: "AuthUnavailable", reason } }) as const;
  const client = getInternalRlsClient(db);
  if (client === undefined) return failed("unrecognized database handle");
  try {
    const [row] = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`select * from private.find_upload_address(${tokenHash}::text, ${graceSeconds}::integer)`;
    });
    if (row === undefined) return { ok: true, value: undefined };
    const parsed = parseUploadAddress(row);
    return parsed === undefined
      ? failed("malformed upload address")
      : { ok: true, value: parsed };
  } catch {
    return failed("upload address lookup failed");
  }
}

export async function listEndedUploadAddressesInTx(
  tx: RlsTx,
  input: {
    readonly ageSeconds: number;
    readonly after: UploadAddressId | null;
    readonly limit: number;
  },
): Promise<Result<readonly EndedUploadAddress[], StorageFailure>> {
  try {
    const rows = await tx.execute(
      sql`select address_id, storage_object_keys from private.list_ended_upload_addresses_in_tx(${input.ageSeconds}::integer, ${input.after}::uuid, ${input.limit}::integer)`,
    );
    const ended: EndedUploadAddress[] = [];
    for (const row of rows) {
      const addressId = parseUploadAddressId(
        isRecord(row) ? String(row.address_id) : "",
      );
      const storageObjectKeys = isRecord(row)
        ? parseStringArray(row.storage_object_keys)
        : undefined;
      if (!addressId.ok || storageObjectKeys === undefined)
        return {
          ok: false,
          error: unavailable("malformed ended upload address"),
        };
      ended.push({ addressId: addressId.value, storageObjectKeys });
    }
    return { ok: true, value: ended };
  } catch (error) {
    return {
      ok: false,
      error: unavailable(
        `list_ended_upload_addresses_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
      ),
    };
  }
}

export async function closeUploadAddressInTx(
  tx: RlsTx,
  addressId: UploadAddressId,
  ageSeconds: number,
): Promise<Result<ClosedUploadAddress, StorageFailure>> {
  try {
    const [row] = await tx.execute(
      sql`select outcome from private.close_upload_address_in_tx(${addressId}::uuid, ${ageSeconds}::integer)`,
    );
    const outcome = isRecord(row) ? row.outcome : undefined;
    return outcome === "deleted" ||
      outcome === "kept" ||
      outcome === "not_due" ||
      outcome === "busy_or_gone"
      ? { ok: true, value: outcome }
      : { ok: false, error: unavailable("malformed close_upload_address row") };
  } catch (error) {
    return {
      ok: false,
      error: unavailable(
        `close_upload_address_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
      ),
    };
  }
}
