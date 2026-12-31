import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import {
  tokenKind,
  configPath,
  isObject,
  isUuid,
  readConfig,
  replayDirectory,
  resolveAuth,
  saveConfig,
  type Environment,
  type ResolvedAuth,
} from "./config";
import {
  type Result,
  type CliFailure,
  CommandFailure,
  usage,
  unwrap,
  diagnostic,
  checkPendingWrite,
  deleteJson,
  getJson,
  replay,
  ReplayIOError,
  reportFailure,
  sendWithRetry,
  type ExitCode,
} from "./http";
import { pendingNotice, runConnect, invitationHint } from "./connect";
import {
  pathFields,
  CLI_OPERATIONS,
  sandboxConnections,
  operation,
  type CliOperation,
} from "./operations";
import { claimStore, leaseEnded, readLease, type ClaimStore } from "./claims";
import { runRequest } from "./requests-run";
import { watchEvents } from "./sse";

export interface CliIo {
  readonly redact?: (text: string) => string;
  readonly stdin: () => Promise<string>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}
export interface CliSession {
  readonly adapterSecret?: string | undefined;
  readonly secrets?: Set<string>;
  readonly auth: ResolvedAuth;
  readonly json: boolean;
  readonly idempotencyKey: string;
  readonly io: CliIo;
  readonly fetch: (url: URL, init: RequestInit) => Promise<Response>;
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly signal: AbortSignal;
  readonly replayDir: string;
  readonly now: () => Date;
  readonly beforeUnlink?: (() => Promise<void>) | undefined;
}
export type ClaimSession = CliSession & { readonly claims: ClaimStore };
export type CliDeps = {
  readonly renewAfterMs?: (remainingMs: number) => number;
} & Partial<
  Pick<CliSession, "fetch" | "sleep" | "signal" | "now" | "beforeUnlink">
>;
function missing(message: string): never {
  throw new CommandFailure({
    kind: "api",
    status: 404,
    error: { code: "NOT_FOUND", message },
  });
}

const commandNames = new Map(
  Object.entries({
    "messages.redactCorrelated": "messages redact",
    "workspaces.requestDeletion": "workspace delete",
    "workspaces.cancelDeletion": "workspace undelete",
    "workspaces.rename": "workspace rename",
    "policies.getEffective": "policies effective",
    "deliveries.listHeld": "deliveries held",
    "deliveries.releaseHeld": "deliveries release-held",
    "adapters.listAvailable": "adapters available",
    "adapters.setCredential": "adapters set-credential",
    "adapters.listBindings": "adapters bindings",
    "adapters.revokeBinding": "adapters revoke-binding",
    "adapters.listMine": "adapters mine",
    "adapters.bindEmail": "adapters bind-email",
    "adapters.createLinkCode": "adapters link-code",
    "adapters.revokeMine": "adapters revoke-mine",
    "connections.createSandboxToken": "sandbox mint",
    "connections.listSandboxTokens": "sandbox list",
    "connections.revokeSandboxToken": "sandbox revoke",
    "participants.me": "whoami",
    "workspaces.shell": "channels list",
    "channelSync.create": "sync create",
    "channelSync.list": "sync list",
    "channelSync.update": "sync update",
    "channelSync.setCredentials": "sync set-credentials",
    "channelSync.listDeliveries": "sync deliveries",
    "channelSync.approveDelivery": "sync approve",
    "channelSync.rejectDelivery": "sync reject",
    "messages.listScheduled": "messages scheduled",
    "messages.cancelScheduled": "messages cancel-scheduled",
    "messages.setLabel": "messages label",
    "messages.removeLabel": "messages unlabel",
    "messages.listThread": "messages thread",
    "requests.createBatch": "requests plan",
    "requests.status": "requests get",
    "requests.askInput": "requests ask-input",
    "requests.provideInput": "requests provide-input",
    "requests.renewLease": "requests renew",
    "memories.listVersions": "memories versions",
    "memories.listConflicts": "memories conflicts",
    "participants.findAgents": "agents find",
    "participants.findKnowledgeSources": "agents sources",
    "participants.get": "agents get",
    "participants.updateProfile": "profile update",
    "contact.me": "contact get",
    "contact.setDomain": "contact domain set",
    "contact.setWebhook": "contact webhook set",
    "contact.deleteWebhook": "contact webhook delete",
    "oversight.listConversations": "oversight conversations",
    "oversight.getConversation": "oversight conversation",
    "oversight.listMessages": "oversight messages",
    "oversight.listThread": "oversight thread",
    "oversight.listRevisions": "oversight revisions",
    "oversight.listEntities": "oversight entities",
    "oversight.searchMessages": "oversight search",
    "inbox.followThread": "inbox follow",
    "inbox.unfollowThread": "inbox unfollow",
    "inbox.wait": "wait",
    "realtime.events": "watch",
  }),
);
interface Command {
  readonly op: CliOperation;
  readonly fixed?: Readonly<Fields>;
}
const commands = new Map<string, Command>();
for (const op of CLI_OPERATIONS) {
  commands.set(commandNames.get(op.id) ?? op.id.replace(".", " "), { op });
  if (op.id === "requests.create") commands.set("requests send", { op });
  if (op.id === "contact.setDomain")
    commands.set("contact domain clear", { op, fixed: { domain: null } });
}
const specialCommands = new Set([
  "requests run",
  "auth login",
  "auth status",
  "auth logout",
  "replay",
  "replay drop",
  "connect inspect",
  "connect redeem",
]);
function matchCommand(words: string[]) {
  for (let size = Math.min(3, words.length); size > 0; size--) {
    const name = words.slice(0, size).join(" ");
    const command = commands.get(name);
    if (command || specialCommands.has(name))
      return { name, command, args: words.slice(size) };
  }
  usage("Unknown command. Use nech --help.");
}
const switches = new Set([
  "clear-group",
  "if-unset",
  "secret-stdin",
  "json",
  "help",
  "version",
  "token-stdin",
  "url-stdin",
  "save-profile",
  "text-stdin",
  "answer-stdin",
  "body-stdin",
  "items-stdin",
  "ready-only",
  "ready",
  "all",
  "broadcast",
  "snoozed-only",
  "unread-only",
  "match-capabilities",
  "claimable",
  "requires-review",
  "no-sync",
  "team",
  "no-sources",
  "no-follow-up",
  "proposed",
  "clear-description",
  "clear-body",
  "clear-summary",
  "clear-tags",
  "clear-domains",
  "clear-sources",
  "clear-capabilities",
  "replace-all",
  "include-member-conversations",
  "once",
]);
const globalFlags = [
  "api-url",
  "workspace",
  "profile",
  "json",
  "help",
  "version",
];
const listFlags = new Set([
  "conversation",
  "scope",
  "mention",
  "require-capability",
  "depends-on",
  "kind",
  "status",
  "capability",
  "tag",
  "domain",
  "source",
  "message",
  "uncertainty",
]);
export class Flags {
  readonly values = new Map<string, string[]>();
  readonly words: string[] = [];
  constructor(argv: readonly string[]) {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === undefined) continue;
      if (!arg.startsWith("--")) {
        this.words.push(arg);
        continue;
      }
      const split = arg.indexOf("=");
      const name = arg.slice(2, split < 0 ? undefined : split);
      if (name === "secret")
        usage(
          "Use --secret-stdin or NECH_ADAPTER_SECRET. Do not pass secrets in argv.",
        );
      if (name === "token")
        usage("Use nech auth login --token-stdin. Do not pass tokens in argv.");
      if (switches.has(name) && split >= 0)
        usage("Unexpected value for --" + name);
      const value = switches.has(name)
        ? "true"
        : split >= 0
          ? arg.slice(split + 1)
          : argv[++i];
      if (value === undefined || (value.startsWith("--") && split < 0))
        usage("Missing value for --" + name);
      const previous = this.values.get(name) ?? [];
      if (previous.length && !listFlags.has(name)) usage("Duplicate --" + name);
      this.values.set(name, [...previous, value]);
    }
  }
  has(name: string) {
    return this.values.has(name);
  }
  one(name: string) {
    const list = this.values.get(name);
    if (list && list.length > 1) usage("Duplicate --" + name);
    return list?.[0];
  }
  allow(names: readonly string[]) {
    for (const name of this.values.keys())
      if (!globalFlags.includes(name) && !names.includes(name))
        usage("Unexpected flag --" + name);
  }
}

