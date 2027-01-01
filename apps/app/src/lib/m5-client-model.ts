import {
  isDataBlock,
  removeHiddenCharacters,
  WAITING_STATUSES,
  REPORT_TAGS,
  WORKFLOW_STATUS_TAGS,
} from "@nech/contracts";
import type * as Dto from "@nech/contracts";
import { isParticipantScopeDto } from "./connections-model";
import {
  array,
  bool,
  exact,
  handle,
  id,
  integer,
  nonBlank,
  nonNegative,
  nullable,
  oneOf,
  optional,
  parser,
  positive,
  sequence,
  string,
  tag,
  timestamp,
  type Guard,
} from "./dto-guards";
import {
  isMemoryKind,
  isMemoryStatus,
  isRedactionReason,
  parseRequestSummary,
} from "./m4-client-model";
import { isRecord } from "./shared";
import {
  parseConversationMessage,
  type WebConversationMessage,
} from "./workspace-shell-model";

const idempotencyKey = nonBlank(256);
const note = optional(nonBlank(2000));
const page = { hasMore: bool, nextCursor: nullable(nonBlank(512)) };
const paging = {
  limit: optional(integer(1, 100)),
  cursor: optional(nonBlank(512)),
};

type ListInput =
  | Dto.FindAgentsInputDto
  | Dto.ListAgentReportsInputDto
  | Dto.FindKnowledgeSourcesInputDto
  | Dto.ListMessagesInputDto
  | Dto.ListKnowledgeRequestsInputDto
  | Dto.ListMemoriesInputDto
  | Dto.MemorySearchInputDto
  | Dto.ListMemoryVersionsInputDto
  | Dto.ListMemoryConflictsInputDto;

export function buildListQuery(input: ListInput): URLSearchParams {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined)
      query.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  return query;
}

export function memoryFilterKey(
  filters: Dto.ListMemoriesInputDto | Dto.MemorySearchInputDto,
): string {
  const query = buildListQuery(filters);
  query.delete("cursor");
  query.delete("limit");
  query.sort();
  return query.toString();
}

function queryParser<T extends ListInput>(check: Guard<T>) {
  return (input: unknown): T | undefined => {
    if (!(input instanceof URLSearchParams))
      return check(input) ? input : undefined;
    const fields: Record<string, unknown> = {};
    for (const [key, raw] of input) {
      if (Object.hasOwn(fields, key) || key === "__proto__") return undefined;
      if (["limit", "beforeVersion"].includes(key)) {
        if (!/^[1-9]\d*$/.test(raw)) return undefined;
        fields[key] = Number(raw);
      } else if (
        key === "includeWaiting" ||
        key === "includeHeld" ||
        key === "includeSteps" ||
        key === "includeFact"
      ) {
        if (raw !== "true") return undefined;
        fields[key] = true;
      } else if (
        [
          "kinds",
          "statuses",
          "tags",
          "domains",
          "knowledgeDomains",
          "capabilities",
        ].includes(key)
      ) {
        fields[key] = raw.split(",");
      } else fields[key] = raw;
    }
    return check(fields) ? fields : undefined;
  };
}

