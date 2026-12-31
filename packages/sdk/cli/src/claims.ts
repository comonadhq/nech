import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { isObject, isUuid, savePrivateJson, type ResolvedAuth } from "./config";
import { CommandFailure, usage, type CliFailure } from "./http";

export interface Lease {
  readonly leaseToken: number;
  readonly leaseExpiresAt: string | null;
}

export function readLease(value: unknown): Lease | undefined {
  if (!isObject(value)) return;
  const leaseToken = value.claimedLeaseToken ?? value.leaseToken;
  const leaseExpiresAt =
    "claimedLeaseExpiresAt" in value
      ? value.claimedLeaseExpiresAt
      : value.leaseExpiresAt;
  if (
    typeof leaseToken !== "number" ||
    !Number.isSafeInteger(leaseToken) ||
    leaseToken < 1 ||
    !(
      leaseExpiresAt === null ||
      (typeof leaseExpiresAt === "string" &&
        Number.isFinite(Date.parse(leaseExpiresAt)))
    )
  )
    return;
  return { leaseToken, leaseExpiresAt };
}

export function leaseEnded(error: CliFailure) {
  return (
    error.kind === "api" &&
    ((error.status === 409 && error.error.code !== "IDEMPOTENCY_CONFLICT") ||
      error.status === 410 ||
      error.error.code === "REQUEST_EXPIRED")
  );
}

function checkPrivate(path: string, directory: boolean) {
  const info = lstatSync(path);
  const uid = process.getuid?.();
  if (
    !(directory ? info.isDirectory() : info.isFile()) ||
    (uid !== undefined && (info.uid !== uid || (info.mode & 0o077) !== 0))
  )
    throw new CommandFailure({
      kind: "config",
      unsafeFile: true,
      message: "Check the owner and permissions of your saved claims.",
    });
}

export function claimStore(
  configPath: string,
  profile: string,
  { workspaceId, apiUrl }: ResolvedAuth,
) {
  const dir = join(dirname(configPath), "claims");
  const scope = createHash("sha256")
    .update(JSON.stringify([profile, workspaceId, apiUrl.origin]))
    .digest("hex");
  function file(requestId: string) {
    if (!isUuid(requestId)) usage("Expected a request UUID");
    return join(dir, scope + "-" + requestId.toLowerCase() + ".json");
  }
  function read(requestId: string) {
    const path = file(requestId);
    try {
      checkPrivate(dir, true);
      checkPrivate(path, false);
      const data: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (
        isObject(data) &&
        data.requestId === requestId.toLowerCase() &&
        data.profile === profile &&
        data.workspaceId === workspaceId
      )
        return readLease(data);
      return undefined;
    } catch (error) {
      if (isObject(error) && error.code === "ENOENT") return;
      if (error instanceof CommandFailure) throw error;
      throw new CommandFailure({
        kind: "config",
        unsafeFile: true,
        message: "Nech could not read the saved claim.",
      });
    }
  }
  function save(requestId: string, lease: Lease) {
    const path = file(requestId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    checkPrivate(dir, true);
    if ((read(requestId)?.leaseToken ?? 0) > lease.leaseToken) return;
    savePrivateJson(path, {
      requestId: requestId.toLowerCase(),
      profile,
      workspaceId,
      ...lease,
    });
  }
  function remove(requestId: string, token: number) {
    if (read(requestId)?.leaseToken === token) unlinkSync(file(requestId));
  }
  return { read, save, remove };
}
export type ClaimStore = ReturnType<typeof claimStore>;
