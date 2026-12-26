import type * as Dto from "@nech/contracts";
import {
  array,
  bool,
  everyOf,
  exact,
  id,
  nonNegative,
  nullable,
  oneOf,
  parser,
  string,
  timestamp,
  type Guard,
} from "./dto-guards";
import { reportConversation } from "./m5-client-model";
import {
  WORK_KINDS,
  WORK_ROWS_PARAMETERS,
  WORK_SHOWS,
  WORK_STATES,
} from "./work-address";
import type { WorkActionId, WorkGroupId } from "./work-words";

type WorkItem = Dto.OpenWorkItemResponseDto["item"];
type WorkRow = Dto.ReadWorkResponseDto["groups"][number]["rows"][number];
type WorkRefusal = NonNullable<
  Dto.OpenWorkItemResponseDto["actions"][number]["refusal"]
>;

const MAX_ROWS = 1_000;
const GROUP = everyOf<WorkGroupId>({
  needs_you: true,
  in_progress: true,
  silent: true,
  waits_for_others: true,
  not_started: true,
  finished: true,
  closed: true,
});
const KIND = oneOf(...WORK_KINDS);
const ACTION = everyOf<WorkActionId>({
  claim: true,
  accept: true,
  decline: true,
  respond: true,
  ask_input: true,
  renew_lease: true,
  release: true,
  fail: true,
  provide_input: true,
  complete: true,
  return: true,
  cancel: true,
  admin_cancel: true,
  return_result: true,
  ask_clarification: true,
  provide_clarification: true,
});

const party: Guard<WorkItem["starter"]> = exact<WorkItem["starter"]>({
  participantId: id,
  displayName: string,
  kind: oneOf("human", "agent", "service", "external_contact"),
  primaryProvider: nullable(string),
  ownerParticipantId: nullable(id),
  ownerDisplayName: nullable(string),
});
const itemFields = {
  itemId: id,
  kind: KIND,
  title: string,
  status: everyOf<WorkItem["status"]>({
    requested: true,
    accepted: true,
    needs_input: true,
    submitted: true,
    completed: true,
    declined: true,
    failed: true,
    cancelled: true,
    expired: true,
    open: true,
    needs_clarification: true,
    returned: true,
  }),
  group: GROUP,
  conversation: exact<WorkItem["conversation"]>(reportConversation),
  starter: party,
  holder: nullable(party),
  waitsForParticipantId: nullable(id),
  goneSide: nullable(oneOf("asker", "asked")),
  changedAt: timestamp,
  request: nullable(
    exact<NonNullable<WorkItem["request"]>>({
      awaiting: nullable(oneOf("requester", "assignee")),
      isClaimable: bool,
      requiredCapabilities: array(string),
      expiresAt: timestamp,
      leaseExpiresAt: nullable(timestamp),
    }),
  ),
};
const workRow = exact<WorkRow>({
  ...itemFields,
  nextAction: nullable(ACTION),
  line: nullable(
    exact<NonNullable<WorkRow["line"]>>({
      kind: oneOf("question", "changes", "result", "reason"),
      text: string,
    }),
  ),
});
type OpenCounts = NonNullable<Dto.ReadWorkResponseDto["openCounts"]>;
const counted = array(
  exact<OpenCounts["holders"][number]>({ id, count: nonNegative }),
);

export const parseReadWorkResponse = parser(
  exact<Dto.ReadWorkResponseDto>({
    observedAt: timestamp,
    groups: array(
      exact<Dto.ReadWorkResponseDto["groups"][number]>({
        group: GROUP,
        count: nonNegative,
        rows: array(workRow, MAX_ROWS),
      }),
    ),
    numbers: exact<Dto.ReadWorkResponseDto["numbers"]>({
      waiting: nonNegative,
      inHands: nonNegative,
      openToClaim: nonNegative,
      fits: nonNegative,
    }),
    stateCounts: exact<Dto.ReadWorkResponseDto["stateCounts"]>({
      needs_you: nonNegative,
      in_progress: nonNegative,
      silent: nonNegative,
      waits_for_others: nonNegative,
      not_started: nonNegative,
      finished: nonNegative,
      closed: nonNegative,
      declined: nonNegative,
      failed: nonNegative,
      cancelled: nonNegative,
      expired: nonNegative,
    }),
    openCounts: nullable(
      exact<OpenCounts>({
        conversations: counted,
        holders: counted,
        starters: counted,
        kinds: exact<OpenCounts["kinds"]>({
          request: nonNegative,
          handoff: nonNegative,
        }),
      }),
    ),
    hasMoreOpenItems: bool,
  }),
);

export const parseOpenWorkItemInput = parser(
  exact<Dto.OpenWorkItemInputDto>({ kind: KIND, itemId: id }),
);

export const parseOpenWorkItemResponse = parser(
  exact<Dto.OpenWorkItemResponseDto>({
    observedAt: timestamp,
    item: exact<WorkItem>(itemFields),
    requiresReview: bool,
    origin: nullable(
      exact<NonNullable<Dto.OpenWorkItemResponseDto["origin"]>>({
        messageId: id,
        threadRootMessageId: id,
      }),
    ),
    isWorkspaceWritable: bool,
    actions: array(
      exact<Dto.OpenWorkItemResponseDto["actions"][number]>({
        action: ACTION,
        refusal: nullable(
          everyOf<WorkRefusal>({
            closed: true,
            expired: true,
            not_yours: true,
            not_now: true,
            archived: true,
            read_only: true,
            missing_capabilities: true,
            other_side_gone: true,
            cancel_as_side: true,
          }),
        ),
      }),
    ),
    missingCapabilities: array(string),
  }),
);

export const parseListWorkChatsInput = parser(
  exact<Dto.ListWorkChatsInputDto>({ with: id }),
);

export const parseListWorkChatsResponse = parser(
  exact<Dto.ListWorkChatsResponseDto>({
    conversations: array(exact<WorkItem["conversation"]>(reportConversation)),
  }),
);

const CHOICES: Readonly<Record<string, (value: string) => boolean>> = {
  conversationId: id,
  holderParticipantId: id,
  starterParticipantId: id,
  who: id,
  kind: KIND,
  state: oneOf(...WORK_STATES),
  show: oneOf(...WORK_SHOWS),
  ...Object.fromEntries(
    WORK_ROWS_PARAMETERS.map(([, name]) => [
      name,
      (value: string) =>
        /^(?:0|[1-9]\d{0,3})$/.test(value) && Number(value) <= MAX_ROWS,
    ]),
  ),
};

export function checkWorkQuery(query: URLSearchParams): boolean {
  return [...query].every(
    ([name, value]) =>
      Object.hasOwn(CHOICES, name) && CHOICES[name]?.(value) === true,
  );
}