const discoveryKind = oneOf("human", "agent", "service");
const profileFields = {
  participantId: id,
  active: bool,
  displayName: string,
  handle,
  kind: oneOf("human", "agent", "service", "external_contact"),
  role: oneOf("owner", "admin", "member", "contact"),
  ownerParticipantId: nullable(id),
  profileRevision: nonNegative,
  description: nullable(string),
  capabilities: array(tag, 32),
  knowledgeDomains: array(tag, 32),
  primaryProvider: optional(nullable(string)),
};
const participant = exact<Dto.ParticipantProfileDto>(profileFields);
const discovery = {
  ...paging,
  kinds: optional(array(discoveryKind, 3, 1)),
  limit: optional(integer(1, 50)),
};
const reportAi = {
  participantId: id,
  displayName: string,
  kind: oneOf("agent", "service", "external_contact"),
  primaryProvider: nullable(string),
  ownerParticipantId: nullable(id),
  ownerDisplayName: nullable(string),
};
export const reportConversation = {
  conversationId: id,
  kind: oneOf("public_channel", "private_channel", "dm", "group_dm"),
  channelSlug: nullable(string),
  channelName: nullable(string),
  archived: bool,
};
const waitingItem = exact<Dto.WaitingItemDto>({
  itemId: id,
  kind: oneOf("approval", "request", "handoff", "knowledge_request"),
  status: oneOf(...WAITING_STATUSES),
  side: oneOf("asker", "asked"),
  title: string,
  about: nullable(string),
  from: exact<Dto.WaitingItemDto["from"]>({
    ...reportAi,
    kind: oneOf("human", "agent", "service", "external_contact"),
  }),
  conversation: exact<Dto.WaitingItemDto["conversation"]>(reportConversation),
  originMessageId: nullable(id),
  newestAt: timestamp,
  closesAt: nullable(timestamp),
  isPeerGone: bool,
  question: nullable(string),
  answer: nullable(string),
  isAnswerCut: bool,
});
const heldText = exact<Dto.HeldTextDto>({
  heldTextId: id,
  form: oneOf("answer", "message"),
  ai: exact<Dto.HeldTextDto["ai"]>(reportAi),
  asker: exact<Dto.HeldTextDto["asker"]>({
    ...reportAi,
    kind: oneOf("human", "agent", "service", "external_contact"),
  }),
  conversation: exact<Dto.HeldTextDto["conversation"]>(reportConversation),
  title: nullable(string),
  originMessageId: nullable(id),
  newestAt: timestamp,
  closesAt: timestamp,
});
export const parseListAgentReportsInput = queryParser(
  exact<Dto.ListAgentReportsInputDto>({
    audience: optional(oneOf("mine", "all")),
    includeWaiting: optional(oneOf(true)),
    includeHeld: optional(oneOf(true)),
    includeSteps: optional(oneOf(true)),
    aiParticipantId: optional(id),
    conversationId: optional(id),
    stage: optional(oneOf(...WORKFLOW_STATUS_TAGS)),
    ...paging,
  }),
);
type ReportHistoryDto = NonNullable<Dto.AgentReportDto["history"]>;
const reportHistory = exact<ReportHistoryDto>({
  steps: array(
    exact<ReportHistoryDto["steps"][number]>({
      tag: oneOf(...REPORT_TAGS),
      name: nullable(string),
      rounds: nonNegative,
      firstAt: timestamp,
      lastAt: timestamp,
    }),
  ),
  silences: array(
    exact<ReportHistoryDto["silences"][number]>({
      from: timestamp,
      to: timestamp,
    }),
  ),
  lastFromAiAt: nullable(timestamp),
  isComplete: bool,
});
export const parseListAgentReportsResponse = parser(
  exact<Dto.ListAgentReportsResponseDto>({
    observedAt: timestamp,
    reports: array(
      exact<Dto.AgentReportDto>({
        rootMessageId: id,
        ai: exact<Dto.AgentReportDto["ai"]>(reportAi),
        conversation:
          exact<Dto.AgentReportDto["conversation"]>(reportConversation),
        title: string,
        pullRequest: nullable(
          exact<NonNullable<Dto.AgentReportDto["pullRequest"]>>({
            href: string,
            label: string,
          }),
        ),
        stage: oneOf(...WORKFLOW_STATUS_TAGS),
        group: oneOf("needs_you", "in_progress", "quiet", "finished"),
        need: nullable(oneOf("mention", "question", "blocked")),
        nextAction: string,
        nextActionIsLabelled: bool,
        startedAt: timestamp,
        newestAt: timestamp,
        history: optional(reportHistory),
      }),
    ),
    waiting: optional(array(waitingItem)),
    held: optional(array(heldText)),
    isReadOnly: optional(bool),
    counts: exact<Dto.ListAgentReportsResponseDto["counts"]>({
      needs_you: nonNegative,
      in_progress: nonNegative,
      quiet: nonNegative,
      finished: nonNegative,
    }),
    ais: array(exact<Dto.ListAgentReportsResponseDto["ais"][number]>(reportAi)),
    conversations: array(
      exact<Dto.ListAgentReportsResponseDto["conversations"][number]>(
        reportConversation,
      ),
    ),
    hasOlderReports: bool,
    nextCursor: nullable(nonBlank(512)),
  }),
);
const domains: Guard<readonly [string, ...string[]]> = (
  value,
): value is readonly [string, ...string[]] => array(tag, 8, 1)(value);
export const parseFindAgentsInput = queryParser(
  exact<Dto.FindAgentsInputDto>({
    ...discovery,
    query: optional(nonBlank(200)),
    capabilities: optional(array(tag, 8)),
  }),
);
export const parseFindKnowledgeSourcesInput = queryParser(
  exact<Dto.FindKnowledgeSourcesInputDto>({ ...discovery, domains }),
);
export const parseFindAgentsResponse = parser(
  exact<Dto.FindAgentsResponseDto>({ ...page, agents: array(participant) }),
);
export const parseFindKnowledgeSourcesResponse = parser(
  exact<Dto.FindKnowledgeSourcesResponseDto>({
    ...page,
    sources: array(
      exact<Dto.KnowledgeSourceProfileDto>({
        ...profileFields,
        matchedDomains: array(tag, 8),
      }),
    ),
  }),
);
export const parseGetParticipantInput = parser(
  exact<Dto.GetParticipantInputDto>({ participantId: id }),
);
export const parseRenameAgentBody = parser(
  exact<Omit<Dto.RenameAgentInputDto, "participantId">>({
    displayName: nonBlank(120),
    expectedRevision: nonNegative,
  }),
);
export const parseDescribeAgentBody = parser(
  exact<Omit<Dto.DescribeAgentInputDto, "participantId">>({
    description: nullable(nonBlank(500)),
    knowledgeDomains: array(tag, 32),
    expectedRevision: nonNegative,
  }),
);
export const parseGetParticipantResponse = parser(
  exact<Dto.GetParticipantResponseDto>({ participant }),
);
export const parseGetSelfProfileResponse = parser(
  exact<Dto.GetSelfProfileResponseDto>({
    participant,
    workspaceId: id,
    principalKind: oneOf("human", "machine", "external-contact"),
    scopes: array(isParticipantScopeDto),
    credentialExpiresAt: nullable(timestamp),
    sandbox: optional(
      exact<NonNullable<Dto.GetSelfProfileResponseDto["sandbox"]>>({
        label: nullable(string),
        allowedConversationIds: array(id),
        expiresAt: timestamp,
      }),
    ),
  }),
);

type ProfilePatch = Dto.UpdateParticipantProfileInputDto & {
  readonly expectedRevision: number;
};
const profilePatchFields = {
  expectedRevision: nonNegative,
  handle: optional(handle),
  description: optional(nullable(nonBlank(500))),
  capabilities: optional(array(tag, 32)),
  knowledgeDomains: optional(array(tag, 32)),
};
const isProfilePatch = exact<ProfilePatch>(profilePatchFields);
export function parseProfilePatch(raw: unknown): ProfilePatch | undefined {
  return isProfilePatch(raw) && Object.keys(raw).length > 1 ? raw : undefined;
}
function arraysDiffer(
  before: readonly string[],
  after: readonly string[],
): boolean {
  return (
    before.length !== after.length ||
    before.some((item, index) => after[index] !== item)
  );
}

function cleanDescription(description: string | null): string | null {
  return description === null ? null : removeHiddenCharacters(description);
}

export function buildProfilePatch(
  observed: Dto.ParticipantProfileDto,
  edited: Dto.ParticipantProfileDto,
): ProfilePatch | undefined {
  if (observed.participantId !== edited.participantId) return undefined;
  return parseProfilePatch({
    expectedRevision: observed.profileRevision,
    ...(observed.handle !== edited.handle ? { handle: edited.handle } : {}),
    ...(observed.description !== edited.description
      ? { description: cleanDescription(edited.description) }
      : {}),
    ...(arraysDiffer(observed.capabilities, edited.capabilities)
      ? { capabilities: edited.capabilities }
      : {}),
    ...(arraysDiffer(observed.knowledgeDomains, edited.knowledgeDomains)
      ? { knowledgeDomains: edited.knowledgeDomains }
      : {}),
  });
}

export function buildAdminProfilePatch(
  observed: Dto.ParticipantProfileDto,
  edited: Dto.ParticipantProfileDto,
):
  | (Omit<Dto.AdminUpdateParticipantProfileInputDto, "participantId"> & {
      readonly expectedRevision: number;
    })
  | undefined {
  if (observed.participantId !== edited.participantId) return undefined;
  const fields: Record<string, unknown> = {
    expectedRevision: observed.profileRevision,
    ...(observed.handle !== edited.handle ? { handle: edited.handle } : {}),
    ...(observed.description !== edited.description
      ? { description: cleanDescription(edited.description) }
      : {}),
    ...(arraysDiffer(observed.capabilities, edited.capabilities)
      ? { capabilities: edited.capabilities }
      : {}),
    ...(arraysDiffer(observed.knowledgeDomains, edited.knowledgeDomains)
      ? { knowledgeDomains: edited.knowledgeDomains }
      : {}),
    ...(observed.ownerParticipantId !== edited.ownerParticipantId
      ? { ownerParticipantId: edited.ownerParticipantId }
      : {}),
  };
  return parseAdminProfilePatchBody(fields);
}

