import type { ListWorkChatsResponseDto } from "@nech/contracts";
import { findLimitProblem } from "./item-actions";
import { addTypedTags } from "./tag-list";

export const NEW_CHAT_ID = "new-chat";
export const MAX_TITLE = 200;
export const MAX_LONG_TEXT = 12_000;

export const REQUEST_ENDS = [
  { id: "3600", label: "in 1 hour" },
  { id: "86400", label: "in 1 day" },
  { id: "259200", label: "in 3 days" },
  { id: "604800", label: "in 1 week" },
  { id: "2592000", label: "in 30 days" },
] as const;

type SharedChat = ListWorkChatsResponseDto["conversations"][number];

export interface ChatChoice {
  readonly id: string;
  readonly label: string;
  readonly kind: SharedChat["kind"] | "new";
}

interface NamedParty {
  readonly participantId: string;
  readonly displayName: string;
}

export interface Reader extends NamedParty {
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly owner: NamedParty | null;
}

export interface NewRequestDraft {
  readonly title: string;
  readonly details: string;
  readonly isForAnyone: boolean;
  readonly personId: string | null;
  readonly chatId: string | null;
  readonly capabilities: readonly string[];
  readonly typedCapability: string;
  readonly endsInSeconds: number;
  readonly isChecked: boolean;
}

export const EMPTY_REQUEST: NewRequestDraft = {
  title: "",
  details: "",
  isForAnyone: false,
  personId: null,
  chatId: null,
  capabilities: [],
  typedCapability: "",
  endsInSeconds: 259_200,
  isChecked: true,
};

export interface NewWorkMessage {
  readonly directMessageWith: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface FieldProblem<Field> {
  readonly field: Field;
  readonly text: string;
  readonly nextStep?: string;
}

export function listChatsWith(
  shared: readonly SharedChat[],
  nameOf: (chat: SharedChat) => string,
  personName: string,
): readonly ChatChoice[] {
  const choices = shared
    .filter(({ archived }) => !archived)
    .map((chat) => ({
      id: chat.conversationId,
      label: nameOf(chat),
      kind: chat.kind,
    }));
  return choices.some(({ kind }) => kind === "dm")
    ? choices
    : [
        { id: NEW_CHAT_ID, label: `New chat with ${personName}`, kind: "new" },
        ...choices,
      ];
}

export function pickChat(
  choices: readonly ChatChoice[],
  wantedId: string | null,
): ChatChoice | null {
  return (
    choices.find(({ id }) => id === wantedId) ??
    choices.find(({ kind }) => kind === "dm" || kind === "new") ??
    choices[0] ??
    null
  );
}

function count(amount: number, one: string, many: string): readonly string[] {
  return amount === 0 ? [] : [`${amount} ${amount === 1 ? one : many}`];
}

const joinNames = (names: readonly string[]): string =>
  new Intl.ListFormat("en-GB").format(names);

export function describeReaders(
  { label, kind }: ChatChoice,
  members: readonly Reader[],
  viewerId: string,
): string {
  if (kind === "dm" || kind === "group_dm" || kind === "new") {
    const readers = new Map(
      members.flatMap(({ participantId, displayName, owner }) => [
        [participantId, displayName] as const,
        ...(owner === null
          ? []
          : [[owner.participantId, owner.displayName] as const]),
      ]),
    );
    readers.delete(viewerId);
    return `${joinNames(["You", ...readers.values()])} can read it.`;
  }
  const has = (...kinds: readonly Reader["kind"][]) =>
    members.filter((member) => kinds.includes(member.kind)).length;
  const who = joinNames([
    ...count(has("human"), "person", "people"),
    ...count(has("agent", "service"), "AI", "AIs"),
    ...count(
      has("external_contact"),
      "guest from outside",
      "guests from outside",
    ),
  ]);
  const everybody =
    kind === "public_channel" ? " Everybody in the Workspace can join." : "";
  return `${who} in ${label} can read it.${everybody}`;
}

export function buildMessage(
  personId: string | null,
  chat: ChatChoice,
  payload: Readonly<Record<string, unknown>>,
): NewWorkMessage {
  return chat.kind === "new"
    ? { directMessageWith: personId, payload }
    : {
        directMessageWith: null,
        payload: { conversationId: chat.id, ...payload },
      };
}

export const MAX_CAPABILITIES = 16;

const addCapabilities = ({ capabilities, typedCapability }: NewRequestDraft) =>
  addTypedTags(
    { tags: capabilities, typed: typedCapability },
    MAX_CAPABILITIES,
  );

export function buildRequestMessage(
  draft: NewRequestDraft,
  chat: ChatChoice,
): NewWorkMessage {
  const title = draft.title.trim();
  const details = draft.details.trim();
  return buildMessage(draft.personId, chat, {
    ...(draft.isForAnyone
      ? { claimable: true, requiredCapabilities: addCapabilities(draft).tags }
      : { assigneeParticipantId: draft.personId }),
    title,
    body: details === "" ? title : details,
    requiresReview: draft.isChecked,
    expiresInSeconds: draft.endsInSeconds,
  });
}

type Rule<Field> = readonly [
  field: Field,
  text: string | null,
  nextStep?: string,
];

export const findAll = <Field>(
  rules: readonly Rule<Field>[],
): readonly FieldProblem<Field>[] =>
  rules.flatMap(([field, text, nextStep]) =>
    text === null
      ? []
      : [{ field, text, ...(nextStep === undefined ? {} : { nextStep }) }],
  );

export function keepTrueProblems<Field>(
  shown: readonly FieldProblem<Field>[],
  findProblems: () => readonly FieldProblem<Field>[],
): readonly FieldProblem<Field>[] {
  if (shown.length === 0) return shown;
  const found = findProblems();
  return shown.filter((one) =>
    found.some(({ field, text }) => field === one.field && text === one.text),
  );
}

export const describeNextStep = ([
  first,
]: readonly FieldProblem<unknown>[]): string =>
  first?.nextStep ?? first?.text ?? "";

export const findTextRule = (
  text: string,
  missing: string,
  limit: number,
): string | null =>
  text.trim() === "" ? missing : findLimitProblem(text, limit);

export type RequestField =
  "title" | "details" | "person" | "capabilities" | "chat";

export function findRequestProblems(
  draft: NewRequestDraft,
  chat: ChatChoice | null,
): readonly FieldProblem<RequestField>[] {
  return findAll<RequestField>([
    ["title", findTextRule(draft.title, "Write what you need.", MAX_TITLE)],
    ["details", findLimitProblem(draft.details, MAX_LONG_TEXT)],
    [
      "person",
      draft.isForAnyone || draft.personId !== null
        ? null
        : "Choose who does it.",
    ],
    [
      "capabilities",
      draft.isForAnyone ? addCapabilities(draft).problem : null,
      "Change what they must know first.",
    ],
    ["chat", chat === null ? "Choose a chat." : null],
  ]);
}

export function describeCreateRefusal(
  status: number,
  code: string | null,
): string {
  if (code === "ARTEFACT_UNAVAILABLE")
    return "A file that goes with it is not there any more. Remove it.";
  if (code === "MEMORY_UNAVAILABLE")
    return "This person or AI cannot get one of the facts. Remove the facts, or choose somebody else.";
  switch (status) {
    case 402:
      return "The Workspace is read-only now, or its plan has reached a limit.";
    case 400:
    case 403:
    case 404:
    case 409:
      return "This person or AI cannot get it in this chat now. Choose a different chat.";
    default:
      return "The server refused this. Try again in a minute.";
  }
}
