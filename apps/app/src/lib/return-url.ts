import { AGENT_PRESET_SLUGS, WORKFLOW_STATUS_TAGS } from "@nech/contracts";
import { statuses } from "./approvals-model";
import { buildWorkHref } from "./old-work-addresses";
import { buildPeopleHref, readPeopleAddress } from "./people-address";
import { SETTINGS_RULE_PANES } from "./rules-for-ai-panes";
import { UUID_PATTERN } from "./uuid-pattern";

export { UUID_PATTERN };
export const DEFAULT_AUTH_RETURN_PATH = "/";

export const WORKSPACE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
export const CHANNEL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

const PICTURE_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d{1,2}$/i;

const WORKSPACE_PATH_PATTERN = /^\/w\/([a-z0-9][a-z0-9-]{1,62})$/;
const WORK_PATH_PATTERN = /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/work$/;
const WORKSPACE_CONTACTS_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/contacts$/;
const PEOPLE_PATH_PATTERN = /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/agents$/;

const detailFields = {
  approvals: "approvalId",
  governance: "",
  settings: null,
  adapters: "",
  connections: "",
  requests: "requestId",
  artefacts: "artefactId",
  handoffs: "handoffId",
  billing: "",
  activity: "auditEventId",
  knowledge: "knowledgeRequestId",
  memory: "memoryId",
  communications: "",
  chats: "",
};
export const oversightConversationTabs = [
  "messages",
  "requests",
  "handoffs",
  "approvals",
  "knowledge",
  "memory",
  "artefacts",
  "members",
  "instructions",
] as const;
export const oversightConversationKinds = [
  "all",
  "dm",
  "group_dm",
  "public_channel",
  "private_channel",
] as const;
export const conversationViews = [
  "threads",
  "tasks",
  "knowledge",
  "memory",
  "members",
  "instructions",
  "audit",
] as const;
export function workspaceTarget(
  path: string,
  query: Readonly<Record<string, string | readonly string[] | undefined>>,
) {
  const values = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (typeof value === "string") values.set(key, value);
  return sanitizeReturnUrl(path + "?" + values);
}
const WORKSPACE_CHANNEL_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/channels\/([a-z0-9][a-z0-9-]{0,62})$/;
const WORKSPACE_DM_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/dm\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const WORKSPACE_COMMUNICATIONS_DETAIL_PATH_PATTERN =
  /^\/w\/([a-z0-9][a-z0-9-]{1,62})\/communications\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const ENCODED_TRAVERSAL_PATTERN = /%(?:2f|5c|2e)/i;

