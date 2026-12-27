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
import type { ClosedUploadSnapshot, UploadLimits } from "@nech/domain";
import { sql } from "drizzle-orm";
import type { ArtefactDbFailure } from "./artefacts";
import { parseOptionalDate, type RlsTx } from "./rls";
import { callAfterLimits } from "./upload-addresses";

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
  return callAfterLimits(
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
): Promise<Result<ClosedUploadSnapshot, ArtefactDbFailure>> {
  return callAfterLimits(
    tx,
    "close_app_upload_in_tx",
    sql`select closed.*, private.is_conversation_member(
        private.current_workspace_id(), ${input.conversationId}::uuid
      ) as is_member
      from private.close_app_upload_in_tx(
        ${input.conversationId}::uuid, ${input.requestKey}::text
      ) closed`,
    ({ stored_artefact_id: storedId, is_member: isMember }) => {
      if (typeof isMember !== "boolean") return undefined;
      if (storedId === null) return { storedArtefactId: null, isMember };
      const stored = parseArtefactId(String(storedId));
      return stored.ok
        ? { storedArtefactId: stored.value, isMember }
        : undefined;
    },
  );
}
