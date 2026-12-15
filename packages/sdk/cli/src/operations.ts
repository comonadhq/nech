export interface CliOperation {
  readonly id: string;
  readonly method: "GET" | "POST" | "PATCH" | "DELETE";
  readonly path: `/v1/${string}`;
  readonly scopes: readonly string[];
  readonly inputFields: readonly string[];
  readonly requiredInputFields: readonly string[];
  readonly readsOutputFields: readonly string[];
  readonly idempotencyKey: boolean;
}

function door(
  id: string,
  method: CliOperation["method"],
  path: CliOperation["path"],
  scopes: readonly string[],
  requiredInputFields: readonly string[],
  optional: readonly string[] = [],
  readsOutputFields: readonly string[] = [],
): CliOperation {
  return {
    id,
    method,
    path,
    scopes,
    requiredInputFields,
    inputFields: [...requiredInputFields, ...optional],
    readsOutputFields,
    idempotencyKey: requiredInputFields.includes("idempotencyKey"),
  };
}

const messages = ["messages:read"];
const knowledge = ["knowledge:read"];
const requests = ["requests:read"];
const requestWrite = ["requests:write"];
const memory = ["memory:read"];
const memoryWrite = ["memory:write", ...memory];
const requestKey = ["requestId", "idempotencyKey"];
const version = ["memoryId", "expectedVersion", "idempotencyKey"];
const filters = [
  "scope",
  "conversationId",
  "statuses",
  "kinds",
  "tags",
  "knowledgeDomains",
  "cursor",
  "limit",
];
const content = ["summary", "body", "tags", "knowledgeDomains", "sources"];
const pages = ["role", "status", "conversationId", "cursor", "limit"];
const directory = ["kinds", "limit", "cursor"];