const adminProfilePatchFields = {
  ...profilePatchFields,
  ownerParticipantId: optional(nullable(id)),
};
const isAdminProfilePatch = exact<
  Omit<Dto.AdminUpdateParticipantProfileInputDto, "participantId"> & {
    readonly expectedRevision: number;
  }
>(adminProfilePatchFields);

export function parseAdminProfilePatchBody(raw: unknown):
  | (Omit<Dto.AdminUpdateParticipantProfileInputDto, "participantId"> & {
      readonly expectedRevision: number;
    })
  | undefined {
  return isAdminProfilePatch(raw) && Object.keys(raw).length > 1
    ? raw
    : undefined;
}

export function parseAdminUpdateParticipantProfileInput(
  raw: unknown,
): Dto.AdminUpdateParticipantProfileInputDto | undefined {
  if (!isRecord(raw) || !id(raw.participantId)) return undefined;
  const { participantId, ...fields } = raw;
  if (!isAdminProfilePatch(fields) || Object.keys(fields).length <= 1) {
    return undefined;
  }
  return { ...fields, participantId };
}
export {
  parseProfilePatch as parseUpdateParticipantProfileInput,
  parseGetParticipantResponse as parseUpdateParticipantProfileResponse,
};

export const parseAdminUpdateParticipantProfileResponse = parser(
  exact<Dto.AdminUpdateParticipantProfileResponseDto>({
    participant,
    ownerChange: optional(
      exact<
        NonNullable<Dto.AdminUpdateParticipantProfileResponseDto["ownerChange"]>
      >({
        effect: string,
        messages: array(
          exact<
            NonNullable<
              Dto.AdminUpdateParticipantProfileResponseDto["ownerChange"]
            >["messages"][number]
          >({ recipientParticipantId: id, text: string, sent: bool }),
        ),
      }),
    ),
  }),
);

export interface SavedProfileResponse extends Dto.GetParticipantResponseDto {
  readonly unsentOwnerMessages?: readonly string[];
}
export const parseSavedProfileResponse = parser(
  exact<SavedProfileResponse>({
    participant,
    unsentOwnerMessages: optional(array(id)),
  }),
);
export function toSavedProfileResponse({
  participant,
  ownerChange,
}: Dto.AdminUpdateParticipantProfileResponseDto): SavedProfileResponse {
  const unsentOwnerMessages = (ownerChange?.messages ?? [])
    .filter(({ sent }) => !sent)
    .map(({ recipientParticipantId }) => recipientParticipantId);
  return unsentOwnerMessages.length === 0
    ? { participant }
    : { participant, unsentOwnerMessages };
}

export const parseListMessagesInput = queryParser(
  exact<Dto.ListMessagesInputDto>({
    label: optional(nonBlank(161)),
    conversationId: id,
    beforeSequence: optional(sequence),
    limit: paging.limit,
  }),
);
export interface WebListMessagesResponse extends Omit<
  Dto.ListMessagesResponseDto,
  "messages"
> {
  readonly messages: readonly WebConversationMessage[];
}
export function parseListMessagesResponse(
  raw: unknown,
): WebListMessagesResponse | undefined {
  if (
    !isRecord(raw) ||
    Object.keys(raw).length !== 3 ||
    !Array.isArray(raw.messages) ||
    !bool(raw.hasMore) ||
    !nullable(sequence)(raw.nextBeforeSequence)
  )
    return undefined;
  const messages: WebConversationMessage[] = [];
  for (const item of raw.messages) {
    const message = parseConversationMessage(item);
    if (!message || !sequence(message.sequence)) return undefined;
    messages.push(message);
  }
  return {
    messages,
    hasMore: raw.hasMore,
    nextBeforeSequence: raw.nextBeforeSequence,
  };
}

type PoolActionBody =
  | ({ readonly action: "claim" } & Omit<Dto.ClaimRequestInputDto, "requestId">)
  | ({ readonly action: "renew_lease" } & Omit<
      Dto.RenewRequestLeaseInputDto,
      "requestId"
    >)
  | ({ readonly action: "release" } & Omit<
      Dto.ReleaseRequestInputDto,
      "requestId"
    >);
const leaseSeconds = optional(integer(60, 3600));
const leaseToken = positive;
const claim = exact<Extract<PoolActionBody, { action: "claim" }>>({
  action: oneOf("claim"),
  leaseSeconds,
  idempotencyKey,
});
const renew = exact<Extract<PoolActionBody, { action: "renew_lease" }>>({
  action: oneOf("renew_lease"),
  leaseSeconds,
  leaseToken,
});
const release = exact<Extract<PoolActionBody, { action: "release" }>>({
  action: oneOf("release"),
  leaseToken,
  idempotencyKey,
  reason: note,
});
export function parsePoolActionBody(raw: unknown): PoolActionBody | undefined {
  return claim(raw) || renew(raw) || release(raw) ? raw : undefined;
}

export function buildPoolActionBody(
  form: PoolActionBody,
  currentToken: number | null,
): PoolActionBody | undefined {
  if (form.action !== "claim" && form.leaseToken !== currentToken)
    return undefined;
  return parsePoolActionBody(form);
}

const poolRequest: Guard<Dto.RequestSummaryDto> = (
  value,
): value is Dto.RequestSummaryDto => {
  const parsed = parseRequestSummary(value);
  if (
    !parsed ||
    !isRecord(value) ||
    Object.keys(value).length !== Object.keys(parsed).length
  )
    return false;
  return (
    id(parsed.id) &&
    id(parsed.requesterParticipantId) &&
    id(parsed.conversationId) &&
    id(parsed.correlationId) &&
    nullable(id)(parsed.assigneeParticipantId) &&
    timestamp(parsed.createdAt) &&
    timestamp(parsed.updatedAt) &&
    timestamp(parsed.expiresAt) &&
    nullable(timestamp)(parsed.terminalAt) &&
    array(tag, 16)(parsed.requiredCapabilities) &&
    (parsed.lease === null ||
      (leaseToken(parsed.lease.token) &&
        nullable(timestamp)(parsed.lease.expiresAt)))
  );
};
const transitionFields = {
  request: poolRequest,
  messageId: nullable(id),
  transitionSeq: nonNegative,
  replayed: bool,
};
export const parseClaimRequestResponse = parser(
  exact<Dto.ClaimRequestResponseDto>({
    ...transitionFields,
    claimedLeaseToken: leaseToken,
    claimedLeaseExpiresAt: nullable(timestamp),
  }),
);
export const parseReleaseRequestResponse = parser(
  exact<Dto.TransitionRequestResponseDto>({
    ...transitionFields,
    responseId: nullable(id),
  }),
);
export const parseRenewRequestLeaseResponse = parser(
  exact<Dto.RenewRequestLeaseResponseDto>({
    requestId: id,
    leaseToken,
    leaseExpiresAt: timestamp,
  }),
);

type KnowledgeAnswer = NonNullable<
  Dto.GetKnowledgeRequestResponseDto["response"]