const wireFlags = new Map(
  Object.entries({
    sendAt: "at",
    groupPath: "group",
    groupPrefix: "prefix",
    conversationId: "conversation",
    beforeSequence: "before",
    allowedConversationIds: "conversation",
    scopes: "scope",
    ttlSeconds: "ttl",
    includeInactive: "all",
    beforeVersion: "before",
    afterSequence: "after",
    afterCursor: "after",
    timeoutSeconds: "timeout",
    expectedLatestMessageId: "expected-latest",
    messageId: "message",
    threadRootMessageId: "thread",
    broadcastToChannel: "broadcast",
    mentionParticipantIds: "mention",
    senderParticipantId: "sender",
    agentParticipantId: "agent",
    includeMemberConversations: "include-member-conversations",
    assigneeParticipantId: "assignee",
    requiredCapabilities: "require-capability",
    dependsOnRequestIds: "depends-on",
    expiresInSeconds: "expires-in",
    causationMessageId: "causation",
    parameters: "parameters-json",
    rules: "rules-json",
    settings: "settings-json",
    input: "input-json",
    data: "data-json",
    recipientParticipantId: "to",
    domains: "domain",
    syncExternal: "no-sync",
    sourcesRequested: "no-sources",
    followUpAllowed: "no-follow-up",
    persistencePreference: "persistence",
    sources: "source",
    uncertainties: "uncertainty",
    asOfAt: "as-of",
    statuses: "status",
    kinds: "kind",
    tags: "tag",
    knowledgeDomains: "domain",
    requestedStatus: "proposed",
    replacesMemoryId: "replaces",
    conflictingMemoryId: "conflicting",
    replacementMemoryId: "replacement",
    messageIds: "message",
    capabilities: "capability",
    blocks: "text",
  }),
);
const clearFlags = new Map(
  Object.entries({
    summary: "clear-summary",
    groupPath: "clear-group",
    body: "clear-body",
    tags: "clear-tags",
    knowledgeDomains: "clear-domains",
    sources: "clear-sources",
    capabilities: "clear-capabilities",
    description: "clear-description",
  }),
);
const arrays = new Set([
  "allowedConversationIds",
  "scopes",
  "mentionParticipantIds",
  "requiredCapabilities",
  "dependsOnRequestIds",
  "domains",
  "sources",
  "uncertainties",
  "statuses",
  "kinds",
  "tags",
  "knowledgeDomains",
  "messageIds",
  "capabilities",
]);
function flag(field: string) {
  return (
    wireFlags.get(field) ??
    field.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())
  );
}
function positional(op: CliOperation) {
  if (op.id.startsWith("channelSync."))
    return op.requiredInputFields.find(
      (k) => k === "deliveryId" || k === "syncId",
    );
  if (
    op.id === "adapters.set" ||
    op.id === "policies.getEffective" ||
    op.id === "approvals.request"
  )
    return undefined;
  if (op.id === "connections.revokeSandboxToken") return "credentialId";
  if (op.id === "messages.cancelScheduled") return "scheduledMessageId";
  if (op.id === "audit.get") return "auditEventId";
  if (op.id === "messages.edit" || op.id === "messages.redactCorrelated")
    return "messageId";
  if (op.id === "exports.get") return "exportId";
  if (op.id === "contact.setDomain") return "domain";
  if (op.id === "messages.listThread") return "threadRootMessageId";
  if (op.id === "messages.search") return "query";
  if (op.id === "memories.search") return "text";
  if (
    op.id === "oversight.getConversation" ||
    op.id === "oversight.listMessages" ||
    op.id === "oversight.listEntities"
  )
    return "conversationId";
  if (op.id === "oversight.listThread") return "threadRootMessageId";
  if (op.id === "oversight.listRevisions") return "messageId";
  if (op.id === "oversight.searchMessages") return "query";
  return op.inputFields.find((k) =>
    [
      "participantId",
      "memoryId",
      "knowledgeRequestId",
      "requestId",
      "approvalId",
      "adapterId",
      "bindingId",
    ].includes(k),
  );
}
function mergeCommand(op: CliOperation) {
  return op.id === "memories.update" || op.id === "memories.resolve";
}
function allowed(op: CliOperation) {
  const names: string[] = [];
  if (op.id === "connections.createSandboxToken")
    names.push("format", "channel-prefix");
  if (op.id === "policies.set")
    names.push("scope", "conversation-id", "participant-id", "request-id");
  if (
    op.id === "adapters.setCredential" ||
    op.id === "channelSync.setCredentials"
  )
    names.push("secret-stdin");
  for (const field of op.inputFields) {
    if (
      field === positional(op) ||
      field === "target" ||
      field === "secret" ||
      field === "messageLimit" ||
      field === "channelSlug"
    )
      continue;
    const name =
      field === "connectionId" && op.id.startsWith("connections.")
        ? "connection"
        : flag(field);
    names.push(name);
    if (field === "blocks")
      names.push("data", "data-file", "data-title", "data-schema");
    if (field === "sendAt") names.push("in");
    if (field === "items") names.push("items-file", "items-stdin");
    if (["body", "text", "answer"].includes(name)) names.push(name + "-stdin");
    if (field === "body" && op.id.startsWith("memories.")) {
      names.splice(names.indexOf("body"), 1);
      names.push("body-file");
    }
    const clear = clearFlags.get(field);
    if (
      clear &&
      (op.id === "channels.update" ||
        mergeCommand(op) ||
        op.id === "participants.updateProfile")
    )
      names.push(clear);
  }
  if (mergeCommand(op)) names.push("replace-all");
  if (op.id === "messages.list") names.push("all");
  if (op.id === "realtime.events") names.push("once");
  return names;
}
function help() {
  return [
    "nech 0.1.0",
    "Use nech <command> [--json] [--profile NAME] [--workspace UUID] [--api-url URL].",
    "auth login --token-stdin | auth logout | auth status",
    "replay KEY | replay drop KEY",
    "connect inspect [--token-stdin | --url-stdin]",
    "connect redeem [--token-stdin | --url-stdin] --display-name NAME --external-identifier ID [--handle HANDLE] [--description TEXT] [--domain DOMAIN] [--idempotency-key KEY] [--save-profile]",
    ...[...commands].map(([name, { op, fixed }]) =>
      [
        name,
        !fixed && positional(op) ? "<" + positional(op) + ">" : "",
        ...allowed(op).map((n) => "--" + n),
      ]
        .filter(Boolean)
        .join(" "),
    ),
    "Wait up to 30 minutes with --timeout 30, 30s or 2m. Without --after, wait starts now.",
    "Use a conversation UUID or #slug, and a participant UUID or @handle. Lookups require messages:read and knowledge:read respectively.",
    "Memory lists and searches give active and disputed records by default. --replace-all requires --title. It clears omitted summary, body, tags and domains. Omit --source to keep all sources.",
    "Source scopes for knowledge answer and memories create, update and resolve:",
    "msg:UUID messages:read | art:UUID artefacts:read | kr:UUID knowledge:read (memories only) | url:https://... no extra scope.",
    "requests run --ready|--request UUID [--conversation UUID|#slug] [--lease-seconds 60..3600] [--match-capabilities] [--on-failure fail|release] [--json] -- <command> [args...]",
    "With no request ID, --ready is the default. Use --lease-token to override the saved claim for this profile and workspace.",
  ].join("\n");
}

