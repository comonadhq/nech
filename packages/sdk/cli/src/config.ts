import {
  closeSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import type { CliFailure, Result } from "./http";

export type ValueSource = "flag" | "env" | "config";
export interface ResolvedAuth {
  readonly apiUrl: URL;
  readonly workspaceId: string;
  readonly token: string;
  readonly sources: {
    readonly apiUrl: ValueSource;
    readonly workspaceId: ValueSource;
    readonly token: "env" | "config";
  };
}
export type Environment = Readonly<Record<string, string | undefined>>;
interface AuthFlags {
  readonly workspace?: string | undefined;
  readonly apiUrl?: string | undefined;
  readonly profile?: string | undefined;
}
interface Profile {
  readonly apiUrl: string;
  readonly workspaceId: string;
  readonly token: string;
}
export interface Config {
  readonly version: 1;
  readonly defaultProfile: string;
  readonly profiles: Readonly<Record<string, Profile>>;
}
type ConfigFileRead = Result<Config, CliFailure>;

export function configPath(env: Environment): string {
  return (
    env.NECH_CONFIG_PATH ||
    (env.NECH_CONFIG_DIR && join(env.NECH_CONFIG_DIR, "config.json")) ||
    join(
      env.XDG_CONFIG_HOME ||
        (process.platform === "win32" && env.APPDATA) ||
        join(env.HOME || homedir(), ".config"),
      "nech",
      "config.json",
    )
  );
}
export function replayDirectory(env: Environment): string {
  return join(
    (process.platform === "win32" && env.LOCALAPPDATA) ||
      env.XDG_STATE_HOME ||
      join(env.HOME || homedir(), ".local", "state"),
    "nech",
    "replay",
  );
}
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export type TokenKind = "jwt" | "opaque";
export function tokenKind(value: string): TokenKind | undefined {
  if (/^[\w-]+$/.test(value)) return "opaque";
  if (
    value.length > 8192 ||
    !/^[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}$/.test(value)
  )
    return undefined;
  const header = value.slice(0, value.indexOf("."));
  try {
    const raw = Buffer.from(header, "base64url");
    if (raw.toString("base64url") !== header) return undefined;
    const decoded: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(raw),
    );
    if (
      isObject(decoded) &&
      typeof decoded.alg === "string" &&
      decoded.alg.trim() &&
      decoded.alg.trim().toLowerCase() !== "none"
    )
      return "jwt";
  } catch {
    return undefined;
  }
  return undefined;
}
function validToken(value: unknown): value is string {
  return typeof value === "string" && tokenKind(value) !== undefined;
}
export function isUuid(value: string) {
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}
function invalid(
  message: string,
  unsafeFile = false,
): { ok: false; error: CliFailure } {
  return { ok: false, error: { kind: "config", message, unsafeFile } };
}
function parseConfig(raw: unknown): ConfigFileRead {
  if (
    !isObject(raw) ||
    Object.keys(raw).length !== 3 ||
    raw.version !== 1 ||
    typeof raw.defaultProfile !== "string" ||
    !raw.defaultProfile ||
    !isObject(raw.profiles)
  )
    return invalid("Invalid configuration");
  const profiles = new Map<string, Profile>();
  for (const [name, p] of Object.entries(raw.profiles)) {
    if (
      !name ||
      !isObject(p) ||
      Object.keys(p).length !== 3 ||
      typeof p.apiUrl !== "string" ||
      !URL.canParse(p.apiUrl) ||
      typeof p.workspaceId !== "string" ||
      !isUuid(p.workspaceId) ||
      !validToken(p.token)
    )
      return invalid("Invalid profile");
    profiles.set(name, {
      apiUrl: p.apiUrl,
      workspaceId: p.workspaceId,
      token: p.token,
    });
  }
  return {
    ok: true,
    value: {
      version: 1,
      defaultProfile: raw.defaultProfile,
      profiles: Object.fromEntries(profiles),
    },
  };
}
export function readConfig(
  path: string,
  uid = process.getuid?.(),
): ConfigFileRead {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if (isObject(error) && error.code === "ENOENT")
      return {
        ok: true,
        value: { version: 1, defaultProfile: "default", profiles: {} },
      };
    return invalid("Cannot read configuration. Run chmod 600 " + path, true);
  }
  try {
    const info = fstatSync(fd);
    if (uid !== undefined && ((info.mode & 0o077) !== 0 || info.uid !== uid))
      return invalid(
        "Unsafe configuration. Check the owner and run chmod 600 " + path,
        true,
      );
    return parseConfig(JSON.parse(readFileSync(fd, "utf8")));
  } catch {
    return invalid("Invalid configuration");
  } finally {
    closeSync(fd);
  }
}
export function saveConfig(path: string, config: Config, rename = renameSync) {
  savePrivateJson(path, config, rename);
}
export function savePrivateJson(
  path: string,
  value: unknown,
  rename = renameSync,
) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + crypto.randomUUID();
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(value) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    rename(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}
export function resolveAuth(
  flags: AuthFlags,
  env: Environment,
  file: ConfigFileRead,
): Result<ResolvedAuth, CliFailure> {
  if (!file.ok) return file;
  const name = flags.profile ?? env.NECH_PROFILE ?? file.value.defaultProfile;
  const profile = Object.hasOwn(file.value.profiles, name)
    ? file.value.profiles[name]
    : undefined;
  const url =
    flags.apiUrl ?? env.NECH_API_URL ?? env.NECH_URL ?? profile?.apiUrl;
  const workspaceId =
    flags.workspace ?? env.NECH_WORKSPACE_ID ?? profile?.workspaceId;
  const token = env.NECH_TOKEN ?? profile?.token;
  if (!url || !URL.canParse(url))
    return invalid("Set a valid HTTPS API URL with --api-url or NECH_API_URL.");
  const apiUrl = new URL(url);
  if (
    apiUrl.username ||
    apiUrl.password ||
    !(
      apiUrl.protocol === "https:" ||
      (apiUrl.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(apiUrl.hostname))
    )
  )
    return invalid(
      "Use HTTPS without user information. Only loopback permits HTTP.",
    );
  if (!workspaceId || !isUuid(workspaceId))
    return invalid(
      "Set a workspace UUID with --workspace or NECH_WORKSPACE_ID.",
    );
  if (!validToken(token))
    return invalid("Set NECH_TOKEN or use nech auth login --token-stdin.");
  if (
    env.NECH_TOKEN === undefined &&
    profile &&
    new URL(profile.apiUrl).origin !== apiUrl.origin
  )
    return invalid(
      "Refusing to send profile token to a different API origin. Set NECH_TOKEN or log in for this host.",
      true,
    );
  return {
    ok: true,
    value: {
      apiUrl,
      workspaceId,
      token,
      sources: {
        apiUrl:
          flags.apiUrl !== undefined
            ? "flag"
            : env.NECH_API_URL !== undefined
              ? "env"
              : "config",
        workspaceId:
          flags.workspace !== undefined
            ? "flag"
            : env.NECH_WORKSPACE_ID !== undefined
              ? "env"
              : "config",
        token: env.NECH_TOKEN === undefined ? "config" : "env",
      },
    },
  };
}
