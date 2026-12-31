import type { PoolAvailability } from "./work-dependencies";
import { statuses, type ApprovalStatus } from "./approvals-model";
import { UUID_PATTERN } from "./uuid-pattern";
import {
  capitalize,
  WORK_KIND_WORDS,
  WORK_STATE_WORDS,
  type WorkGroupId,
  type WorkRowDto,
  type WorkStateId,
} from "./work-words";

export const WORK_VIEWS = ["list", "board", "approvals"] as const;
export const WORK_GROUPS = [
  "needs_you",
  "in_progress",
  "silent",
  "waits_for_others",
  "not_started",
  "finished",
  "closed",
] as const satisfies readonly WorkGroupId[];
export const WORK_STATES = [
  ...WORK_GROUPS,
  "declined",
  "failed",
  "cancelled",
  "expired",
] as const satisfies readonly WorkStateId[];
export const WORK_KINDS = [
  "request",
  "handoff",
] as const satisfies readonly WorkRowDto["kind"][];
export const WORK_SHOWS = ["waiting", "open", "fits", "hands"] as const;

export interface WorkFilters {
  readonly chat: string | null;
  readonly holder: string | null;
  readonly starter: string | null;
  readonly state: WorkStateId | null;
  readonly kind: WorkRowDto["kind"] | null;
  readonly show: (typeof WORK_SHOWS)[number] | null;
  readonly who: string | null;
  readonly answer: ApprovalStatus | null;
}

export interface OpenTask {
  readonly kind: WorkRowDto["kind"];
  readonly itemId: string;
}

export interface OpenApproval {
  readonly kind: "approval";
  readonly itemId: string;
}

export interface WorkAddress extends WorkFilters {
  readonly view: (typeof WORK_VIEWS)[number];
  readonly open: OpenTask | OpenApproval | null;
  readonly form: WorkRowDto["kind"] | null;
}

export type WorkPlace = Pick<WorkAddress, "open" | "form">;

export function nameWorkPlace({ open, form }: WorkPlace): string | null {
  const itemId = open?.itemId ?? null;
  return form === null ? itemId : `new-${form} ${itemId ?? ""}`;
}

export function keepFiltersFor(
  view: WorkAddress["view"],
  { show, who, ...now }: WorkAddress,
): Partial<WorkFilters> {
  if ((view === "approvals") === (now.view === "approvals")) return {};
  if (view !== "approvals") return { answer: null, holder: null };
  const isWaiting = show === "waiting";
  return {
    state: null,
    kind: null,
    holder: null,
    show: isWaiting ? show : null,
    who: isWaiting ? who : null,
  };
}

export function goToWorkPlace(
  address: WorkAddress,
  { open, form }: WorkPlace,
): WorkAddress {
  const isApproval = open?.kind === "approval";
  const isTask = form !== null || (open !== null && !isApproval);
  const isInView = address.view === "approvals" ? !isTask : !isApproval;
  const view = isInView ? address.view : isApproval ? "approvals" : "list";
  return {
    ...address,
    ...(isInView ? {} : keepFiltersFor(view, address)),
    view,
    open,
    form,
  };
}

export type WorkSearch = Readonly<Record<string, string | null | undefined>>;

const readId = (value: string | null | undefined): string | null =>
  value !== null && value !== undefined && UUID_PATTERN.test(value)
    ? value.toLowerCase()
    : null;
const readOne = <Known extends string>(
  known: readonly Known[],
  value: string | null | undefined,
): Known | null => known.find((option) => option === value) ?? null;

function readOpenTask(search: WorkSearch): OpenTask | null {
  const requestId = readId(search.requestId);
  if (requestId !== null) return { kind: "request", itemId: requestId };
  const handoffId = readId(search.handoffId);
  return handoffId === null ? null : { kind: "handoff", itemId: handoffId };
}

export function readWorkAddress(search: WorkSearch): WorkAddress {
  const approvalId = readId(search.approvalId);
  const view =
    approvalId === null
      ? (readOne(WORK_VIEWS, search.view) ?? "list")
      : "approvals";
  const isTaskView = view !== "approvals";
  const who = readId(search.who);
  const show = readOne(
    isTaskView ? WORK_SHOWS : (["waiting"] as const),
    search.show,
  );
  const isShowComplete = show === "open" || who !== null;
  return {
    view,
    open: isTaskView
      ? readOpenTask(search)
      : approvalId === null
        ? null
        : { kind: "approval", itemId: approvalId },
    form: isTaskView ? readOne(WORK_KINDS, search.new) : null,
    chat: readId(search.in),
    holder: readId(search.holder),
    starter: readId(search.from),
    state: isTaskView ? readOne(WORK_STATES, search.state) : null,
    kind: isTaskView ? readOne(WORK_KINDS, search.kind) : null,
    show: isShowComplete ? show : null,
    who: show !== null && show !== "open" ? who : null,
    answer: isTaskView ? null : readOne(statuses, search.answer),
  };
}