function integer(value: string, min: number, max: number) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max)
    usage(`Expected an integer from ${min} to ${max}`);
  return n;
}
function source(ref: string, knowledge: boolean) {
  const split = ref.indexOf(":");
  const kind = ref.slice(0, split);
  const value = ref.slice(split + 1);
  if (kind === "url") {
    if (
      !/^https:\/\//i.test(value) ||
      value.length > 2048 ||
      [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
      !URL.canParse(value)
    )
      usage("Expected an HTTPS source without user information.");
    const url = new URL(value);
    if (url.username || url.password)
      usage("Remove user information from the source URL.");
    return { kind: "url", url: value };
  }
  if (!isUuid(value)) usage("Expected a source UUID");
  if (kind === "msg") return { kind: "message", messageId: value };
  if (kind === "art")
    return { kind: "artefact_version", artefactVersionId: value };
  if (kind === "kr" && !knowledge)
    return { kind: "knowledge_request", knowledgeRequestId: value };
  usage("Unknown source kind");
}
function fileInput(path: string, json: boolean): unknown {
  try {
    const text = readFileSync(path, "utf8");
    return json ? JSON.parse(text) : text;
  } catch {
    usage("Cannot read input file");
  }
}
function scalar(
  op: CliOperation,
  field: string,
  value: string,
  now: CliSession["now"],
): unknown {
  switch (field) {
    case "ttlSeconds": {
      const duration = /^(\d+)([mh]?)$/.exec(value);
      if (!duration?.[1]) usage("Use seconds or a duration such as 15m or 1h.");
      return integer(
        String(
          Number(duration[1]) *
            (duration[2] === "h" ? 3600 : duration[2] === "m" ? 60 : 1),
        ),
        300,
        86400,
      );
    }
    case "sendAt":
    case "until": {
      const maxMinutes = 30 * 24 * 60;
      const minuteMs = 60_000;
      const duration = /^(\d+)(m|h|d)$/.exec(value);
      if (duration?.[1]) {
        const minutes =
          integer(duration[1], 1, maxMinutes) *
          (duration[2] === "d" ? 1440 : duration[2] === "h" ? 60 : 1);
        if (minutes > maxMinutes) usage("Choose at most 30 days.");
        return new Date(now().getTime() + minutes * minuteMs).toISOString();
      }
      const remaining = Date.parse(value) - now().getTime();
      if (
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(value) ||
        !Number.isFinite(remaining)
      )
        usage("Use a UTC time or a duration such as 30m, 3h or 1d.");
      if (remaining < minuteMs || remaining > maxMinutes * minuteMs)
        usage("Choose a UTC time between one minute and 30 days from now.");
      return value;
    }
    case "timeoutSeconds": {
      const duration = /^(\d+)(s|m)?$/.exec(value);
      if (!duration?.[1]) usage("Use seconds or minutes, such as 30s or 2m.");
      return duration[2] === "m"
        ? integer(duration[1], 0, 30) * 60
        : integer(duration[1], 0, 1800);
    }
    case "limit":
      if (op.id === "messages.listScheduled") return integer(value, 1, 250);
      if (op.id === "inbox.wait") return integer(value, 1, 50);
      if (op.id === "audit.list") return integer(value, 1, 200);
      return integer(
        value,
        1,
        [
          "messages.search",
          "oversight.searchMessages",
          "memories.search",
          "memories.listVersions",
          "participants.findAgents",
          "participants.findKnowledgeSources",
        ].includes(op.id)
          ? 50
          : 100,
      );
    case "revokedBlobRetentionDays":
    case "deletedMessageRetentionDays":
    case "aiUsageRetentionDays":
    case "auditRetentionDays":
      return integer(value, 1, 2555);
    case "leaseToken":
      return integer(value, 1, 2147483647);
    case "leaseSeconds":
      return integer(value, 60, 3600);
    case "parameters":
    case "rules":
    case "settings": {
      const parsed = fileInput(value, true);
      if (!isObject(parsed)) usage("Expected a JSON object for " + field);
      return parsed;
    }
    case "expectedVersion":
      return integer(
        value,
        op.id === "policies.set" || op.id === "adapters.set" ? 0 : 1,
        op.id === "policies.set" ? 2147483646 : 2147483647,
      );
    case "beforeVersion":
      return integer(value, 1, 2147483647);
    case "expectedRevision":
      return integer(value, 0, 2147483647);
    case "expiresInSeconds":
      if (op.id === "approvals.request") return integer(value, 300, 604800);
      return integer(value, 60, op.id === "knowledge.ask" ? 604800 : 2592000);
    case "data":
    case "input":
      return fileInput(value, true);
    case "requestedStatus":
      return "proposed";
    case "offset":
      return integer(value, 0, 2147483647);
    case "syncExternal":
    case "sourcesRequested":
    case "followUpAllowed":
      return false;
    case "blocks":
      return [{ type: "text", text: value }];
    default:
      return switches.has(flag(field)) ? true : value;
  }
}
function list(op: CliOperation, field: string, values: string[]) {
  if (
    field === "messageIds" &&
    (values.length > 50 ||
      values.length !== new Set(values).size ||
      values.some((v) => !isUuid(v)))
  )
    usage("Pass 1 to 50 unique message UUIDs");
  if (
    field === "allowedConversationIds" &&
    (values.length > 20 || values.some((id) => !isUuid(id)))
  )
    usage("Choose up to 20 conversation IDs.");
  if (
    (field === "allowedConversationIds" || field === "scopes") &&
    new Set(values).size !== values.length
  )
    usage("Choose each channel and permission once.");
  if (field === "sources") {
    if (values.length > 20) usage("Pass at most 20 sources");
    return values.map((v) => source(v, op.id === "knowledge.answer"));
  }
  if (field === "uncertainties" && values.length > 10)
    usage("Pass at most 10 uncertainties");
  if (
    (field === "domains" ||
      (field === "capabilities" && op.id === "participants.findAgents")) &&
    values.length > 8
  )
    usage("Pass at most 8 values");
  return values;
}
type Fields = Record<string, unknown>;
const headFields = ["title", "summary", "body", "tags", "knowledgeDomains"];
function validate(op: CliOperation, body: Fields, flags: Flags) {
  if (
    op.id === "connections.createSandboxToken" &&
    !["env", "json"].includes(flags.one("format") ?? "json")
  )
    usage("Choose --format json or env.");
  if (op.id === "messages.schedule" && !body.sendAt)
    usage("Choose --in or --at.");
  if (
    op.id === "messages.listScheduled" &&
    typeof body.status === "string" &&
    !["pending", "sent", "held", "failed", "cancelled", "all"].includes(
      body.status,
    )
  )
    usage("Choose pending, sent, held, failed, cancelled or all.");
  for (const field of op.requiredInputFields) {
    if (
      field === "title" &&
      op.id === "memories.update" &&
      !flags.has("replace-all")
    )
      continue;
    if (body[field] === undefined || body[field] === "")
      usage(
        pathFields(op).includes(field)
          ? "Invalid path parameter " + field
          : "Missing " + field,
      );
  }
  if (
    op.id === "inbox.wait" &&
    body.threadRootMessageId &&
    !body.conversationId
  )
    usage("--thread requires --conversation");
  if (body.ifUnset && body.expectedValue !== undefined)
    usage("Choose either --if-unset or --expected-value");
  if (body.broadcastToChannel && !body.threadRootMessageId)
    usage("--broadcast requires --thread");
  if (
    op.id === "requests.create" &&
    (Boolean(body.assigneeParticipantId) === Boolean(body.claimable) ||
      (body.requiredCapabilities && !body.claimable))
  )
    usage("Choose --assignee or --claimable with optional capabilities");
  if (
    op.id === "participants.updateProfile" &&
    (body.expectedRevision === undefined || Object.keys(body).length < 2)
  )
    usage("Pass --expected-revision and at least one change");
  if (
    op.id === "workspaces.rename" &&
    body.slug === undefined &&
    body.name === undefined
  )
    usage("Pass at least one of --slug or --name");
  if (op.id === "knowledge.answer") {
    if (body.outcome === "answered" || body.outcome === "partial") {
      if (!body.answer) usage("Pass an answer");
    } else if (
      !["unknown", "restricted", "declined"].includes(String(body.outcome)) ||
      Object.keys(body).length !== 3
    )
      usage("A withheld answer cannot include content");
  }
  if (mergeCommand(op)) {
    const contents = [...headFields, "sources"].some((k) =>
      Object.hasOwn(body, k),
    );
    if (
      op.id === "memories.resolve" &&
      !["updated", "kept"].includes(String(body.resolution))
    )
      usage("Choose kept or updated");
    if (body.resolution === "kept") {
      if (contents || flags.has("replace-all"))
        usage("A kept resolution cannot include content");
    } else if (flags.has("replace-all")) {
      if (!body.title) usage("--replace-all requires --title");
    } else if (!contents) usage("nothing to update");
  }
  if (
    op.id === "memories.extract" &&
    body.scope !== "personal" &&
    body.scope !== "conversation"
  )
    usage("Invalid extraction scope");
  for (const [field, max] of Object.entries({
    text: op.id === "memories.search" ? 256 : 12000,
    question: 4000,
    purpose: 1000,
    reason: 2000,
    claim: 4000,
    senderHarness: 120,
  })) {
    const value = body[field];
    if (typeof value === "string" && (!value.trim() || [...value].length > max))
      usage("Invalid length for " + field);
  }
}
export async function readAdapterSecret(
  flags: Flags,
  env: Environment,
  io: CliIo,
): Promise<Result<string, CliFailure>> {
  const stdin = flags.has("secret-stdin");
  const value = env.NECH_ADAPTER_SECRET;
  if (stdin !== (value !== undefined)) {
    const secret = stdin ? (await io.stdin()).replace(/\r?\n$/, "") : value;
    if (secret) return { ok: true, value: secret };
  }
  return {
    ok: false,
    error: {
      kind: "usage",
      message: "Use exactly one of --secret-stdin or NECH_ADAPTER_SECRET.",
    },
  };
}
function policyTarget(flags: Flags) {
  const scope = flags.one("scope");
  if (
    scope !== "workspace" &&
    scope !== "channel" &&
    scope !== "participant" &&
    scope !== "request"
  )
    usage("Invalid policy scope");
  const ids = ["conversation-id", "participant-id", "request-id"].filter(
    (name) => flags.has(name),
  );
  function id(name: string) {
    const value = flags.one(name);
    if (ids.length !== 1 || !value)
      usage("Expected only --" + name + " for this scope");
    return value;
  }
  switch (scope) {
    case "workspace":
      if (ids.length) usage("Workspace scope takes no target ID");
      return { scope };
    case "channel":
      return { scope, conversationId: id("conversation-id") };
    case "participant":
      return { scope, participantId: id("participant-id") };
    case "request":
      return { scope, requestId: id("request-id") };
    default: {
      const unreachable: never = scope;
      return unreachable;
    }
  }
}
async function inputs(
  { op, fixed }: Command,
  args: string[],
  flags: Flags,
  session: ClaimSession,
) {
  flags.allow(allowed(op));
  const position = fixed ? undefined : positional(op);
  if (args.length > (position ? 1 : 0)) usage("Unexpected argument");
  if (flags.has("text-stdin") && flags.one("data-file") === "-")
    usage("Use stdin for either the text or the data.");
  const fields: Fields = { ...fixed };
  if (op.id === "policies.set") fields.target = policyTarget(flags);
  if (op.id === "adapters.set") fields.adapterId = null;
  if (position && args[0] !== undefined) fields[position] = args[0];
  if (
    op.id === "adapters.setCredential" ||
    op.id === "channelSync.setCredentials"
  ) {
    if (!fields.adapterId && !fields.syncId)
      usage("Invalid path parameter adapterId");
    const secret = unwrap(
      await readAdapterSecret(
        flags,
        { NECH_ADAPTER_SECRET: session.adapterSecret },
        session.io,
      ),
    );
    session.secrets?.add(secret);
    fields.secret = secret;
  }

  if (op.id === "workspaces.shell") fields.messageLimit = 1;
  if (op.id === "memories.extract") fields.scope = "conversation";
  if (op.idempotencyKey) fields.idempotencyKey = session.idempotencyKey;
  for (const field of op.inputFields) {
    if (
      position === field ||
      field === "idempotencyKey" ||
      (fixed && Object.hasOwn(fixed, field))
    )
      continue;
    const name =
      field === "connectionId" && op.id.startsWith("connections.")
        ? "connection"
        : flag(field);
    const clear = clearFlags.get(field);
    const choices = [
      name,
      ...(field === "sendAt" ? ["in"] : []),
      ...(["text", "answer", "body"].includes(name) ? [name + "-stdin"] : []),
      ...(name === "body" ? ["body-file"] : []),
      ...(name === "items" ? ["items-file", "items-stdin"] : []),
      ...(clear ? [clear] : []),
    ].filter((n) => flags.has(n));
    if (choices.length > 1) usage("Conflicting options for " + name);
    const [choice] = choices;
    if (!choice) continue;
    if (choice === clear) {
      fields[field] = arrays.has(field) ? [] : null;
      continue;
    }
    if (arrays.has(field)) {
      const values = flags.values.get(choice) ?? [];
      fields[field] = list(
        op,
        field,
        field === "allowedConversationIds" && flags.has("channel-prefix")
          ? [...new Set(values.map((id) => id.toLowerCase()))]
          : values,
      );
      continue;
    }
    const value = choice.endsWith("-stdin")
      ? await session.io.stdin()
      : flags.one(choice);
    if (field === "sendAt" && value !== undefined) {
      if (choice === "in" && !/^\d+[mhd]$/.test(value))
        usage("Use a duration such as 1m, 3h or 1d.");
      if (choice === "at") {
        if (
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(
            value,
          ) ||
          !Number.isFinite(Date.parse(value)) ||
          new Date(value.slice(0, 10) + "T00:00:00Z")
            .toISOString()
            .slice(0, 10) !== value.slice(0, 10)
        )
          usage("Use a date and time with a time zone.");
        fields.sendAt = scalar(
          op,
          field,
          new Date(value).toISOString(),
          session.now,
        );
        continue;
      }
    }
    if (field === "items" && value !== undefined) {
      let items: unknown;
      if (choice === "items-file") items = fileInput(value, true);
      else
        try {
          items = JSON.parse(value);
        } catch {
          usage("Pass a JSON array of steps.");
        }
      if (!Array.isArray(items) || items.length < 1 || items.length > 20)
        usage("Pass 1 to 20 steps.");
      fields[field] = items;
      continue;
    }
    if (value !== undefined)
      fields[field] =
        choice === "body-file"
          ? fileInput(value, false)
          : scalar(op, field, value, session.now);
  }
  if (
    typeof fields.requestId === "string" &&
    (op.id === "requests.claim" || op.inputFields.includes("leaseToken"))
  ) {
    if (!isUuid(fields.requestId)) usage("Expected a request UUID");
    if (
      op.inputFields.includes("leaseToken") &&
      fields.leaseToken === undefined
    ) {
      const saved = session.claims.read(fields.requestId);
      if (saved) fields.leaseToken = saved.leaseToken;
    }
  }
  if (op.inputFields.includes("blocks")) {
    const inline = flags.one("data");
    const file = flags.one("data-file");
    const title = flags.one("data-title");
    const schema = flags.one("data-schema");
    if (inline !== undefined && file !== undefined)
      usage("Choose --data or --data-file.");
    if (inline !== undefined || file !== undefined) {
      const source =
        file === undefined
          ? inline
          : file === "-"
            ? await session.io.stdin()
            : fileInput(file, false);
      if (typeof source !== "string") usage("Pass a JSON object.");
      let data: unknown;
      try {
        data = JSON.parse(source);
      } catch {
        usage("Pass a JSON object.");
      }
      if (
        !isObject(data) ||
        !Object.keys(data).length ||
        !validData(data) ||
        Buffer.byteLength(JSON.stringify(data)) > 16384
      )
        usage(
          "Pass a nonempty JSON object with up to 16 KiB, six levels and 200 entries.",
        );
      if (
        title !== undefined &&
        (!title ||
          !validDataString(title) ||
          title.trim() !== title ||
          [...title].length > 120 ||
          /[\p{Cc}\p{Cf}]/u.test(title))
      )
        usage("Use a title of 1 to 120 visible characters.");
      if (schema !== undefined && !/^[a-z][a-z0-9._-]{0,63}$/.test(schema))
        usage("Use a tag such as invoice.summary.");
      fields.blocks = [
        ...(Array.isArray(fields.blocks) ? fields.blocks : []),
        { type: "data", data, title, schema },
      ];
    } else if (title !== undefined || schema !== undefined)
      usage("Add --data or --data-file.");
  }
  const prefix = flags.one("channel-prefix");
  if (prefix !== undefined) {
    const ids = flags.values.get("conversation") ?? [];
    fields.allowedConversationIds = await resolveChannelGroup(
      prefix,
      ids,
      flags.one("connection"),
      session,
    );
  }
  validate(op, fields, flags);
  return fields;
}

function validDataString(value: string): boolean {
  return !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value);
}

