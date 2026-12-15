import {
  lstatSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { CliSession, Flags } from "./cli";
import {
  configPath,
  isObject,
  isUuid,
  readConfig,
  replayDirectory,
  saveConfig,
  type Environment,
} from "./config";
import {
  CommandFailure,
  hash,
  locked,
  parseCliFailure,
  removeOwn,
  unwrap,
  usage,
  writeReplayFile,
  type ExitCode,
} from "./http";

export const pendingNotice =
  "The contact waits for approval by a channel manager.\n";
export const invitationHint =
  "Pass the Invitation on stdin or in NECH_CONNECT_URL.";
const sourceFlags = ["token-stdin", "url-stdin"];
const fieldFlags = {
  idempotencyKey: "idempotency-key",
  displayName: "display-name",
  externalIdentifier: "external-identifier",
  handle: "handle",
  description: "description",
  domain: "domain",
};
type PublicSession = Pick<CliSession, "fetch" | "io" | "signal">;
interface Invitation {
  readonly token: string;
  readonly url: URL | undefined;
}

function endpoint(value: string) {
  if (!URL.canParse(value)) usage("Invalid Connect URL.");
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    !(url.protocol === "https:" || (loopback && url.protocol === "http:"))
  )
    usage("Use HTTPS without user information. Only loopback permits HTTP.");
  return url;
}

async function readInvitation(
  flags: Flags,
  env: Environment,
  session: PublicSession,
): Promise<Invitation> {
  const fromToken = flags.has("token-stdin");
  const fromUrl = flags.has("url-stdin");
  if (fromToken && fromUrl) usage("Pass one Invitation source.");
  let token: string | undefined;
  let link: string | undefined;
  if (fromToken || fromUrl) {
    const line = (await session.io.stdin()).replace(/\r?\n$/, "");
    if (fromToken) token = line;
    else link = line;
  } else {
    token = env.NECH_INVITATION_TOKEN;
    link = env.NECH_CONNECT_URL;
    if (token !== undefined && link !== undefined)
      usage("Pass one Invitation source.");
  }
  let url: URL | undefined;
  if (link !== undefined) {
    if (/[\r\n]/.test(link)) usage(invitationHint);
    url = endpoint(link);
    token = /^\/connect\/([^/]+)$/.exec(url.pathname)?.[1];
  }
  if (!token || !/^nech_inv_[\w-]{43}$/.test(token)) usage(invitationHint);
  return { token, url };
}

function availableProfile(path: string, profile: string) {
  const config = unwrap(readConfig(path));
  if (Object.hasOwn(config.profiles, profile))
    usage("Choose a new profile name.");
  return config;
}

function checkDestination(path: string, profile: string) {
  const probe = path + "." + crypto.randomUUID();
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(probe, "", { flag: "wx", mode: 0o600 });
    unlinkSync(probe);
  } catch {
    usage("Cannot write the configuration directory.");
  }
  availableProfile(path, profile);
}

async function requestJson(session: PublicSession, url: URL, body?: string) {
  const { signal } = session;
  try {
    const response = await session.fetch(url, {
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      ...(body === undefined
        ? { method: "GET", headers: { accept: "application/json" } }
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
          }),
    });
    const text = await response.text();
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      value = null;
    }
    return { status: response.status, value };
  } catch {
    if (signal.aborted)
      throw new CommandFailure({ kind: "interrupted", idempotencyKey: null });
    throw new CommandFailure({
      kind: "network",
      message: "Network request failed.",
      attempts: 1,
      ambiguous: body !== undefined,
      idempotencyKey: null,
    });
  }
}

function apiOrigin(flags: Flags, env: Environment) {
  const explicit = flags.one("api-url") ?? env.NECH_API_URL;
  if (explicit !== undefined) return endpoint(explicit).origin;
  const config = unwrap(readConfig(configPath(env)));
  const selected = flags.has("save-profile") ? undefined : flags.one("profile");
  const name = selected ?? env.NECH_PROFILE ?? config.defaultProfile;
  const profile = Object.hasOwn(config.profiles, name)
    ? config.profiles[name]
    : undefined;
  if (!profile) usage("Set the API URL with --api-url or NECH_API_URL.");
  return endpoint(profile.apiUrl).origin;
}

function redeemTemplate(value: unknown) {
  if (
    typeof value !== "string" ||
    value.split("{token}").length !== 2 ||
    !endpoint(value).pathname.split("/").includes("%7Btoken%7D")
  )
    usage("Invalid Connect redemption endpoint.");
  return value;
}

async function readManifest(
  invitation: Invitation,
  flags: Flags,
  env: Environment,
  session: PublicSession,
) {
  const url =
    invitation.url ??
    new URL(
      "/v1/connect/" + invitation.token + "/manifest",
      apiOrigin(flags, env),
    );
  const { status, value } = await requestJson(session, url);
  if (status !== 200)
    throw new CommandFailure(parseCliFailure({ status, body: value }));
  if (!isObject(value) || !isObject(value.endpoints))
    usage("Invalid Connect manifest.");
  return { manifest: value, redeemUrl: redeemTemplate(value.endpoints.redeem) };
}