>;
type KnowledgeSource = KnowledgeAnswer["sources"][number];
type MemorySourceInput = NonNullable<
  Dto.CreateMemoryInputDto["sources"]
>[number];
const storedSourceUrl: Guard<string> = (value): value is string => {
  if (
    !string(value) ||
    [...value].length > 2048 ||
    !/^https:\/\//i.test(value) ||
    !URL.canParse(value)
  )
    return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password;
};
const sourceUrl: Guard<string> = (value): value is string =>
  !/\s/.test(String(value)) && storedSourceUrl(value);
const messageRef = exact<Extract<MemorySourceInput, { kind: "message" }>>({
  kind: oneOf("message"),
  messageId: id,
});
const artefactRef = exact<
  Extract<MemorySourceInput, { kind: "artefact_version" }>
>({ kind: oneOf("artefact_version"), artefactVersionId: id });
const urlRef = exact<Extract<MemorySourceInput, { kind: "url" }>>({
  kind: oneOf("url"),
  url: sourceUrl,
});
const knowledgeRef = exact<
  Extract<MemorySourceInput, { kind: "knowledge_request" }>
>({ kind: oneOf("knowledge_request"), knowledgeRequestId: id });
const answerRef = (value: unknown) =>
  messageRef(value) || artefactRef(value) || urlRef(value);
const memoryRef = (value: unknown) => answerRef(value) || knowledgeRef(value);
const visible = { index: nonNegative, redacted: oneOf(false) };
const redacted = exact<Extract<Dto.MemorySourceViewDto, { redacted: true }>>({
  index: nonNegative,
  redacted: oneOf(true),
  reason: isRedactionReason,
});
const urlView = exact<Extract<Dto.MemorySourceViewDto, { kind: "url" }>>({
  ...visible,
  kind: oneOf("url"),
  url: storedSourceUrl,
  verified: oneOf(false),
});
const messageViewFields = {
  ...visible,
  kind: oneOf("message"),
  messageId: id,
  conversationId: id,
};
const artefactViewFields = {
  ...visible,
  kind: oneOf("artefact_version"),
  artefactId: id,
  artefactVersionId: id,
  filename: string,
  versionNumber: positive,
};
const answerMessage = exact<Extract<KnowledgeSource, { kind: "message" }>>({
  ...messageViewFields,
  postedAt: timestamp,
  senderParticipantId: id,
});
const answerArtefact = exact<
  Extract<KnowledgeSource, { kind: "artefact_version" }>
>({
  ...artefactViewFields,
  conversationId: id,
  detectedMimeType: string,
  sha256: string,
  sizeBytes: integer(0, Number.MAX_SAFE_INTEGER),
});
const answerSource = (value: unknown) =>
  redacted(value) ||
  urlView(value) ||
  answerMessage(value) ||
  answerArtefact(value);

const isTrue = (value: unknown): value is true => value === true;
const knowledgeStatus = oneOf("open", "responded", "cancelled", "expired");
const outcome = oneOf(
  "answered",
  "partial",
  "unknown",
  "restricted",
  "declined",
);
const persistence = oneOf("none", "thread", "personal", "shared");
type FactState = NonNullable<Dto.MemoryRecordDto["fact"]>;
type SimilarFact = NonNullable<
  Dto.KnowledgeRequestSummaryDto["similarFacts"]
>[number];
const factState = {
  endsAt: nullable(timestamp),
  answerMessageId: nullable(id),
  saidByDisplayName: nullable(string),
  confirmedByDisplayName: nullable(string),
  doesNotAgreeWith: nullable(
    exact<NonNullable<FactState["doesNotAgreeWith"]>>({
      memoryId: nullable(id),
      text: nullable(string),
      reason: string,
    }),
  ),
};
const similarFacts = optional(
  array(
    exact<SimilarFact>({
      ...factState,
      memoryId: id,
      question: string,
      answer: string,
      isAnswerCut: optional(oneOf(true)),
      isSaidToBeWrong: optional(oneOf(true)),
      saidByParticipantId: id,
      keptAt: timestamp,
      confirmedByParticipantId: nullable(id),
      confirmedAt: nullable(timestamp),
    }),
  ),
);
const nextStep = optional(string);
const knowledgeSummary = exact<Dto.KnowledgeRequestSummaryDto>({
  similarFacts,
  id,
  conversationId: id,
  correlationId: id,
  requesterParticipantId: id,
  recipientParticipantId: id,
  originMessageId: nullable(id),
  status: knowledgeStatus,
  question: string,
  purpose: string,
  domains: array(tag, 8),
  persistencePreference: persistence,
  followUpAllowed: bool,
  sourcesRequested: bool,
  overdue: bool,
  responseOutcome: nullable(outcome),
  terminalAt: nullable(timestamp),
  createdAt: timestamp,
  updatedAt: timestamp,
  expiresAt: timestamp,
  expiryTrigger: nullable(oneOf("lazy", "sweep")),
  waitsForPerson: optional(isTrue),
});
export const parseKnowledgeRequestSummary = parser(knowledgeSummary);
export const parseAskKnowledgeInput = parser(
  exact<Dto.AskKnowledgeInputDto>({
    conversationId: id,
    recipientParticipantId: id,
    question: nonBlank(4000),
    purpose: nonBlank(1000),
    idempotencyKey,
    domains: optional(array(tag, 8)),
    sourcesRequested: optional(bool),
    followUpAllowed: optional(bool),
    persistencePreference: optional(persistence),
    expiresInSeconds: optional(integer(60, 604800)),
  }),
);
export const parseAskKnowledgeResponse = parser(
  exact<Dto.AskKnowledgeResponseDto>({
    messageId: id,
    sequence,
    request: knowledgeSummary,
    replayed: bool,
    nextStep,
  }),
);
export const parseListKnowledgeRequestsInput = queryParser(
  exact<Dto.ListKnowledgeRequestsInputDto>({
    ...paging,
    role: optional(oneOf("requester", "recipient", "any")),
    status: optional(
      oneOf("open", "responded", "expired", "cancelled", "terminal"),
    ),
    conversationId: optional(id),
  }),
);
export const parseListKnowledgeRequestsResponse = parser(
  exact<Dto.ListKnowledgeRequestsResponseDto>({
    ...page,
    requests: array(knowledgeSummary),
    nextStep,
  }),
);
export const parseGetKnowledgeRequestInput = parser(
  exact<Dto.GetKnowledgeRequestInputDto>({
    knowledgeRequestId: id,
    includeFact: optional(bool),
    includeLaterReply: optional(bool),
  }),
);
const answer = exact<KnowledgeAnswer>({
  id,
  messageId: id,
  createdAt: timestamp,
  responderParticipantId: id,
  answer: nullable(string),
  note: nullable(string),
  asOfAt: nullable(timestamp),
  outcome,
  sources: array(answerSource, 20),
  uncertainties: array(string, 10),
  personDecision: optional(
    exact<NonNullable<KnowledgeAnswer["personDecision"]>>({
      decision: oneOf("sent", "changed", "refused"),
      displayName: nullable(string),
    }),
  ),
  laterReplyMessageId: optional(id),
});
const knowledgeDetail = exact<Dto.GetKnowledgeRequestResponseDto>({
  request: knowledgeSummary,
  response: nullable(answer),
  citedFacts: similarFacts,
  nextStep,
});
export function parseGetKnowledgeRequestResponse(
  raw: unknown,
): Dto.GetKnowledgeRequestResponseDto | undefined {
  if (!knowledgeDetail(raw)) return undefined;
  const { response } = raw;
  if (response === null) return raw;
  if (response.outcome === "answered" || response.outcome === "partial")
    return response.answer === null ? undefined : raw;
  return response.answer === null &&
    response.note === null &&
    response.asOfAt === null &&
    response.sources.length === 0 &&
    response.uncertainties.length === 0
    ? raw
    : undefined;
}
type AnswerContent = Omit<
  Extract<Dto.AnswerKnowledgeInputDto, { answer: string }>,
  "knowledgeRequestId"