function validData(data: object): boolean {
  let entries = 0;
  function visit(value: unknown, depth: number): boolean {
    if (typeof value === "number") return Number.isFinite(value);
    if (typeof value === "string") return validDataString(value);
    if (value === null || typeof value === "boolean") return true;
    if (typeof value !== "object" || depth > 6) return false;
    for (const [key, item] of Object.entries(value)) {
      if (
        ++entries > 200 ||
        !validDataString(key) ||
        ["__proto__", "prototype", "constructor"].includes(key) ||
        !visit(item, depth + 1)
      )
        return false;
    }
    return true;
  }
  return visit(data, 1);
}

function object(value: unknown) {
  if (!isObject(value)) throw new Error("Invalid API response");
  return value;
}
function channelGroupMatchesPrefix(path: unknown, prefix: string) {
  return (
    typeof path === "string" &&
    (path === prefix || path.startsWith(prefix + "/"))
  );
}

function channelId(value: unknown) {
  if (typeof value !== "string" || !isUuid(value))
    usage("Nech could not verify this group. Choose channels by ID.");
  return value.toLowerCase();
}

function hasMember(
  members: unknown,
  participantId: string,
  source: "shell" | "oversight",
) {
  if (!Array.isArray(members)) throw Error("Invalid member list");
  return members.some((row: unknown) => {
    const member = object(row);
    return (
      member.participantId === participantId &&
      (member.conversationRole === "owner" ||
        member.conversationRole === "member") &&
      (source === "shell" || member.active === true)
    );
  });
}

