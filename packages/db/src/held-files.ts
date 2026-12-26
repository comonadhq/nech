import { type Result } from "@nech/auth";
import { sharedFileState, type SharedFileState } from "@nech/domain";
import { sql } from "drizzle-orm";
import { isArtefactScanStatus } from "./artefacts";
import type { DbFailure } from "./billing";
import { isRecord, readPgErrorCode, type RlsTx } from "./rls";

export type HeldFileRecord =
  | {
      readonly kind: "file";
      readonly artefactId: string;
      readonly versionId: string;
      readonly versionNumber: number;
      readonly filename: string;
      readonly detectedMimeType: string;
      readonly sizeBytes: number;
      readonly sha256: string;
      readonly state: SharedFileState;
      readonly picture: {
        readonly width: number;
        readonly height: number;
      } | null;
    }
  | {
      readonly kind: "closed";
      readonly versionId: string;
      readonly filename: string;
      readonly reason: "other_chat" | "one_person";
    }
  | {
      readonly kind: "closed";
      readonly versionId: string;
      readonly reason: "gone";
    };

function readHeldFile(row: unknown): HeldFileRecord | undefined {
  if (
    !isRecord(row) ||
    typeof row.version_id !== "string" ||
    typeof row.filename !== "string"
  )
    return undefined;
  const { version_id: versionId, filename, closed_because: reason } = row;
  if (reason === "gone") return { kind: "closed", versionId, reason };
  if (reason === "other_chat" || reason === "one_person")
    return { kind: "closed", versionId, filename, reason };
  const sizeBytes = Number(row.size_bytes);
  if (
    reason !== null ||
    typeof row.artefact_id !== "string" ||
    typeof row.version_number !== "number" ||
    typeof row.detected_mime_type !== "string" ||
    typeof row.sha256 !== "string" ||
    typeof row.is_revoked !== "boolean" ||
    typeof row.scan_status !== "string" ||
    !isArtefactScanStatus(row.scan_status) ||
    !Number.isSafeInteger(sizeBytes)
  )
    return undefined;
  return {
    kind: "file",
    artefactId: row.artefact_id,
    versionId,
    versionNumber: row.version_number,
    filename,
    detectedMimeType: row.detected_mime_type,
    sizeBytes,
    sha256: row.sha256,
    state: sharedFileState({
      scanStatus: row.scan_status,
      scanVerdict:
        typeof row.scan_verdict === "string" ? row.scan_verdict : null,
      revoked: row.is_revoked,
    }),
    picture:
      typeof row.picture_width === "number" &&
      typeof row.picture_height === "number"
        ? { width: row.picture_width, height: row.picture_height }
        : null,
  };
}

export async function listHeldFilesInTx(
  tx: RlsTx,
  pendingAnswerId: string,
): Promise<Result<readonly HeldFileRecord[], DbFailure>> {
  try {
    const rows = await tx.execute(
      sql`select * from private.list_held_files_in_tx(${pendingAnswerId}::uuid)`,
    );
    const files = Array.from(rows, readHeldFile);
    return files.every((file) => file !== undefined)
      ? { ok: true, value: files }
      : {
          ok: false,
          error: { _tag: "StorageUnavailable", reason: "corrupt held file" },
        };
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: `list_held_files_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
      },
    };
  }
}