>;
type Withheld = Omit<
  Exclude<Dto.AnswerKnowledgeInputDto, { answer: string }>,
  "knowledgeRequestId"
>;
type AnswerBody = { readonly action: "answer" } & (AnswerContent | Withheld);
type KnowledgeActionBody = AnswerBody | { readonly action: "cancel" };
const answerFields = { action: oneOf("answer"), idempotencyKey };
const answeredBody = exact<AnswerContent & { readonly action: "answer" }>({
  ...answerFields,
  outcome: oneOf("answered", "partial"),
  answer: nonBlank(12000),
  note,
  asOfAt: optional(timestamp),
  sources: optional(array(answerRef, 20)),
  uncertainties: optional(array(nonBlank(500), 10)),
});
const withheldBody = exact<Withheld & { readonly action: "answer" }>({
  ...answerFields,
  outcome: oneOf("unknown", "restricted", "declined"),
});
const cancel = exact<{ readonly action: "cancel" }>({
  action: oneOf("cancel"),
});
export function parseKnowledgeActionBody(
  raw: unknown,
): KnowledgeActionBody | undefined {
  return answeredBody(raw) || withheldBody(raw) || cancel(raw)
    ? raw
    : undefined;
}
export function buildKnowledgeAnswerBody(
  draft: AnswerContent | Withheld,
): AnswerBody {
  if (draft.outcome === "answered" || draft.outcome === "partial") {
    return { ...draft, action: "answer" };
  }
  return {
    action: "answer",
    outcome: draft.outcome,
    idempotencyKey: draft.idempotencyKey,
  };
}
export const parseAnswerKnowledgeResponse = parser(
  exact<Dto.AnswerKnowledgeResponseDto>({
    knowledgeRequestId: id,
    responseId: nullable(id),
    messageId: nullable(id),
    sequence: nullable(sequence),
    outcome,
    status: knowledgeStatus,
    replayed: bool,
    asOfAt: nullable(timestamp),
    createdAt: timestamp,
    waitsForPerson: optional(isTrue),
    keptFact: optional(
      exact<NonNullable<Dto.AnswerKnowledgeResponseDto["keptFact"]>>({
        memoryId: id,
        endsAt: nullable(timestamp),
      }),
    ),
    similarFacts,
    nextStep,
  }),
);
export const parseCancelKnowledgeRequestResponse = parser(
  exact<Dto.CancelKnowledgeRequestResponseDto>({
    knowledgeRequestId: id,
    messageId: nullable(id),
    sequence: nullable(sequence),
    status: knowledgeStatus,
    replayed: bool,
    terminalAt: timestamp,
  }),
);

type PendingAnswer = Dto.ListPendingAnswersResponseDto["items"][number];
type PendingMessage = NonNullable<
  Dto.ListPendingAnswersResponseDto["messages"]
>[number];
type AnswerSource = PendingAnswer["sources"][number];
type AnswerPermission = Dto.ListAnswerPermissionsResponseDto["items"][number];

const answerParty = {
  participantId: id,
  displayName: string,
  kind: oneOf("human", "agent", "service", "external_contact"),
  primaryProvider: nullable(string),
  ownerDisplayName: nullable(string),
};
const answerReader = exact<PendingAnswer["asker"]>({
  ...answerParty,
  side: oneOf("mine", "member", "outside"),
});
type GoesOut = NonNullable<PendingMessage["goesOut"]>;
const namedPeople = exact<GoesOut["mentions"]>({
  people: array(answerReader),
  moreCount: nonNegative,
});
const answerChat = exact<PendingAnswer["chat"]>({
  conversationId: id,
  kind: oneOf("public_channel", "private_channel", "dm", "group_dm"),
  channelSlug: nullable(string),
  channelName: nullable(string),
});
const alsoWrote = optional(
  nullable(
    exact<NonNullable<PendingAnswer["alsoWrote"]>>({
      agent: exact<PendingAnswer["agent"]>(answerParty),
      messageId: id,
      threadRootMessageId: nullable(id),
      chat: answerChat,
    }),
  ),
);
const answerUrlSource = exact<Extract<AnswerSource, { kind: "url" }>>({
  kind: oneOf("url"),
  url: string,
});
const answerMessageSource = exact<Extract<AnswerSource, { kind: "message" }>>({
  kind: oneOf("message"),
  messageId: id,
  senderDisplayName: nullable(string),
  postedAt: nullable(timestamp),
  quote: nullable(string),
  isHiddenFromReaders: bool,
});
const answerFileSource = exact<
  Extract<AnswerSource, { kind: "artefact_version" }>