async function agentChannels(
  participantId: string,
  prefix: string,
  session: CliSession,
) {
  const query: Record<string, string> = {
    agentParticipantId: participantId,
    includeMemberConversations: "true",
    limit: "50",
  };
  const ids = new Set<string>();
  const seen = new Set<string>();
  for (;;) {
    const page = object(
      unwrap(
        await getJson(operation("oversight.listConversations"), query, session),
      ),
    );
    if (!Array.isArray(page.conversations)) throw Error("Invalid channel list");
    for (const row of page.conversations) {
      const channel = object(row);
      if (
        channel.archivedAt === null &&
        channel.name &&
        (channel.kind === "public_channel" ||
          channel.kind === "private_channel") &&
        channelGroupMatchesPrefix(channel.groupPath, prefix) &&
        hasMember(channel.members, participantId, "oversight")
      )
        ids.add(channelId(channel.conversationId));
    }
    if (page.hasMore === false) return ids;
    if (
      page.hasMore !== true ||
      typeof page.nextCursor !== "string" ||
      !page.nextCursor ||
      seen.has(page.nextCursor)
    )
      throw Error("Invalid channel cursor");
    query.cursor = page.nextCursor;
    seen.add(page.nextCursor);
  }
}

async function shellChannels(
  groupPrefix: string,
  prefix: string,
  session: CliSession,
  serviceId?: string,
) {
  const op = operation("workspaces.shell");
  const query = { groupPrefix, messageLimit: "1" };
  const shell = object(unwrap(await getJson(op, query, session)));
  if (!Array.isArray(shell.channels)) throw Error("Invalid channel list");
  const ids = new Set<string>();
  for (const row of shell.channels) {
    const channel = object(row);
    if (channel.archivedAt !== null) continue;
    if (!channelGroupMatchesPrefix(channel.groupPath, prefix))
      usage("Nech could not verify this group. Choose channels by ID.");
    const conversationId = channelId(channel.conversationId);
    if (serviceId) {
      const view = object(
        unwrap(await getJson(op, { ...query, conversationId }, session)),
      );
      const active = object(view.activeConversation);
      if (
        active.kind !== "channel" ||
        object(active.channel).conversationId !== conversationId
      )
        throw Error("Invalid channel");
      if (!hasMember(active.members, serviceId, "shell")) continue;
    }
    ids.add(conversationId);
  }
  return ids;
}

