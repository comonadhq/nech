import {
  parseArtefactId,
  parseArtefactVersionId,
  parseUploadAddressId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type Result,
  type UploadAddressId,
} from "@nech/auth";
import type { UploadLimits } from "@nech/domain";
import { sql } from "drizzle-orm";
import type { ArtefactDbFailure } from "./artefacts";
import { parseOptionalDate, type RlsTx } from "./rls";
import { callUploadFunction } from "./upload-addresses";

export interface StartAppUploadRecord {
  readonly tokenHash: string;
  readonly requestKey: IdempotencyKey;
  readonly conversationId: ConversationId;
  readonly title: string;
  readonly description: string | null;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly sizeBytes: number;
  readonly lifeSeconds: number;
  readonly limits: UploadLimits;
}

export type StartedAppUpload =
  | {
      readonly _tag: "Started";
      readonly addressId: UploadAddressId;
      readonly artefactId: ArtefactId;
      readonly expiresAt: Date;
    }
  | {
      readonly _tag: "Stored";
      readonly artefactId: ArtefactId;
      readonly versionId: ArtefactVersionId;
    };

function parseStarted(
  row: Record<string, unknown>,
): StartedAppUpload | undefined {
  const artefactId = parseArtefactId(String(row.artefact_id));
  if (!artefactId.ok) return undefined;
  if (row.outcome === "stored") {
    const versionId = parseArtefactVersionId(String(row.version_id));
    return versionId.ok
      ? {
          _tag: "Stored",
          artefactId: artefactId.value,
          versionId: versionId.value,
        }
      : undefined;
  }
  const addressId = parseUploadAddressId(String(row.address_id));
  const expiresAt = parseOptionalDate(row.expires_at);
  return addressId.ok && expiresAt.ok && expiresAt.value !== null
    ? {
        _tag: "Started",
        addressId: addressId.value,
        artefactId: artefactId.value,
        expiresAt: expiresAt.value,
      }
    : undefined;
}

export function startAppUploadInTx(
  tx: RlsTx,
  input: StartAppUploadRecord,
): Promise<Result<StartedAppUpload, ArtefactDbFailure>> {
  return callUploadFunction(
    tx,
    "start_app_upload_in_tx",
    sql`select * from private.start_app_upload_in_tx(
      ${input.tokenHash}::text,
      ${input.requestKey}::text,
      ${input.conversationId}::uuid,
      ${input.title}::text,
      ${input.description}::text,
      ${input.filename}::text,
      ${input.declaredMimeType}::text,
      ${input.sizeBytes}::bigint,
      ${input.lifeSeconds}::integer,
      ${input.limits.openForOneCaller}::integer,
      ${input.limits.filesInOneDay}::integer,
      ${input.limits.bytesInOneDay}::bigint,
      ${input.limits.bytesOfGuestsInOneWorkspace}::bigint,
      ${input.limits.bytesInAllWorkspaces}::bigint
    )`,
    parseStarted,
    ["ok", "stored"],
  );
}

export function closeAppUploadInTx(
  tx: RlsTx,
  input: Pick<StartAppUploadRecord, "conversationId" | "requestKey">,
): Promise<
  Result<{ readonly storedArtefactId: ArtefactId | null }, ArtefactDbFailure>
> {
  return callUploadFunction(
    tx,
    "close_app_upload_in_tx",
    sql`select * from private.close_app_upload_in_tx(
      ${input.conversationId}::uuid, ${input.requestKey}::text
    )`,
    (row) => {
      if (row.stored_artefact_id === null) return { storedArtefactId: null };
      const stored = parseArtefactId(String(row.stored_artefact_id));
      return stored.ok ? { storedArtefactId: stored.value } : undefined;
    },
  );
}