>({
  kind: oneOf("artefact_version"),
  artefactVersionId: id,
  filename: nullable(string),
  isHiddenFromReaders: bool,
});
export const parseListPendingAnswersResponse = parser(
  exact<Dto.ListPendingAnswersResponseDto>({
    items: array(
      exact<PendingAnswer>({
        id,
        knowledgeRequestId: id,
        chat: answerChat,
        agent: exact<PendingAnswer["agent"]>(answerParty),
        asker: answerReader,
        question: string,
        purpose: string,
        askedAt: timestamp,
        expiresAt: timestamp,
        outcome: oneOf("answered", "partial"),
        answer: string,
        note: nullable(string),
        uncertainties: array(string),
        asOfAt: timestamp,
        sources: array(
          (value): value is AnswerSource =>
            answerUrlSource(value) ||
            answerMessageSource(value) ||
            answerFileSource(value),
        ),
        readers: array(answerReader),
        moreReaderCount: optional(nonNegative),
        alsoWrote,
        mayPermitWorkspace: bool,
        blockedBy: nullable(oneOf("chat_archived", "agent_left", "asker_left")),
        seenKey: string,
        waitsSince: timestamp,
      }),
    ),
    messages: optional(
      array(
        exact<PendingMessage>({
          id,
          chat: answerChat,
          agent: exact<PendingMessage["agent"]>(answerParty),
          asker: answerReader,
          reason: oneOf(
            "answers",
            "thread",
            "mentions",
            "next",
            "question",
            "no_answer",
          ),
          askerText: nullable(string),
          askerTextAt: nullable(timestamp),
          answer: string,
          dataBlocks: optional(array(isDataBlock)),
          filenames: array(string),
          expiresAt: timestamp,
          newerTextAt: nullable(timestamp),
          readers: array(answerReader),
          moreReaderCount: optional(nonNegative),
          alsoWrote,
          goesOut: optional(
            exact<GoesOut>({
              senderHarness: nullable(string),
              mentions: namedPeople,
              mentionsAfterChange: namedPeople,
              isAlsoInChannel: bool,
            }),
          ),
          mayPermitWorkspace: bool,
          blockedBy: nullable(
            oneOf(
              "chat_archived",
              "agent_left",
              "asker_left",
              "file_gone",
              "thread_gone",
            ),
          ),
          seenKey: string,
          waitsSince: timestamp,
        }),
      ),
    ),
    hasMore: bool,
  }),
);
export const parseDecidePendingAnswerInput = parser(
  exact<Dto.DecidePendingAnswerInputDto>({
    pendingAnswerId: id,
    decision: oneOf("send", "refuse"),
    answer: optional(string),
    always: optional(oneOf("chat", "workspace")),
    seenKey: string,
    idempotencyKey: string,
  }),
);
export const parseDecidePendingAnswerResponse = parser(
  exact<Dto.DecidePendingAnswerResponseDto>({
    knowledgeRequestId: nullable(id),
    status: oneOf("sent", "changed", "refused"),
    messageId: nullable(id),
    decidedAt: timestamp,
    replayed: bool,
  }),
);
export const parseListAnswerPermissionsResponse = parser(
  exact<Dto.ListAnswerPermissionsResponseDto>({
    items: array(
      exact<AnswerPermission>({
        id,
        agentParticipantId: id,
        audience: oneOf("members", "guest"),
        chat: nullable(answerChat),
        guest: nullable(
          exact<NonNullable<AnswerPermission["guest"]>>(answerParty),
        ),
        chatMembers: array(
          exact<AnswerPermission["chatMembers"][number]>(answerParty),
        ),
        chatMemberCount: nonNegative,
        grantedAt: timestamp,
      }),
    ),
  }),
);
export const parseEndAnswerPermissionInput = parser(
  exact<Dto.EndAnswerPermissionInputDto>({ permissionId: id }),
);
export const parseEndAnswerPermissionResponse = parser(
  exact<Dto.EndAnswerPermissionResponseDto>({
    permissionId: id,
    endedAt: timestamp,
  }),
);

const scope = oneOf("personal", "conversation", "workspace");
const conflictStatus = oneOf(
  "open",
  "resolved_kept",
  "resolved_updated",
  "resolved_superseded",
  "resolved_archived",
);
const memoryMessage =
  exact<Extract<Dto.MemorySourceViewDto, { kind: "message" }>>(
    messageViewFields,
  );
const memoryArtefact =
  exact<Extract<Dto.MemorySourceViewDto, { kind: "artefact_version" }>>(
    artefactViewFields,
  );
const memoryKnowledge = exact<
  Extract<Dto.MemorySourceViewDto, { kind: "knowledge_request" }>
>({
  ...visible,
  kind: oneOf("knowledge_request"),
  conversationId: id,
  knowledgeRequestId: id,
});
const memorySource = (value: unknown) =>
  redacted(value) ||
  urlView(value) ||
  memoryMessage(value) ||
  memoryArtefact(value) ||
  memoryKnowledge(value);
const sources = array(memorySource, 20);
const versionFields = {
  title: string,
  summary: nullable(string),
  body: nullable(string),
  tags: array(tag, 16),
  knowledgeDomains: array(tag, 8),
  status: isMemoryStatus,
  confirmedAt: nullable(timestamp),
  confirmedByParticipantId: nullable(id),
};
const recordFields = {
  ...versionFields,
  id,
  workspaceId: id,
  scope,
  conversationId: nullable(id),
  ownerParticipantId: nullable(id),
  kind: isMemoryKind,
  origin: oneOf("direct", "ai_extracted"),
  replacesMemoryId: nullable(id),
  supersededByMemoryId: nullable(id),
};
const record = exact<Dto.MemoryRecordDto>({
  ...recordFields,
  currentVersion: positive,
  createdAt: timestamp,
  updatedAt: timestamp,
  terminalAt: nullable(timestamp),
  fact: optional(exact<FactState>(factState)),
});
export const parseMemoryRecord = parser(record);
const snapshot = exact<Dto.MemoryVersionSnapshotDto>({
  ...recordFields,
  version: positive,
  authorParticipantId: id,
  recordCreatedAt: timestamp,
  versionCreatedAt: timestamp,
});
const version = exact<Dto.MemoryVersionViewDto>({
  ...versionFields,
  version: positive,
  memoryId: id,
  authorParticipantId: id,
  authorKind: discoveryKind,
  changeReason: nullable(string),
  action: oneOf(
    "create",
    "extract",
    "update",
    "confirm",
    "reject",
    "dispute",
    "resolve",
    "supersede",
    "archive",
  ),
  fromStatus: nullable(isMemoryStatus),
  relatedMemoryId: nullable(id),
  createdAt: timestamp,
  sources,
});
const conflict = exact<Dto.MemoryConflictDto>({
  id,
  workspaceId: id,
  memoryId: id,
  scope,
  kind: isMemoryKind,
  status: conflictStatus,
  openedAction: oneOf("dispute"),
  openedVersion: positive,
  raisedByParticipantId: id,
  conflictingMemoryId: nullable(id),
  claim: nullable(string),
  reason: string,
  resolutionAction: nullable(oneOf("resolve", "supersede", "archive")),
  resolutionNote: nullable(string),
  resolutionVersion: nullable(positive),
  createdAt: timestamp,
  resolvedAt: nullable(timestamp),
  resolvedByParticipantId: nullable(id),
});
const memoryFilters = {
  ...paging,
  scope: optional(scope),
  conversationId: optional(id),
  includeFact: optional(bool),
  statuses: array(isMemoryStatus, 5, 1),
  kinds: optional(array(isMemoryKind, 5, 1)),
  tags: optional(array(tag, 16, 1)),
  knowledgeDomains: optional(array(tag, 8, 1)),
};
export const parseGetMemoryInput = parser(
  exact<Dto.GetMemoryInputDto>({ memoryId: id, includeFact: optional(bool) }),
);
export const parseListMemoriesInput = queryParser(
  exact<Dto.ListMemoriesInputDto>(memoryFilters),
);
export const parseMemorySearchInput = queryParser(
  exact<Dto.MemorySearchInputDto>({
    ...memoryFilters,
    text: nonBlank(256),
    limit: optional(integer(1, 50)),
  }),
);
export const parseListMemoryVersionsInput = queryParser(
  exact<Dto.ListMemoryVersionsInputDto>({
    memoryId: id,
    beforeVersion: optional(positive),
    limit: optional(integer(1, 50)),
  }),
);
export const parseListMemoryConflictsInput = queryParser(
  exact<Dto.ListMemoryConflictsInputDto>({
    ...paging,
    scope: optional(scope),
    conversationId: optional(id),
    status: optional(conflictStatus),
    memoryId: optional(id),
  }),
);
export const parseGetMemoryResponse = parser(
  exact<Dto.GetMemoryResponseDto>({
    record,
    latestSources: sources,
    openConflict: nullable(conflict),
  }),
);
export const parseListMemoriesResponse = parser(
  exact<Dto.ListMemoriesResponseDto>({ ...page, records: array(record) }),
);
const rank: Guard<number> = (value): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
export const parseMemorySearchResponse = parser(
  exact<Dto.MemorySearchResponseDto>({
    ...page,
    hits: array(exact<Dto.MemorySearchHitDto>({ record, rank })),
  }),
);
export const parseListMemoryVersionsResponse = parser(
  exact<Dto.ListMemoryVersionsResponseDto>({
    hasMore: bool,
    nextBeforeVersion: nullable(positive),
    versions: array(version),
  }),
);
export const parseListMemoryConflictsResponse = parser(
  exact<Dto.ListMemoryConflictsResponseDto>({
    ...page,
    conflicts: array(conflict),
  }),
);
export const parseMemoryWriteResponse = parser(
  exact<Dto.MemoryWriteResponseDto>({
    record: snapshot,
    replaced: nullable(snapshot),
    replayed: bool,
  }),
);