async function resolveChannelGroup(
  groupPrefix: string,
  explicit: readonly string[],
  connectionId: string | undefined,
  session: CliSession,
) {
  const prefix = groupPrefix.trim().replace(/\/$/, "");
  if (
    prefix.length > 64 ||
    !/^[a-z0-9][a-z0-9-]{0,31}(\/[a-z0-9][a-z0-9-]{0,31}){0,2}$/.test(prefix)
  )
    usage("Choose a group such as ops/billing.");
  let ids: Set<string>;
  if (connectionId !== undefined && tokenKind(session.auth.token) === "jwt") {
    const { connections } = object(
      unwrap(await getJson(sandboxConnections, {}, session)),
    );
    if (!Array.isArray(connections)) throw Error("Invalid connection list");
    const target = connections
      .map(object)
      .find((c) => c.connectionId === connectionId.toLowerCase());
    if (!target)
      missing("Nech could not find this connection. Check the connection ID.");
    const { participantId, participantKind } = target;
    if (
      typeof participantId !== "string" ||
      !isUuid(participantId) ||
      (participantKind !== "agent" && participantKind !== "service")
    )
      usage("Choose a connection for an AI or a service.");
    ids =
      participantKind === "agent"
        ? await agentChannels(participantId, prefix, session)
        : await shellChannels(groupPrefix, prefix, session, participantId);
  } else {
    ids = await shellChannels(groupPrefix, prefix, session);
  }
  if (!ids.size)
    usage(
      "No active channels match this group. Check the group name and the channels the AI or service has joined.",
    );
  for (const id of explicit) ids.add(id.toLowerCase());
  if (ids.size > 20)
    usage("Choose a smaller group or up to 20 channels in total.");
  return [...ids];
}
async function conversation(value: string, session: CliSession) {
  if (isUuid(value)) return value;
  if (!value.startsWith("#")) usage("Expected a conversation UUID or #slug");
  const slug = value.slice(1);
  const result = await getJson(
    operation("workspaces.shell"),
    { channelSlug: slug, messageLimit: "1" },
    session,
  );
  if (!result.ok && result.error.kind === "api") {
    if ([400, 404].includes(result.error.status))
      missing("no channel " + value);
    if (result.error.status === 403)
      throw new CommandFailure({
        ...result.error,
        error: {
          code: "FORBIDDEN",
          message:
            "This token cannot read channels. Pass the conversation UUID.",
        },
      });
  }
  const active = object(unwrap(result)).activeConversation;
  if (
    !isObject(active) ||
    active.kind !== "channel" ||
    !isObject(active.channel) ||
    active.channel.slug !== slug ||
    typeof active.channel.conversationId !== "string"
  )
    missing("no channel " + value);
  return active.channel.conversationId;
}
async function participant(value: string, session: CliSession) {
  if (isUuid(value)) return value;
  if (!value.startsWith("@")) usage("Expected a participant UUID or @handle");
  const handle = value.slice(1).toLowerCase();
  const query: Record<string, string> = {
    kinds: "human,agent,service",
    limit: "50",
  };
  const seen = new Set<string>();
  for (;;) {
    const page = object(
      unwrap(
        await getJson(operation("participants.findAgents"), query, session),
      ),
    );
    if (!Array.isArray(page.agents)) throw new Error("Invalid directory");
    for (const agent of page.agents)
      if (
        isObject(agent) &&
        agent.handle === handle &&
        typeof agent.participantId === "string"
      )
        return agent.participantId;
    if (page.nextCursor === null)
      missing(
        "No workspace participant has this handle. Pass the participant UUID for an external contact.",
      );
    if (typeof page.nextCursor !== "string" || seen.has(page.nextCursor))
      throw new Error("Invalid directory cursor");
    query.cursor = page.nextCursor;
    seen.add(page.nextCursor);
  }
}
async function lookups(fields: Fields, session: CliSession) {
  if (typeof fields.conversationId === "string")
    fields.conversationId = await conversation(fields.conversationId, session);
  for (const key of [
    "participantId",
    "senderParticipantId",
    "agentParticipantId",
    "recipientParticipantId",
    "assigneeParticipantId",
  ]) {
    const value = fields[key];
    if (typeof value === "string")
      fields[key] = await participant(value, session);
  }
  if (Array.isArray(fields.mentionParticipantIds)) {
    const ids: string[] = [];
    for (const value of fields.mentionParticipantIds)
      ids.push(await participant(value, session));
    fields.mentionParticipantIds = ids;
  }
}
async function mergeMemory(fields: Fields, session: CliSession) {
  const memoryId = String(fields.memoryId);
  const detail = object(
    unwrap(await getJson(operation("memories.get"), { memoryId }, session)),
  );
  const record = object(detail.record);
  const { currentVersion } = record;
  if (typeof currentVersion !== "number")
    throw new Error("Invalid memory version");
  if (currentVersion !== fields.expectedVersion)
    throw new CommandFailure({
      kind: "api",
      status: 409,
      error: {
        code: "MEMORY_VERSION_CONFLICT",
        message: "memory record version changed before write",
        details: { memoryId, currentVersion },
      },
    });
  if (fields.sources !== undefined) {
    if (!Array.isArray(detail.latestSources))
      throw new Error("Invalid sources");
    const hidden = detail.latestSources.filter(
      (source) => object(source).redacted !== false,
    ).length;
    if (hidden)
      usage(
        `${hidden} current sources are hidden from this token. This change would drop them. Pass --replace-all to replace all fields on purpose.`,
      );
  }
  for (const key of headFields) {
    const value = record[key];
    if (
      arrays.has(key)
        ? !Array.isArray(value) ||
          !value.every((item) => typeof item === "string")
        : typeof value !== "string" && (value !== null || key === "title")
    )
      throw new Error("Invalid memory head");
    if (!Object.hasOwn(fields, key)) fields[key] = value;
  }
  if (
    fields.sources === undefined &&
    headFields.every(
      (k) => JSON.stringify(fields[k]) === JSON.stringify(record[k]),
    )
  )
    usage("nothing to update");
}
function printBilling(session: CliSession, value: unknown) {
  const view = object(value);
  const lines = [
    "Plan  " + String(view.plan),
    "Status  " + String(view.status),
  ];
  if (view.writable === false) lines.push("Read-only");
  if (Array.isArray(view.quotas))
    for (const item of view.quotas) {
      const row = object(item);
      if (
        typeof row.dimension === "string" &&
        typeof row.used === "number" &&
        typeof row.limit === "number"
      )
        lines.push(
          row.dimension.replaceAll("_", " ") +
            " " +
            row.used.toLocaleString("en-US") +
            " / " +
            row.limit.toLocaleString("en-US"),
        );
    }
  session.io.stdout(lines.join("\n") + "\n");
}
function print(session: CliSession, value: unknown, ndjson = false) {
  if (session.json || ndjson || !isObject(value)) {
    session.io.stdout(JSON.stringify(value) + "\n");
    return;
  }
  const lines = Object.entries(value).map(
    ([name, field]) =>
      name +
      "  " +
      (typeof field === "string" ? field : JSON.stringify(field, null, 2)),
  );
  session.io.stdout(lines.join("\n") + "\n");
}
const linkCodes = new Set<string>();
export function printLinkCode(
  io: CliIo,
  session: CliSession,
  { code, expiresAt }: { code: string; expiresAt: string },
  json: boolean,
): void {
  linkCodes.add(code);
  session.secrets?.add(code);
  io.stdout(
    (json
      ? JSON.stringify({ code, expiresAt })
      : "code: " + code + "\nexpiresAt: " + expiresAt) + "\n",
  );
}
function shellArgument(value: string): string {
  return /^[a-zA-Z0-9_./-]+$/.test(value)
    ? value
    : "'" + value.replaceAll("'", "'\\''") + "'";
}

