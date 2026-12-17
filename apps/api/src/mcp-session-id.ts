import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { SECRET_KEY_ID_PATTERN, type SecretKeyRing } from "@nech/auth";

const machinePattern = /^[a-z0-9]{1,32}$/u;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;

export function deriveMcpSessionKeys(
  ring: SecretKeyRing,
): ReadonlyMap<string, Buffer> {
  return new Map(
    Array.from(ring.keys, ([id, key]) => [
      id,
      Buffer.from(
        hkdfSync("sha256", key, "nech-mcp-session", "nech-mcp-session-v1", 32),
      ),
    ]),
  );
}
function signature(key: Buffer, keyId: string, owner: string, uuid: string) {
  return createHmac("sha256", key)
    .update(["v1", keyId, owner, uuid].join("|"))
    .digest("base64url");
}
export function mintMcpSessionId({
  keyId,
  machineId,
  key,
  uuid,
}: {
  keyId: string;
  machineId: string;
  key: Buffer;
  uuid: string;
}) {
  if (
    !machinePattern.test(machineId) ||
    !SECRET_KEY_ID_PATTERN.test(keyId) ||
    !uuidPattern.test(uuid)
  )
    throw new Error("Invalid MCP signing parameters");
  return [
    "v1",
    keyId,
    machineId,
    uuid,
    signature(key, keyId, machineId, uuid),
  ].join(".");
}
export function routeMcpSession(
  id: string,
  options: {
    machineId?: string | undefined;
    keys: ReadonlyMap<string, Buffer>;
    replaySource: string | null;
  },
): { kind: "local" } | { kind: "reject" } | { kind: "replay"; owner: string } {
  if (uuidPattern.test(id)) return { kind: "local" };
  const [version, keyId, owner, uuid, mac, ...extra] = id.split(".");
  if (
    version !== "v1" ||
    !keyId ||
    !owner ||
    !uuid ||
    !mac ||
    extra.length ||
    !machinePattern.test(owner) ||
    !uuidPattern.test(uuid) ||
    !/^[a-zA-Z0-9_-]{43}$/u.test(mac)
  )
    return { kind: "reject" };
  const key = options.keys.get(keyId);
  if (
    !key ||
    !timingSafeEqual(
      Buffer.from(signature(key, keyId, owner, uuid)),
      Buffer.from(mac),
    )
  )
    return { kind: "reject" };
  if (owner === options.machineId) return { kind: "local" };
  return options.machineId && options.replaySource === null
    ? { kind: "replay", owner }
    : { kind: "reject" };
}