function readRecord(
  file: string,
  fields: Record<string, string>,
  profile: string,
  token: string,
) {
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return;
  if (
    !info.isFile() ||
    (process.getuid &&
      ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))
  )
    usage("Unsafe Connect replay record.");
  const bytes = readFileSync(file, "utf8");
  let record: unknown;
  try {
    record = JSON.parse(bytes);
  } catch {
    usage("Invalid Connect replay record.");
  }
  if (
    !isObject(record) ||
    record.version !== 1 ||
    record.kind !== "connect-redeem" ||
    bytes.includes(token) ||
    !isObject(record.body) ||
    typeof record.profile !== "string"
  )
    usage("Invalid Connect replay record.");
  const body = record.body;
  if (
    typeof body.idempotencyKey !== "string" ||
    typeof body.displayName !== "string" ||
    typeof body.externalIdentifier !== "string" ||
    Object.entries(body).some(
      ([name, value]) =>
        !Object.hasOwn(fieldFlags, name) || typeof value !== "string",
    )
  )
    usage("Invalid Connect replay body.");
  if (
    record.profile !== profile ||
    Object.entries(fields).some(([name, value]) => body[name] !== value)
  )
    usage("Repeat the original fields and profile for this Invitation.");
  return {
    bytes,
    body,
    redeemUrl: redeemTemplate(record.redeemUrl),
    idempotencyKey: body.idempotencyKey,
  };
}

async function prepareReplay(
  invitation: Invitation,
  profile: string,
  flags: Flags,
  env: Environment,
  session: PublicSession,
) {
  const fields: Record<string, string> = {};
  for (const [name, flag] of Object.entries(fieldFlags)) {
    const value = flags.one(flag);
    if (value !== undefined) fields[name] = value;
  }
  const dir = replayDirectory(env);
  const path = {
    replayFile: join(dir, "connect-" + hash(invitation.token) + ".json"),
  };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const saved = unwrap(
    await locked(path, async () => ({
      ok: true,
      value: readRecord(path.replayFile, fields, profile, invitation.token),
    })),
  );
  if (saved) return { ...saved, path };
  if (!fields.displayName || !fields.externalIdentifier)
    usage("Pass --display-name and --external-identifier.");
  const idempotencyKey = fields.idempotencyKey ?? crypto.randomUUID();
  const body = { idempotencyKey, ...fields };
  const directApi =
    flags.has("api-url") ||
    (invitation.url === undefined && env.NECH_API_URL !== undefined);
  const redeemUrl =
    fields.idempotencyKey && directApi
      ? apiOrigin(flags, env) + "/v1/connect/{token}/redeem"
      : (await readManifest(invitation, flags, env, session)).redeemUrl;
  const bytes = JSON.stringify({
    version: 1,
    kind: "connect-redeem",
    redeemUrl,
    body,
    profile,
  });
  if (bytes.includes(invitation.token))
    usage("Remove the Invitation from the redemption fields.");
  unwrap(
    await locked(path, async () => {
      if (!writeReplayFile(path.replayFile, bytes))
        usage("Repeat the command to use the existing Connect replay record.");
      return { ok: true, value: null };
    }),
  );
  return { path, bytes, body, redeemUrl, idempotencyKey };
}

export async function runConnect(
  name: "connect inspect" | "connect redeem",
  flags: Flags,
  env: Environment,
  session: PublicSession,
): Promise<ExitCode> {
  flags.allow(
    name === "connect inspect"
      ? sourceFlags
      : [...sourceFlags, ...Object.values(fieldFlags), "save-profile"],
  );
  if (session.signal.aborted)
    throw new CommandFailure({ kind: "interrupted", idempotencyKey: null });
  const invitation = await readInvitation(flags, env, session);
  const { io } = session;
  const print = (value: unknown) =>
    io.stdout(
      JSON.stringify(value).replaceAll(invitation.token, "[REDACTED]") + "\n",
    );
  if (name === "connect inspect") {
    print((await readManifest(invitation, flags, env, session)).manifest);
    return 0;
  }
  const profile = flags.one("profile") ?? "contact";
  if (!profile) usage("Invalid profile name");
  const path = configPath(env);
  const save = flags.has("save-profile");
  if (save) checkDestination(path, profile);
  const record = await prepareReplay(invitation, profile, flags, env, session);
  const url = new URL(record.redeemUrl.replace("{token}", invitation.token));
  const retry = () =>
    io.stderr(
      "Repeat connect redeem with the same Invitation. Idempotency key: " +
        record.idempotencyKey +
        "\n",
    );
  let response;
  try {
    response = await requestJson(session, url, JSON.stringify(record.body));
  } catch (error) {
    retry();
    throw error;
  }
  const { status, value } = response;
  if (status === 429 || status >= 500) retry();
  else await removeOwn(record, session);
  if (
    status === 200 &&
    isObject(value) &&
    value.status === "already_redeemed"
  ) {
    print(value);
    io.stderr(
      "Nech shows a credential only once. Ask a channel manager to rotate it.\n",
    );
    return 0;
  }
  if (status !== 201)
    throw new CommandFailure(parseCliFailure({ status, body: value }));
  if (
    !isObject(value) ||
    value.status !== "redeemed" ||
    !isObject(value.contact) ||
    typeof value.contact.workspaceId !== "string" ||
    !isUuid(value.contact.workspaceId) ||
    !isObject(value.credential) ||
    typeof value.credential.token !== "string" ||
    !/^nech_ext_[\w-]+$/.test(value.credential.token)
  )
    usage("Invalid Connect response.");
  const { workspaceId } = value.contact;
  const { token } = value.credential;
  if (save) {
    try {
      const config = availableProfile(path, profile);
      saveConfig(path, {
        version: 1,
        defaultProfile: Object.keys(config.profiles).length
          ? config.defaultProfile
          : profile,
        profiles: {
          ...config.profiles,
          [profile]: { apiUrl: url.origin, workspaceId, token },
        },
      });
    } catch {
      print({ ...value, credential: { ...value.credential, saved: false } });
      io.stderr("Cannot save the profile. Store the credential now.\n");
      return 2;
    }
    print({ ...value, credential: { saved: true, profile } });
  } else print(value);
  if (value.contact.status === "pending_approval") io.stderr(pendingNotice);
  return 0;
}
