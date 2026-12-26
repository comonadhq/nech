import {
  inlineMentionTokens,
  resolveAgentHarness,
  scanInlineMentions,
  type InlineMentionToken,
  type ListPendingAnswersResponseDto,
} from "@nech/contracts";
import { resolveSenderBadgeSpec } from "./agent-onboarding-model";
import { showCodePoint, showHiddenCharacters } from "./approval-text";

type HeldMessage = NonNullable<
  ListPendingAnswersResponseDto["messages"]
>[number];
type GoesOut = NonNullable<HeldMessage["goesOut"]>;
type Reader = HeldMessage["readers"][number];

export interface GoesOutWords {
  readonly notice: string | null;
  readonly place: string | null;
  readonly label: string | null;
}

const MAX_NAMES_IN_TEXT = 50;
const DOUBLE_QUOTES = /["\u201C-\u201F]/gu;
const SPACE_AROUND_A_SENT_TEXT = /^[ \t\r\n]+|[ \t\r\n]+$/gu;

export const andMore = (count: number): readonly string[] =>
  count === 0 ? [] : [`${count} more`];

const readersWithNoName = (count: number): string =>
  count === 1
    ? "1 reader whose name you cannot see"
    : `${count} readers whose names you cannot see`;

const listOf = (names: readonly string[]): string =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);

const keyOf = (token: InlineMentionToken): string =>
  token.kind === "id" ? `@[nech:p:${token.participantId}]` : `@${token.handle}`;

const namesIn = (text: string): readonly string[] =>
  inlineMentionTokens(
    scanInlineMentions([{ type: "text", text }]),
    MAX_NAMES_IN_TEXT,
  ).map(keyOf);

function describeLabel(
  { agent, readers }: Pick<HeldMessage, "agent" | "readers">,
  senderHarness: string | null,
): string | null {
  if (senderHarness === null) return null;
  const badge = (label: string | null) =>
    resolveSenderBadgeSpec(agent.kind, agent.primaryProvider, label)?.label;
  if (badge(senderHarness) === badge(null)) return null;
  const name = showHiddenCharacters(agent.displayName);
  const label = showHiddenCharacters(
    badge(senderHarness) ?? senderHarness,
  ).replace(DOUBLE_QUOTES, showCodePoint);
  const sentences = [
    `“${label}” stands beside the name of ${name}.`,
    ...(resolveAgentHarness(senderHarness) === undefined
      ? [`${name} wrote this label.`]
      : []),
    ...(readers.some(({ side }) => side === "outside")
      ? ["A guest does not see it."]
      : []),
  ];
  return sentences.join(" ");
}

function describeNotice(
  { answer }: Pick<HeldMessage, "answer">,
  { mentions, mentionsAfterChange }: GoesOut,
  ownText: string | null,
  nameOf: (reader: Reader) => string,
): string | null {
  const before = namesIn(answer);
  const after =
    ownText === null
      ? before
      : namesIn(ownText.replace(SPACE_AROUND_A_SENT_TEXT, ""));
  const keepsAll = before.every((name) => after.includes(name));
  const { people, moreCount } = keepsAll ? mentions : mentionsAfterChange;
  const told =
    people.length === 0 && moreCount > 0
      ? [readersWithNoName(moreCount)]
      : [...people.map(nameOf), ...andMore(moreCount)];
  const nameBehind = new Map(
    mentions.people.map((one) => [
      keyOf({ kind: "id", participantId: one.participantId }),
      nameOf(one),
    ]),
  );
  const others = after
    .filter((name) => !keepsAll || !before.includes(name))
    .map((name) => nameBehind.get(name) ?? name);
  const sentences = [
    ...(told.length === 0
      ? []
      : [
          `Nech tells ${listOf(told)}${ownText === null ? "" : ", also after your change"}.`,
        ]),
    ...(others.length === 0
      ? []
      : [
          `Your text ${told.length === 0 ? "names" : "also names"} ${listOf(others)}. Nech tells who has ${others.length === 1 ? "this name" : "one of these names"} and can read the message.`,
        ]),
  ];
  return sentences.length === 0 ? null : sentences.join(" ");
}

export function describeGoesOut({
  message,
  goesOut,
  chatName,
  nameOf,
  ownText,
}: {
  readonly message: Pick<HeldMessage, "agent" | "readers" | "answer">;
  readonly goesOut: GoesOut;
  readonly chatName: string;
  readonly nameOf: (reader: Reader) => string;
  readonly ownText: string | null;
}): GoesOutWords {
  return {
    notice: describeNotice(message, goesOut, ownText, nameOf),
    place: goesOut.isAlsoInChannel
      ? `In the thread, and also in ${chatName} itself.`
      : null,
    label: describeLabel(message, goesOut.senderHarness),
  };
}