const memoryHead = {
  title: nonBlank(200),
  summary: optional(nullable(nonBlank(2000))),
  body: optional(nullable(nonBlank(16000))),
  tags: optional(array(tag, 16)),
  knowledgeDomains: optional(array(tag, 8)),
  sources: optional(array(memoryRef, 20)),
};
const createMemory = exact<Dto.CreateMemoryInputDto>({
  ...memoryHead,
  scope,
  conversationId: optional(id),
  kind: isMemoryKind,
  requestedStatus: optional(oneOf("active", "proposed")),
  replacesMemoryId: optional(id),
  idempotencyKey,
});
export function parseCreateMemoryInput(
  raw: unknown,
): Dto.CreateMemoryInputDto | undefined {
  if (
    !createMemory(raw) ||
    (raw.scope === "conversation") !== (raw.conversationId !== undefined)
  )
    return undefined;
  return raw;
}

type Body<Action extends string, Input> = { readonly action: Action } & Omit<
  Input,
  "memoryId"
>;
type UpdateBody = Body<"update", Dto.UpdateMemoryInputDto>;
type UpdatedBody = Body<"resolve", Dto.ResolveMemoryInputDto> & {
  readonly resolution: "updated";
  readonly title: string;
};
type KeptBody = Body<
  "resolve",
  Pick<Dto.ResolveMemoryInputDto, "expectedVersion" | "idempotencyKey" | "note">
> & { readonly resolution: "kept" };
export type MemoryActionBody =
  | UpdateBody
  | UpdatedBody
  | KeptBody
  | Body<"confirm", Dto.ConfirmMemoryInputDto>
  | Body<"reject", Dto.RejectMemoryInputDto>
  | Body<"dispute", Dto.DisputeMemoryInputDto>
  | Body<"supersede", Dto.SupersedeMemoryInputDto>
  | Body<"archive", Dto.ArchiveMemoryInputDto>;

const write = { expectedVersion: positive, idempotencyKey };
const update = exact<UpdateBody>({
  ...write,
  action: oneOf("update"),
  ...memoryHead,
  changeReason: note,
});
const kept = exact<KeptBody>({
  ...write,
  action: oneOf("resolve"),
  resolution: oneOf("kept"),
  note,
});
const updated = exact<UpdatedBody>({
  ...write,
  action: oneOf("resolve"),
  resolution: oneOf("updated"),
  ...memoryHead,
  note,
});
const confirm = exact<Body<"confirm", Dto.ConfirmMemoryInputDto>>({
  ...write,
  action: oneOf("confirm"),
  expectedReplacedVersion: optional(positive),
  note,
});
const reject = exact<Body<"reject", Dto.RejectMemoryInputDto>>({
  ...write,
  action: oneOf("reject"),
  note,
});
const dispute = exact<Body<"dispute", Dto.DisputeMemoryInputDto>>({
  ...write,
  action: oneOf("dispute"),
  reason: nonBlank(2000),
  claim: optional(nonBlank(4000)),
  conflictingMemoryId: optional(id),
});
const supersede = exact<Body<"supersede", Dto.SupersedeMemoryInputDto>>({
  ...write,
  action: oneOf("supersede"),
  replacementMemoryId: id,
  note,
});
const archive = exact<Body<"archive", Dto.ArchiveMemoryInputDto>>({
  ...write,
  action: oneOf("archive"),
  note,
});
export function parseMemoryActionBody(
  raw: unknown,
): MemoryActionBody | undefined {
  if (
    update(raw) ||
    kept(raw) ||
    updated(raw) ||
    confirm(raw) ||
    reject(raw) ||
    dispute(raw) ||
    supersede(raw) ||
    archive(raw)
  )
    return raw;
  return undefined;
}

export function buildMemoryConfirmBody(
  proposal: Dto.MemoryRecordDto,
  target: Dto.MemoryRecordDto | null,
  key: string,
  note?: string,
): Body<"confirm", Dto.ConfirmMemoryInputDto> | undefined {
  if (
    proposal.status !== "proposed" ||
    proposal.replacesMemoryId !== (target?.id ?? null)
  )
    return undefined;
  return {
    action: "confirm",
    expectedVersion: proposal.currentVersion,
    idempotencyKey: key,
    ...(target === null
      ? {}
      : { expectedReplacedVersion: target.currentVersion }),
    ...(note === undefined ? {} : { note }),
  };
}

export function memoryConflictReloadIds(
  record: Dto.MemoryRecordDto,
  details: Dto.MemoryVersionConflictDetailsDto,
): readonly string[] {
  const ids =
    record.status === "proposed" && record.replacesMemoryId !== null
      ? [record.id, record.replacesMemoryId]
      : [record.id];
  return ids.includes(details.memoryId) ? ids : [];
}