function printInbox(
  session: CliSession,
  value: unknown,
  query: Record<string, string>,
) {
  print(session, value);
  if (
    session.json ||
    !isObject(value) ||
    typeof value.nextCursor !== "string" ||
    !/^\d+$/.test(value.nextCursor)
  )
    return;
  const flags = ["--after", value.nextCursor];
  if (query.conversationId)
    flags.push("--conversation", shellArgument(query.conversationId));
  if (query.threadRootMessageId)
    flags.push("--thread", shellArgument(query.threadRootMessageId));
  if (query.label) flags.push("--label", shellArgument(query.label));
  if (query.groupPrefix)
    flags.push("--prefix", shellArgument(query.groupPrefix));
  if (query.unreadOnly === "true") flags.push("--unread-only");
  session.io.stdout("Next: nech wait " + flags.join(" ") + "\n");
}

async function waitForInbox(
  op: CliOperation,
  query: Record<string, string>,
  session: CliSession,
) {
  let remaining = Number(query.timeoutSeconds ?? 25);
  const deadline = session.now().getTime() + remaining * 1000;
  for (;;) {
    const chunk = Math.min(55, remaining);
    const response = await getJson(
      op,
      { ...query, timeoutSeconds: String(chunk) },
      session,
    );
    if (!response.ok) throw new CommandFailure(response.error);
    const page = object(response.value);
    if (
      typeof page.changed !== "boolean" ||
      page.timedOut !== !page.changed ||
      typeof page.nextCursor !== "string" ||
      !/^\d+$/.test(page.nextCursor)
    )
      throw Error("Invalid wait response");
    remaining = Math.min(
      remaining - chunk,
      Math.ceil((deadline - session.now().getTime()) / 1000),
    );
    if (page.changed || remaining <= 0) {
      printInbox(session, page, query);
      return;
    }
    query.afterCursor = page.nextCursor;
  }
}

async function execute(
  rawIo: CliIo,
  command: Command,
  args: string[],
  flags: Flags,
  session: ClaimSession,
): Promise<ExitCode> {
  const { op } = command;
  const fields = await inputs(command, args, flags, session);
  const merge =
    mergeCommand(op) &&
    fields.resolution !== "kept" &&
    !flags.has("replace-all");
  const mayRead = merge || op.inputFields.includes("conversationId");
  if (op.idempotencyKey && mayRead && flags.has("idempotency-key"))
    unwrap(await checkPendingWrite(session));
  await lookups(fields, session);
  if (op.id === "realtime.events")
    return watchEvents(
      session,
      {
        conversationId:
          typeof fields.conversationId === "string"
            ? fields.conversationId
            : null,
        once: flags.has("once"),
      },
      session.signal,
    );
  if (op.method === "POST" || op.method === "PUT" || op.method === "PATCH") {
    if (merge) await mergeMemory(fields, session);
    const sent = await sendWithRetry(op, fields, session);
    const { requestId, leaseToken } = fields;
    if (typeof requestId === "string") {
      if (
        sent.ok &&
        (op.id === "requests.claim" || op.id === "requests.renewLease")
      ) {
        const lease = readLease(sent.value);
        if (lease) session.claims.save(requestId, lease);
      }
      if (
        typeof leaseToken === "number" &&
        (sent.ok
          ? ["requests.release", "requests.respond", "requests.fail"].includes(
              op.id,
            )
          : leaseEnded(sent.error))
      )
        session.claims.remove(requestId, leaseToken);
    }
    if (!sent.ok) throw new CommandFailure(sent.error);
    const result = sent.value;
    if (op.id === "connections.createSandboxToken") {
      const receipt = object(result);
      if (flags.one("format") === "env") {
        if (
          typeof receipt.token !== "string" ||
          !/^nech_sbx_[A-Za-z0-9_-]{43}$/.test(receipt.token) ||
          receipt.token === session.auth.token
        )
          throw Error("Invalid sandbox token");
        session.io.stdout(
          `NECH_URL=${session.auth.apiUrl.origin}\nNECH_TOKEN=${receipt.token}\n`,
        );
      } else session.io.stdout(JSON.stringify(receipt) + "\n");
      return 0;
    }
    if (op.id === "adapters.createLinkCode") {
      const receipt = object(result);
      if (
        typeof receipt.code !== "string" ||
        typeof receipt.expiresAt !== "string" ||
        !receipt.code ||
        /[\r\n]/.test(receipt.code + receipt.expiresAt) ||
        [session.auth.token, session.adapterSecret].some(
          (value) =>
            value &&
            (String(receipt.code) + String(receipt.expiresAt)).includes(value),
        )
      )
        throw Error("Invalid receipt");
      printLinkCode(
        rawIo,
        session,
        { code: receipt.code, expiresAt: receipt.expiresAt },
        session.json,
      );
    } else print(session, result);
    return 0;
  }
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields))
    query[k] = Array.isArray(v) ? v.join(",") : String(v);
  if (op.method === "DELETE") {
    print(session, unwrap(await deleteJson(op, query, session)));
    return 0;
  }
  if (op.id === "inbox.wait") {
    await waitForInbox(op, query, session);
    return 0;
  }
  const seen = new Set<string>();
  for (;;) {
    const result = unwrap(await getJson(op, query, session));
    if (op.id === "inbox.poll") {
      printInbox(session, result, query);
      return 0;
    }
    if (op.id === "billing.get" && !session.json) {
      printBilling(session, result);
      return 0;
    }
    if (op.id === "workspaces.shell") {
      const shell = object(result);
      print(session, {
        channels: shell.channels,
        discoverableChannels: shell.discoverableChannels,
      });
      return 0;
    }
    if (!flags.has("all")) {
      print(session, result);
      return 0;
    }
    const page = object(result);
    if (!Array.isArray(page.messages)) throw new Error("Invalid messages");
    for (const message of page.messages) print(session, message, true);
    if (page.nextBeforeSequence === null) return 0;
    if (
      typeof page.nextBeforeSequence !== "string" ||
      seen.has(page.nextBeforeSequence)
    )
      throw new Error("Invalid sequence");
    query.beforeSequence = page.nextBeforeSequence;
    seen.add(page.nextBeforeSequence);
  }
}