export function writeWorkAddress(
  address: WorkAddress,
): Readonly<Record<string, string | null>> {
  const { view, open, form, chat, holder, starter, state, kind, show, who } =
    address;
  return {
    approvalId: open?.kind === "approval" ? open.itemId : null,
    answer: address.answer,
    new: form,
    view: view === "list" ? null : view,
    requestId: open?.kind === "request" ? open.itemId : null,
    handoffId: open?.kind === "handoff" ? open.itemId : null,
    in: chat,
    holder,
    from: starter,
    state,
    kind,
    show,
    who,
  };
}

export const WORK_ROWS_PARAMETERS = [
  ["needs_you", "needsYouRows"],
  ["in_progress", "inProgressRows"],
  ["silent", "silentRows"],
  ["waits_for_others", "waitsForOthersRows"],
  ["not_started", "notStartedRows"],
  ["finished", "finishedRows"],
  ["closed", "closedRows"],
] as const satisfies readonly (readonly [WorkGroupId, string])[];

export type WorkRows = Readonly<Partial<Record<WorkGroupId, number>>>;

export function buildWorkQuery(
  { chat, holder, starter, state, kind, show, who }: WorkFilters,
  rows: WorkRows,
): string {
  const query = new URLSearchParams();
  const filters = {
    conversationId: chat,
    holderParticipantId: holder,
    starterParticipantId: starter,
    state,
    kind,
    show,
    who,
  };
  for (const [name, value] of Object.entries(filters))
    if (value !== null) query.set(name, value);
  for (const [group, name] of WORK_ROWS_PARAMETERS) {
    const count = rows[group];
    if (count !== undefined) query.set(name, String(count));
  }
  return query.toString();
}

export const NO_WORK_FILTERS: WorkFilters = {
  chat: null,
  holder: null,
  starter: null,
  state: null,
  kind: null,
  show: null,
  who: null,
  answer: null,
};

export interface WorkNames {
  readonly viewerId: string;
  readonly person: (participantId: string) => string | null;
  readonly chat: (conversationId: string) => string | null;
}

export interface WorkChip {
  readonly label: string;
  readonly removed: Partial<WorkFilters>;
}

const UNSEEN = "someone you cannot see";

export function describeWorkFilters(
  filters: WorkFilters,
  names: WorkNames,
  pool: PoolAvailability,
): readonly WorkChip[] {
  const { chat, holder, starter, state, kind, show, who } = filters;
  const nameOf = (id: string) =>
    id === names.viewerId ? "you" : (names.person(id) ?? UNSEEN);
  const chips: WorkChip[] = [];
  if (state !== null)
    chips.push({ label: WORK_STATE_WORDS[state], removed: { state: null } });
  if (chat !== null)
    chips.push({
      label: names.chat(chat) ?? "A chat you cannot see",
      removed: { chat: null },
    });
  if (starter !== null)
    chips.push({
      label: `Asked by ${nameOf(starter)}`,
      removed: { starter: null },
    });
  if (holder !== null)
    chips.push({
      label:
        holder === names.viewerId
          ? "You have it"
          : capitalize(`${nameOf(holder)} has it`),
      removed: { holder: null },
    });
  if (kind !== null)
    chips.push({ label: WORK_KIND_WORDS[kind], removed: { kind: null } });
  if (show !== null)
    chips.push({
      label: describeShow(show, who === null ? "" : nameOf(who), pool),
      removed: { show: null, who: null },
    });
  return chips;
}

function describeShow(
  show: NonNullable<WorkFilters["show"]>,
  person: string,
  pool: PoolAvailability,
): string {
  switch (show) {
    case "open":
      return pool === "unknown" ? "Unassigned" : "Free to take";
    case "waiting":
      return `Waits for ${person}`;
    case "fits":
      return `Fits ${person}`;
    case "hands":
      return person === "you"
        ? "In your hands"
        : capitalize(`${person} does it now`);
    default: {
      const unhandled: never = show;
      return unhandled;
    }
  }
}