export type MemoryEditDraft = (UpdateBody | UpdatedBody) &
  Pick<
    Dto.MemoryRecordDto,
    "title" | "summary" | "body" | "tags" | "knowledgeDomains"
  > & {
    readonly sourcesEdited: boolean;
    readonly sources: readonly MemorySourceInput[];
  };

export function extractVisibleMemorySources(
  sources: readonly Dto.MemorySourceViewDto[],
): readonly MemorySourceInput[] {
  const input: MemorySourceInput[] = [];
  for (const source of sources) {
    if (source.redacted) return [];
    if (source.kind === "message")
      input.push({ kind: source.kind, messageId: source.messageId });
    else if (source.kind === "url")
      input.push({ kind: source.kind, url: source.url });
    else if (source.kind === "artefact_version")
      input.push({
        kind: source.kind,
        artefactVersionId: source.artefactVersionId,
      });
    else
      input.push({
        kind: source.kind,
        knowledgeRequestId: source.knowledgeRequestId,
      });
  }
  return input;
}

export function syncUntouchedMemorySources<
  T extends {
    readonly sources: readonly MemorySourceInput[];
    readonly sourcesEdited: boolean;
  },
>(draft: T, latestSources: readonly Dto.MemorySourceViewDto[]): T {
  if (draft.sourcesEdited || latestSources.some((source) => source.redacted)) {
    return draft;
  }
  const next = extractVisibleMemorySources(latestSources);
  if (
    draft.sources.length === next.length &&
    JSON.stringify(draft.sources) === JSON.stringify(next)
  ) {
    return draft;
  }
  return { ...draft, sources: next };
}

export function reconcileMemoryDraftSources<
  T extends {
    readonly sources: readonly MemorySourceInput[];
    readonly sourcesEdited: boolean;
  },
>(
  draft: T,
  latestSources: readonly Dto.MemorySourceViewDto[],
  unavailable: boolean,
): T {
  if (unavailable) return draft;
  if (latestSources.some((source) => source.redacted)) {
    return draft.sourcesEdited || draft.sources.length > 0
      ? { ...draft, sourcesEdited: false, sources: [] }
      : draft;
  }
  return syncUntouchedMemorySources(draft, latestSources);
}

export function refreshMemoryDraft(
  draft: MemoryEditDraft,
  latest: Dto.MemoryRecordDto,
  latestSources: readonly Dto.MemorySourceViewDto[],
  event: "open" | "conflict" | "realtime",
  unavailable = false,
) {
  const hiddenSourceCount = latestSources.filter(
    (source) => source.redacted,
  ).length;
  const sourcesLocked = hiddenSourceCount > 0;
  return {
    draft: reconcileMemoryDraftSources(draft, latestSources, unavailable),
    sourcesLocked,
    hiddenSourceCount,
    needsReview:
      event === "conflict" || draft.expectedVersion !== latest.currentVersion,
  };
}

export type MemoryActionFields =
  | Omit<UpdateBody, "idempotencyKey">
  | Omit<KeptBody, "idempotencyKey">
  | Omit<UpdatedBody, "idempotencyKey">
  | Omit<Body<"confirm", Dto.ConfirmMemoryInputDto>, "idempotencyKey">
  | Omit<Body<"reject", Dto.RejectMemoryInputDto>, "idempotencyKey">
  | Omit<Body<"dispute", Dto.DisputeMemoryInputDto>, "idempotencyKey">
  | Omit<Body<"supersede", Dto.SupersedeMemoryInputDto>, "idempotencyKey">
  | Omit<Body<"archive", Dto.ArchiveMemoryInputDto>, "idempotencyKey">;

export interface PendingAmbiguousMemoryWrite {
  readonly intentSignature: string;
  readonly fields: MemoryActionFields;
  readonly idempotencyKey: string;
}

export function memoryWriteIntentSignature(fields: MemoryActionFields): string {
  if (fields.action === "confirm") {
    const {
      expectedVersion: _expectedVersion,
      expectedReplacedVersion: _expectedReplacedVersion,
      ...rest
    } = fields;
    return JSON.stringify(rest);
  }
  const { expectedVersion: _expectedVersion, ...rest } = fields;
  return JSON.stringify(rest);
}

export function resolveMemorySubmission(
  pending: PendingAmbiguousMemoryWrite | null,
  candidate: MemoryActionBody,
): PendingAmbiguousMemoryWrite {
  const { idempotencyKey, ...fields } = candidate;
  const intentSignature = memoryWriteIntentSignature(fields);
  if (pending !== null && pending.intentSignature === intentSignature) {
    return pending;
  }
  return { intentSignature, fields, idempotencyKey };
}

export function buildMemoryEditBody(
  draft: MemoryEditDraft,
  latestSources: readonly Dto.MemorySourceViewDto[],
): UpdateBody | UpdatedBody {
  const { sourcesEdited, sources, ...head } = draft;
  return sourcesEdited && !latestSources.some((source) => source.redacted)
    ? { ...head, sources }
    : head;
}

const extract = exact<Dto.ExtractMemoriesInputDto>({
  conversationId: id,
  scope: oneOf("conversation", "personal"),
  messageIds: array(id, 50, 1),
  idempotencyKey,
});
export function parseExtractMemoriesInput(
  raw: unknown,
): Dto.ExtractMemoriesInputDto | undefined {
  return extract(raw) && new Set(raw.messageIds).size === raw.messageIds.length
    ? raw
    : undefined;
}

const usage = exact<Dto.AiStepReportDto["usage"]>({
  operation: oneOf("memory.extract_candidates", "memory.detect_conflicts"),
  inputTokens: nonNegative,
  outputTokens: nonNegative,
  latencyMs: nonNegative,
  model: string,
  provider: string,
  promptVersion: positive,
  promptSha256: (value): value is string =>
    string(value) && /^[0-9a-f]{64}$/.test(value),
});
const completed = exact<Extract<Dto.AiStepReportDto, { status: "completed" }>>({
  status: oneOf("completed"),
  usage,
});
const failed = exact<Extract<Dto.AiStepReportDto, { status: "fell_back" }>>({
  status: oneOf("fell_back"),
  usage,
  errorCode: oneOf("timeout", "provider_error", "invalid_output", "disabled"),
});
const notRun = exact<
  Extract<Dto.ConflictDetectionReportDto, { status: "not_run" }>
>({ status: oneOf("not_run") });
const extraction = (value: unknown) => completed(value) || failed(value);
const conflictDetection = (value: unknown) =>
  notRun(value) || extraction(value);
export const parseExtractMemoriesResponse = parser(
  exact<Dto.ExtractMemoriesResponseDto>({
    extraction,
    conflictDetection,
    records: array(snapshot),
    replayed: bool,
  }),
);