function hasUnsafeControlOrBackslash(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

export function sanitizeReturnUrl(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) {
    return DEFAULT_AUTH_RETURN_PATH;
  }
  const trimmed = raw.trim();
  const rawPath = trimmed.replace(/[?#].*/s, "");
  if (
    trimmed === "" ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    hasUnsafeControlOrBackslash(trimmed) ||
    ENCODED_TRAVERSAL_PATTERN.test(rawPath) ||
    rawPath.includes("..")
  ) {
    return DEFAULT_AUTH_RETURN_PATH;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "http://nech.local");
  } catch {
    return DEFAULT_AUTH_RETURN_PATH;
  }

  if (parsed.origin !== "http://nech.local") {
    return DEFAULT_AUTH_RETURN_PATH;
  }

  if (parsed.pathname === "/") {
    return "/";
  }

  if (parsed.pathname === "/onboarding") {
    return "/onboarding";
  }

  if (parsed.pathname === "/invite/continue") {
    return "/invite/continue";
  }

  if (parsed.pathname === "/oauth/continue") {
    return "/oauth/continue";
  }

  const contacts = WORKSPACE_CONTACTS_PATH_PATTERN.exec(parsed.pathname);
  if (contacts?.[1] !== undefined)
    return buildPeopleHref(contacts[1], { show: "guests" });

  const people = PEOPLE_PATH_PATTERN.exec(parsed.pathname);
  if (people?.[1] !== undefined) {
    const { searchParams } = parsed;
    const single = [...searchParams].filter(
      ([key]) => searchParams.getAll(key).length === 1,
    );
    return buildPeopleHref(
      people[1],
      readPeopleAddress(Object.fromEntries(single)),
    );
  }

  const work = WORK_PATH_PATTERN.exec(parsed.pathname);
  if (work?.[1] !== undefined)
    return buildWorkHref(work[1], Object.fromEntries(parsed.searchParams));

  const kept = new URLSearchParams();
  const keepId = (key: string) => {
    const values = parsed.searchParams.getAll(key);
    const id = values[0];
    if (values.length === 1 && id && UUID_PATTERN.test(id))
      kept.set(key, id.toLowerCase());
  };
  const keepPicture = (key: string) => {
    const values = parsed.searchParams.getAll(key);
    const picture = values[0];
    if (values.length === 1 && picture && PICTURE_KEY_PATTERN.test(picture))
      kept.set(key, picture.toLowerCase());
  };
  const keepEnum = (key: string, options: readonly string[]) => {
    const values = parsed.searchParams.getAll(key);
    const value = values[0];
    if (values.length === 1 && value && options.includes(value))
      kept.set(key, value);
  };
  const target = (path: string) => (kept.size === 0 ? path : path + "?" + kept);
  for (const [view, key] of Object.entries(detailFields)) {
    if (
      parsed.pathname.endsWith("/" + view) &&
      WORKSPACE_PATH_PATTERN.test(parsed.pathname.slice(0, -view.length - 1))
    ) {
      if (view === "memory")
        keepEnum("scope", ["personal", "conversation", "workspace"]);
      if (view === "activity") {
        keepEnum("tab", ["audit", "retention", "exports", "deletion"]);
        for (const field of ["eventType", "entityType", "from", "to"]) {
          const values = parsed.searchParams.getAll(field);
          const value = values[0];
          const valid =
            field === "from" || field === "to"
              ? /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value ?? "") &&
                Number.isFinite(Date.parse(value ?? ""))
              : /^[a-z][a-z0-9_.-]{0,127}$/i.test(value ?? "");
          if (values.length === 1 && value && valid) kept.set(field, value);
        }
        for (const field of [
          "conversationId",
          "entityId",
          "actorParticipantId",
        ])
          keepId(field);
      }
      if (view === "billing") keepEnum("checkout", ["success", "cancel"]);
      if (key) keepId(key);
      if (view === "artefacts") keepId("picture");
      if (view === "knowledge") keepPicture("heldPicture");
      if (view === "approvals") {
        keepId("conversationId");
        keepEnum("tab", ["awaiting", "requested", "all"]);
        keepEnum("status", statuses);
      }
      if (view === "settings") keepEnum("open", ["rules"]);
      if (view === "governance" || view === "settings") {
        keepEnum("scope", ["workspace", "channel", "participant", "request"]);
        keepId("conversationId");
        keepId("requestId");
        keepId("participantId");
        keepEnum("rule", SETTINGS_RULE_PANES);
      }
      if (view === "connections") {
        keepEnum("tab", ["connections", "deliveries", "held"]);
        keepEnum("new", ["1"]);
        keepEnum("preset", AGENT_PRESET_SLUGS);
        keepId("agent");
      }
      if (view === "communications") {
        keepEnum("kind", oversightConversationKinds);
        keepId("agent");
        keepEnum("includeMine", ["true"]);
      }
      return target(parsed.pathname);
    }
  }
  const commDetail = WORKSPACE_COMMUNICATIONS_DETAIL_PATH_PATTERN.exec(
    parsed.pathname,
  );
  if (commDetail && commDetail[1] && commDetail[2]) {
    keepEnum("tab", oversightConversationTabs);
    keepId("thread");
    if (kept.has("thread")) keepId("message");
    return target(
      `/w/${commDetail[1]}/communications/${commDetail[2].toLowerCase()}`,
    );
  }
  const dm = WORKSPACE_DM_PATH_PATTERN.exec(parsed.pathname);
  if (WORKSPACE_CHANNEL_PATH_PATTERN.test(parsed.pathname) || dm) {
    keepEnum(
      "view",
      dm ? conversationViews.filter((v) => v !== "audit") : conversationViews,
    );
    if (!dm && kept.get("view") === "instructions") keepId("ai");
    keepPicture("picture");
    keepId("thread");
    if (kept.has("thread")) {
      keepId("message");
      keepPicture("threadPicture");
    }
    return target(
      dm?.[2] ? "/w/" + dm[1] + "/dm/" + dm[2].toLowerCase() : parsed.pathname,
    );
  }
  if (WORKSPACE_PATH_PATTERN.test(parsed.pathname)) {
    const channel = parsed.searchParams.get("channel");
    if (channel !== null) {
      return CHANNEL_SLUG_PATTERN.test(channel)
        ? `${parsed.pathname}?channel=${encodeURIComponent(channel)}`
        : parsed.pathname;
    }
    keepEnum("whose", ["all"]);
    keepId("ai");
    keepId("in");
    keepEnum("stage", WORKFLOW_STATUS_TAGS);
    keepId("report");
    if (kept.has("report")) keepPicture("heldPicture");
    return target(parsed.pathname);
  }

  return DEFAULT_AUTH_RETURN_PATH;
}
