import {
  rowDependency,
  type DependencyFact,
  type WorkDependencies,
} from "./work-dependencies";
import { showHiddenCharacters } from "./approval-text";
import { formatSenderName } from "./sender-person";
import {
  capitalize,
  formatShortTime,
  ROW_BUTTON_WORDS,
  WORK_STATE_WORDS,
  type WorkRowDto,
} from "./work-words";

const HOUR_MS = 3_600_000;
const SHOWN_BEFORE_END_MS = 24 * HOUR_MS;

type WorkParty = WorkRowDto["starter"];

export type NamedParty = Omit<WorkParty, "ownerDisplayName"> & {
  readonly ownerDisplayName: string | null | undefined;
};

export interface WorkPersonView {
  readonly name: string;
  readonly mustAct: boolean;
}

export interface WorkHint {
  readonly kind:
    "dependency" | "ends" | "passed_on" | "fits" | "closed" | "stuck";
  readonly text: string;
  readonly isUrgent: boolean;
}

export interface WorkRowView {
  readonly starter: WorkPersonView;
  readonly holder: WorkPersonView;
  readonly isForViewer: boolean;
  readonly quietText: string | null;
  readonly hint: WorkHint | null;
  readonly button: string | null;
  readonly age: string;
  readonly state: string;
  readonly description: string;
}

export interface WorkRowReader {
  readonly dependencies: WorkDependencies;
  readonly participantId: string;
  readonly capabilities: readonly string[];
  readonly nowMs: number;
  readonly formatChat: (conversation: WorkRowDto["conversation"]) => string;
}

export function formatWorkParty(party: NamedParty, viewerId: string): string {
  if (party.participantId === viewerId) return "You";
  if (party.ownerParticipantId === viewerId) return party.displayName;
  return formatSenderName({
    senderDisplayName: party.displayName,
    senderKind: party.kind,
    senderOwnerDisplayName: party.ownerDisplayName,
  });
}

function findTurn(row: WorkRowDto): "starter" | "holder" | null {
  if (row.waitsForParticipantId === row.starter.participantId) return "starter";
  if (row.status === "accepted") return "holder";
  return row.holder !== null &&
    row.waitsForParticipantId === row.holder.participantId
    ? "holder"
    : null;
}

function isFree(row: WorkRowDto): boolean {
  return (
    row.request?.isClaimable === true &&
    row.status === "requested" &&
    row.goneSide !== "asker" &&
    !row.conversation.archived
  );
}

function describeEnd(status: WorkRowDto["status"]): string | null {
  switch (status) {
    case "declined":
    case "failed":
    case "cancelled":
    case "expired":
      return WORK_STATE_WORDS[status].toLowerCase();
    default:
      return null;
  }
}

export interface WorkEnd {
  readonly at: string;
  readonly leftMs: number;
  readonly text: string;
}

export function findWorkEnd(
  { group, status, request }: Pick<WorkRowDto, "group" | "status" | "request">,
  nowMs: number,
): WorkEnd | null {
  const isOpen = group !== "finished" && group !== "closed";
  if (request === null || !isOpen || status === "submitted") return null;
  const at = request.expiresAt;
  const leftMs = Date.parse(at) - nowMs;
  return {
    at,
    leftMs,
    text: leftMs <= 0 ? "time is over" : `ends in ${formatShortTime(leftMs)}`,
  };
}

function findHint(
  row: WorkRowDto,
  reader: WorkRowReader,
  dependency: DependencyFact | null,
): WorkHint | null {
  if (dependency)
    return { kind: "dependency", text: dependency.label, isUrgent: false };
  const closedWord = describeEnd(row.status);
  if (closedWord !== null)
    return { kind: "closed", text: closedWord, isUrgent: false };
  if (row.conversation.archived && row.group !== "finished")
    return { kind: "stuck", text: "archived chat", isUrgent: false };
  const end = findWorkEnd(row, reader.nowMs);
  if (end !== null && end.leftMs <= SHOWN_BEFORE_END_MS)
    return {
      kind: "ends",
      text: end.text,
      isUrgent: end.leftMs <= HOUR_MS,
    };
  if (row.goneSide !== null && row.group !== "finished")
    return { kind: "stuck", text: "somebody left", isUrgent: false };
  if (row.kind === "handoff")
    return { kind: "passed_on", text: "passed on", isUrgent: false };
  const needs = row.request?.requiredCapabilities ?? [];
  const fits =
    row.nextAction === "claim" &&
    needs.length > 0 &&
    needs.every((need) => reader.capabilities.includes(need));
  return fits ? { kind: "fits", text: "fits you", isUrgent: false } : null;
}

function describeButton({ nextAction, request }: WorkRowDto): string | null {
  if (nextAction === null) return null;
  const cameBack = nextAction === "respond" && request?.awaiting === "assignee";
  return cameBack ? "Change" : ROW_BUTTON_WORDS[nextAction];
}

function describeHolder(name: string): string {
  if (name === "free to take") return name;
  return name === "You" ? "You have it" : `${name} has it`;
}

export function describeWorkRow(
  row: WorkRowDto,
  reader: WorkRowReader,
): WorkRowView {
  const { participantId, nowMs, formatChat } = reader;
  const turn = findTurn(row);
  const dependency = rowDependency(row, reader.dependencies);
  const starter = {
    name: formatWorkParty(row.starter, participantId),
    mustAct: turn === "starter",
  };
  const holder = {
    name:
      row.holder === null
        ? isFree(row) && !dependency?.wait
          ? "free to take"
          : "nobody"
        : formatWorkParty(row.holder, participantId),
    mustAct: turn === "holder",
  };
  const isForViewer = row.group === "needs_you";
  const hint = findHint(row, reader, dependency);
  const waitsFor =
    turn === "starter" ? starter.name : turn === "holder" ? holder.name : null;
  return {
    starter,
    holder,
    isForViewer,
    quietText: row.line === null ? null : showHiddenCharacters(row.line.text),
    hint,
    button: describeButton(row),
    age: formatShortTime(Math.max(0, nowMs - Date.parse(row.changedAt))),
    state:
      row.group === "waits_for_others" && waitsFor !== null
        ? `waits for ${waitsFor}`
        : WORK_STATE_WORDS[row.group].toLowerCase(),
    description: [
      `Asked by ${starter.name}`,
      describeHolder(holder.name),
      formatChat(row.conversation),
      ...(hint === null ? [] : [hint.text]),
    ]
      .map((part) => `${capitalize(part)}.`)
      .join(" "),
  };
}