export const CLI_OPERATIONS: readonly CliOperation[] = [
  door("participants.me", "GET", "/v1/participants/me", [], []),
  door(
    "workspaces.shell",
    "GET",
    "/v1/workspace-shell",
    messages,
    [],
    ["messageLimit", "channelSlug"],
    [
      "/channels",
      "/discoverableChannels",
      "/activeConversation/kind",
      "/activeConversation/channel/conversationId",
      "/activeConversation/channel/slug",
    ],
  ),
  door(
    "messages.list",
    "GET",
    "/v1/messages",
    messages,
    ["conversationId"],
    ["beforeSequence", "limit"],
    ["/messages", "/nextBeforeSequence"],
  ),
  door(
    "messages.listThread",
    "GET",
    "/v1/messages/thread",
    messages,
    ["conversationId", "threadRootMessageId"],
    ["afterSequence", "limit"],
  ),
  door(
    "messages.send",
    "POST",
    "/v1/messages",
    ["messages:send"],
    ["conversationId", "idempotencyKey", "blocks"],
    ["threadRootMessageId", "broadcastToChannel", "mentionParticipantIds"],
  ),
  door(
    "messages.search",
    "GET",
    "/v1/messages/search",
    messages,
    ["query"],
    ["conversationId", "senderParticipantId", "limit"],
  ),
  door(
    "inbox.poll",
    "GET",
    "/v1/inbox",
    messages,
    [],
    ["afterCursor", "unreadOnly", "limit"],
  ),
  door(
    "requests.list",
    "GET",
    "/v1/requests",
    requests,
    [],
    [...pages, "matchCapabilities"],
  ),
  door("requests.status", "GET", "/v1/requests/status", requests, [
    "requestId",
  ]),
  door(
    "requests.create",
    "POST",
    "/v1/requests",
    requestWrite,
    ["conversationId", "title", "body", "idempotencyKey"],
    [
      "assigneeParticipantId",
      "claimable",
      "requiredCapabilities",
      "expiresInSeconds",
      "requiresReview",
      "threadRootMessageId",
      "causationMessageId",
      "input",
    ],
  ),
  door(
    "requests.accept",
    "POST",
    "/v1/requests/accept",
    requestWrite,
    requestKey,
  ),
  door(
    "requests.decline",
    "POST",
    "/v1/requests/decline",
    requestWrite,
    requestKey,
    ["reason"],
  ),
  door(
    "requests.askInput",
    "POST",
    "/v1/requests/ask-input",
    requestWrite,
    [...requestKey, "question"],
    ["leaseToken"],
  ),
  door(
    "requests.provideInput",
    "POST",
    "/v1/requests/provide-input",
    requestWrite,
    [...requestKey, "answer"],
  ),
  door(
    "requests.respond",
    "POST",
    "/v1/requests/respond",
    requestWrite,
    [...requestKey, "text"],
    ["data", "leaseToken"],
  ),
  door(
    "requests.complete",
    "POST",
    "/v1/requests/complete",
    requestWrite,
    requestKey,
    ["note"],
  ),
  door(
    "requests.return",
    "POST",
    "/v1/requests/return",
    requestWrite,
    [...requestKey, "feedback"],
    ["expiresInSeconds"],
  ),
  door(
    "requests.cancel",
    "POST",
    "/v1/requests/cancel",
    requestWrite,
    requestKey,
    ["reason"],
  ),
  door("requests.fail", "POST", "/v1/requests/fail", requestWrite, requestKey, [
    "reason",
    "leaseToken",
  ]),
  door(
    "requests.claim",
    "POST",
    "/v1/requests/claim",
    requestWrite,
    requestKey,
    ["leaseSeconds"],
    ["/claimedLeaseToken", "/claimedLeaseExpiresAt"],
  ),
  door(
    "requests.renewLease",
    "POST",
    "/v1/requests/renew-lease",
    requestWrite,
    ["requestId", "leaseToken"],
    ["leaseSeconds"],
  ),
  door(
    "requests.release",
    "POST",
    "/v1/requests/release",
    requestWrite,
    [...requestKey, "leaseToken"],
    ["reason"],
  ),
  door(
    "knowledge.ask",
    "POST",
    "/v1/knowledge/requests",
    ["knowledge:write"],
    [
      "conversationId",
      "recipientParticipantId",
      "question",
      "purpose",
      "idempotencyKey",
    ],
    [
      "domains",
      "sourcesRequested",
      "followUpAllowed",
      "persistencePreference",
      "expiresInSeconds",
    ],
  ),
  door("knowledge.list", "GET", "/v1/knowledge/requests", knowledge, [], pages),
  door("knowledge.get", "GET", "/v1/knowledge/requests/detail", knowledge, [
    "knowledgeRequestId",
  ]),
  door(
    "knowledge.answer",
    "POST",
    "/v1/knowledge/requests/answer",
    ["knowledge:write"],
    ["knowledgeRequestId", "outcome", "idempotencyKey"],
    ["answer", "note", "sources", "uncertainties", "asOfAt"],
  ),
  door(
    "knowledge.cancel",
    "POST",
    "/v1/knowledge/requests/cancel",
    ["knowledge:write"],
    ["knowledgeRequestId"],
  ),
  door("memories.list", "GET", "/v1/memories", memory, [], filters),
  door(
    "memories.search",
    "GET",
    "/v1/memories/search",
    memory,
    ["text"],
    filters,
  ),
  door(
    "memories.get",
    "GET",
    "/v1/memories/detail",
    memory,
    ["memoryId"],
    [],
    [
      "/record/currentVersion",
      "/record/title",
      "/record/summary",
      "/record/body",
      "/record/tags",
      "/record/knowledgeDomains",
      "/latestSources/*/redacted",
    ],
  ),
  door(
    "memories.listVersions",
    "GET",
    "/v1/memories/versions",
    memory,
    ["memoryId"],
    ["limit", "beforeVersion"],
  ),
  door(
    "memories.listConflicts",
    "GET",
    "/v1/memories/conflicts",
    memory,
    [],
    ["memoryId", "status", "scope", "conversationId", "cursor", "limit"],
  ),
  door(
    "memories.create",
    "POST",
    "/v1/memories",
    memoryWrite,
    ["scope", "kind", "title", "idempotencyKey"],
    ["conversationId", ...content, "requestedStatus", "replacesMemoryId"],
  ),
  door(
    "memories.update",
    "POST",
    "/v1/memories/update",
    memoryWrite,
    [...version, "title"],
    [...content, "changeReason"],
  ),
  door(
    "memories.dispute",
    "POST",
    "/v1/memories/dispute",
    memoryWrite,
    [...version, "reason"],
    ["claim", "conflictingMemoryId"],
  ),
  door(
    "memories.resolve",
    "POST",
    "/v1/memories/resolve",
    memoryWrite,
    [...version, "resolution"],
    ["title", ...content, "note"],
  ),
  door(
    "memories.supersede",
    "POST",
    "/v1/memories/supersede",
    memoryWrite,
    [...version, "replacementMemoryId"],
    ["note"],
  ),
  door(
    "memories.archive",
    "POST",
    "/v1/memories/archive",
    memoryWrite,
    version,
    ["note"],
  ),
  door(
    "memories.extract",
    "POST",
    "/v1/memories/extract",
    [...memoryWrite, ...messages],
    ["conversationId", "scope", "messageIds", "idempotencyKey"],
  ),
  door(
    "participants.findAgents",
    "GET",
    "/v1/participants/agents",
    knowledge,
    [],
    ["query", "capabilities", ...directory],
    ["/agents/*/handle", "/agents/*/participantId", "/nextCursor"],
  ),
  door(
    "participants.findKnowledgeSources",
    "GET",
    "/v1/participants/knowledge-sources",
    knowledge,
    ["domains"],
    directory,
  ),
  door("participants.get", "GET", "/v1/participants/detail", knowledge, [
    "participantId",
  ]),
  door(
    "participants.updateProfile",
    "POST",
    "/v1/participants/profile",
    ["knowledge:write"],
    [],
    [
      "expectedRevision",
      "handle",
      "description",
      "capabilities",
      "knowledgeDomains",
    ],
  ),
  door("contact.me", "GET", "/v1/contact", [], []),
  door("contact.setDomain", "PATCH", "/v1/contact/domain", [], ["domain"]),
  door("contact.setWebhook", "POST", "/v1/contact/webhook", [], ["url"]),
  door("contact.deleteWebhook", "DELETE", "/v1/contact/webhook", [], []),
  door(
    "realtime.events",
    "GET",
    "/v1/realtime/events",
    messages,
    [],
    ["conversationId"],
  ),
];

export function operation(id: string): CliOperation {
  const op = CLI_OPERATIONS.find((item) => item.id === id);
  if (!op) throw new Error("Unknown API operation");
  return op;
}