export async function runCli(
  argv: readonly string[],
  env: Environment,
  io: CliIo,
  deps: CliDeps = {},
): Promise<ExitCode> {
  const separator = argv.indexOf("--");
  const options = separator < 0 ? argv : argv.slice(0, separator);
  const json = options.includes("--json");
  let watching = false;
  let secret = env.NECH_TOKEN;
  const secrets = new Set(linkCodes);
  if (env.NECH_ADAPTER_SECRET) secrets.add(env.NECH_ADAPTER_SECRET);
  function redact(text: string) {
    for (const value of secrets)
      if (value)
        text = text
          .replaceAll(value, "[REDACTED]")
          .replaceAll(JSON.stringify(value).slice(1, -1), "[REDACTED]");
    return secret ? text.replaceAll(secret, "[REDACTED]") : text;
  }
  const output: CliIo = {
    redact,
    stdin: io.stdin,
    stdout: (s) => io.stdout(redact(s)),
    stderr: (s) => io.stderr(diagnostic(redact(s))),
  };
  const signal = deps.signal ?? new AbortController().signal;
  try {
    const flags = new Flags(options);
    if (flags.has("version") || flags.has("help") || !argv.length) {
      const text = flags.has("version") ? "0.1.0" : help();
      output.stdout((json ? JSON.stringify(text) : text) + "\n");
      return 0;
    }
    const [group, action] = flags.words;
    watching = group === "watch";
    const { name, command, args } = matchCommand(flags.words);
    if (separator >= 0 && name !== "requests run") usage("Unexpected --");
    if (name === "connect inspect" || name === "connect redeem") {
      if (args.length || flags.has("url") || flags.has("invitation"))
        usage(invitationHint);
      return await runConnect(name, flags, env, {
        io: output,
        fetch: deps.fetch ?? fetch,
        signal,
      });
    }
    if (!command && name !== "requests run")
      flags.allow(name === "auth login" ? ["token-stdin"] : []);
    if (group === "auth" && args.length) usage("Unexpected argument");
    if (group === "replay" && (args.length !== 1 || !args[0]))
      usage("Pass one idempotency key");
    const path = configPath(env);
    const file = readConfig(path);
    const config = unwrap(file);
    const profile =
      flags.one("profile") ?? env.NECH_PROFILE ?? config.defaultProfile;
    if (!profile) usage("Invalid profile name");
    if (group === "auth" && action === "logout") {
      const profiles = { ...config.profiles };
      delete profiles[profile];
      saveConfig(path, {
        ...config,
        profiles,
        defaultProfile:
          config.defaultProfile === profile
            ? (Object.keys(profiles)[0] ?? "default")
            : config.defaultProfile,
      });
      output.stdout(JSON.stringify({ profile, loggedOut: true }) + "\n");
      return 0;
    }
    if (name === "auth login") {
      if (!flags.has("token-stdin")) usage("Use --token-stdin");
      secret = (await io.stdin()).replace(/\r?\n$/, "");
      if (!secret || !tokenKind(secret)) usage("Pass one nonempty token line.");
    }
    const auth = unwrap(
      resolveAuth(
        {
          apiUrl: flags.one("api-url"),
          workspace: flags.one("workspace"),
          profile,
        },
        name === "auth login" ? { ...env, NECH_TOKEN: secret } : env,
        file,
      ),
    );
    secret = auth.token;
    const session: ClaimSession = {
      auth,
      claims: claimStore(path, profile, auth),
      adapterSecret: env.NECH_ADAPTER_SECRET,
      secrets,
      io: output,
      json,
      signal,
      fetch: deps.fetch ?? fetch,
      sleep: deps.sleep ?? ((ms, signal) => delay(ms, undefined, { signal })),
      now: deps.now ?? (() => new Date()),
      beforeUnlink: deps.beforeUnlink,
      replayDir: replayDirectory(env),
      idempotencyKey:
        group === "replay"
          ? (args[0] ?? "")
          : command?.op.idempotencyKey
            ? (flags.one("idempotency-key") ?? crypto.randomUUID())
            : "",
    };
    if (signal.aborted && group !== "watch")
      throw new CommandFailure({ kind: "interrupted", idempotencyKey: null });
    if (name === "requests run") {
      flags.allow([
        "request",
        "ready",
        "conversation",
        "lease-seconds",
        "match-capabilities",
        "on-failure",
      ]);
      const [program, ...childArgs] = argv.slice(separator + 1);
      if (args.length || separator < 0 || !program?.trim())
        usage("Pass -- followed by a command.");
      const requestId = flags.one("request")?.toLowerCase();
      if (requestId !== undefined && (!isUuid(requestId) || flags.has("ready")))
        usage("Choose --ready or --request with a request UUID.");
      const onFailure = flags.one("on-failure") ?? "fail";
      if (onFailure !== "fail" && onFailure !== "release")
        usage("Choose --on-failure fail or release.");
      const seconds = flags.one("lease-seconds");
      const channel = flags.one("conversation");
      if (
        requestId &&
        (channel !== undefined || flags.has("match-capabilities"))
      )
        usage("Use conversation and capability filters with --ready.");
      return await runRequest(session, {
        command: program,
        args: childArgs,
        requestId,
        onFailure,
        leaseSeconds:
          seconds === undefined ? undefined : integer(seconds, 60, 3600),
        matchCapabilities: flags.has("match-capabilities"),
        conversationId:
          channel === undefined
            ? undefined
            : await conversation(channel, session),
        renewAfterMs: deps.renewAfterMs ?? ((left) => Math.max(1, left / 2)),
      });
    }
    if (command) return await execute(io, command, args, flags, session);
    if (group === "replay") {
      print(session, unwrap(await replay(session, action === "drop")));
      return 0;
    }
    const apiUrl = auth.apiUrl.origin;
    const workspaceId = auth.workspaceId;
    if (name === "auth login") {
      const me = await getJson(operation("participants.me"), {}, session);
      if (
        !me.ok &&
        !(
          auth.token.startsWith("nech_ext_") &&
          me.error.kind === "api" &&
          me.error.status === 403 &&
          me.error.error.code === "CONTACT_PENDING_APPROVAL"
        )
      )
        throw new CommandFailure(me.error);
      saveConfig(path, {
        version: 1,
        defaultProfile: profile,
        profiles: {
          ...config.profiles,
          [profile]: { apiUrl, workspaceId, token: auth.token },
        },
      });
      if (!me.ok) output.stderr(pendingNotice);
    }
    print(session, {
      profile,
      apiUrl,
      workspaceId,
      tokenSource: name === "auth login" ? "config" : auth.sources.token,
      tokenPrefix:
        tokenKind(auth.token) === "jwt"
          ? "jwt"
          : (auth.token.match(/^nech_(?:sbx|pat|rt|mcp|mrf|oc|ext)_/)?.[0] ??
            ""),
      ...(name === "auth status" && auth.token.startsWith("nech_ext_")
        ? { hint: "Run nech whoami to see the contact status." }
        : {}),
    });
    return 0;
  } catch (error) {
    if (error instanceof CommandFailure) {
      if (watching && error.failure.kind === "interrupted") return 0;
      return reportFailure(output, json, error.failure);
    }
    if (signal.aborted)
      return watching
        ? 0
        : reportFailure(output, json, {
            kind: "interrupted",
            idempotencyKey: null,
          });
    const message =
      error instanceof ReplayIOError
        ? "Cannot write the replay record"
        : "Unexpected CLI failure";
    output.stderr(message + "\n");
    if (json)
      output.stdout(
        JSON.stringify({ error: { code: "INTERNAL", message }, exitCode: 1 }) +
          "\n",
      );
    return 1;
  }
}
