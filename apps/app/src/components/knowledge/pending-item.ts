import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { showHiddenCharacters } from "../../lib/approval-text";
import { describeRefusal } from "../../lib/item-actions";
import { formatUtcDateTime } from "../../lib/shared";
import { describeGoesOut, type GoesOutWords } from "../../lib/what-goes-out";
import {
  afterRefusalText,
  agentOf,
  blockerText,
  chatOf,
  nameInSentence,
  nameOf,
  realTextOf,
  refusalText,
  resultText,
  sourceTitle,
  tryAgainText,
  whyItWaits,
  type PendingAnswer,
} from "./pending-answer-text";

export type PendingMessage = NonNullable<
  ListPendingAnswersResponseDto["messages"]
>[number];

export type PendingItem =
  | { readonly kind: "answer"; readonly item: PendingAnswer }
  | { readonly kind: "message"; readonly item: PendingMessage };

export const fileNamesOf = (pending: PendingItem): readonly string[] =>
  pending.kind === "message"
    ? pending.item.filenames
    : pending.item.sources.flatMap((source) =>
        source.kind === "artefact_version" ? [sourceTitle(source)] : [],
      );

export interface PendingWords {
  readonly lead: string;
  readonly place: string;
  readonly title: string;
  readonly details: readonly string[];
  readonly askerText: string | null;
  readonly text: string;
  readonly afterTheChange: (ownText: string) => string;
  readonly sendLabel: string;
  readonly newerText: string | null;
  readonly blocker: string | null;
  readonly noLongerWaits: string;
  readonly afterRefusal: (lastRefusal: string | null) => string;
  readonly result: (decided: Parameters<typeof resultText>[0]) => string;
  readonly refusal: (code: string | null, status: number | null) => string;
  readonly tryAgain: typeof tryAgainText;
}

const isForTheChat = ({ asker, agent }: PendingMessage): boolean =>
  asker.participantId === agent.participantId;

const isOutOfReach = ({ asker, readers }: PendingMessage): boolean =>
  asker.side !== "mine" &&
  !readers.some(({ participantId }) => participantId === asker.participantId);

function reasonOf(item: PendingMessage): string {
  const { reason, asker, agent } = item;
  if (isForTheChat(item))
    return `The same words or the same file wait or got your no in this chat, so ${agentOf({ agent })} asks you first.`;
  const name = nameOf(asker);
  const before = `, so ${agentOf({ agent })} asks you first.`;
  switch (reason) {
    case "answers":
      return `It answers a message of ${name}${before}`;
    case "thread":
      return `${name} wrote in this thread${before}`;
    case "mentions":
      return `It names ${name}${before}`;
    case "next":
      return `It comes directly after a message of ${name}${before}`;
    case "question":
      return `It comes after a question of ${name}${before}`;
    case "no_answer":
      return `A question of ${name} got no answer, or a text about it did not go out. For 7 days, ${agentOf({ agent })} asks you before it writes to ${name}. This ends with your next yes.`;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export const newerTextOf = ({
  agent,
  newerTextAt,
}: Pick<PendingMessage, "agent" | "newerTextAt">): string | null =>
  newerTextAt === null
    ? null
    : `${agentOf({ agent })} wrote again here on ${formatUtcDateTime(newerTextAt)} UTC. Nech keeps only this message. Ask ${agentOf({ agent })} what changed before you send.`;

function messageRefusalText(
  code: string | null,
  status: number | null,
): string {
  switch (code) {
    case "CONFLICT":
      return "Something changed since you opened this. Read it again before you send.";
    case "INVALID_TRANSITION":
      return "This message did not wait any more, so your press sent nothing.";
    case "QUOTA_EXCEEDED":
      return "Nech cannot send this message now. The Workspace is read-only, or it reached its limit of messages for this month. You can still select “Do not send”.";
    case "POLICY_BUDGET_EXCEEDED":
      return "This talk between AIs reached its limit of automatic messages, so the message cannot go out. You can write there yourself.";
    default:
      return describeRefusal(status);
  }
}

function messageBlockerText({
  blockedBy,
  agent,
  asker,
}: PendingMessage): string | null {
  switch (blockedBy) {
    case "file_gone":
      return `A file of this message is not here any more, so the message cannot go out. Select “Do not send” and ask ${agentOf({ agent })} to send it again.`;
    case "thread_gone":
      return "The first message of this thread is deleted, so nothing can go out there.";
    default:
      return blockerText({ blockedBy, agent, asker });
  }
}

export function goesOutOf(
  item: PendingMessage,
  ownText: string | null,
): GoesOutWords | null {
  if (item.goesOut === undefined) return null;
  return describeGoesOut({
    message: item,
    goesOut: item.goesOut,
    chatName: chatOf(item.chat),
    nameOf: nameInSentence,
    ownText,
  });
}

function afterTheChangeOf(item: PendingMessage, ownText: string): string {
  const count = item.dataBlocks?.length ?? 0;
  if (count > 0) {
    const cards = count === 1 ? "1 data card goes" : `${count} data cards go`;
    const files = item.filenames.length === 0 ? "" : " and the files below";
    return `${cards} out unchanged with your text${files}.`;
  }
  const goesOut = goesOutOf(item, ownText);
  if (goesOut !== null && Object.values(goesOut).some((row) => row !== null))
    return item.answer === ""
      ? "This text goes out with what stands below."
      : `This text goes out in place of the text of ${agentOf(item)}. What stands below goes with it.`;
  return item.filenames.length === 0
    ? "Only this text goes out."
    : "This text goes out with the files below.";
}

function messageWords(item: PendingMessage): PendingWords {
  const agent = agentOf(item);
  const blocker = messageBlockerText(item);
  const goesPastTheAsker = blocker === null && isOutOfReach(item);
  const to =
    isForTheChat(item) || goesPastTheAsker
      ? chatOf(item.chat)
      : nameOf(item.asker);
  const nobody = "After “Do not send”, nobody gets a message.";
  const files = item.filenames.length === 1 ? "file" : "files";
  const content = item.dataBlocks?.length
    ? "message"
    : item.answer === ""
      ? files
      : "text";
  const title = `${agent} wants to send this to ${to}`;
  return {
    lead:
      item.askerText === null
        ? title
        : `${nameOf(item.asker)} wrote this. ${agent} wants to send the ${content} below.`,
    place: `In ${chatOf(item.chat)}`,
    title,
    details: [
      reasonOf(item),
      ...(goesPastTheAsker
        ? [
            `${nameOf(item.asker)} will not read this. It goes to the people who are in ${chatOf(item.chat)} now.`,
          ]
        : []),
    ],
    askerText:
      item.askerText === null ? null : showHiddenCharacters(item.askerText),
    text: item.answer,
    afterTheChange: (ownText) => afterTheChangeOf(item, ownText),
    sendLabel: "Send message",
    newerText: newerTextOf(item),
    blocker,
    noLongerWaits:
      "This message does not wait any more. Its time ended, or you decided it in a different window.",
    afterRefusal: () => (blocker === null ? nobody : `${blocker} ${nobody}`),
    result: ({ status }) => {
      switch (status) {
        case "sent":
          return `You sent the message of ${agent} to ${to}.`;
        case "changed":
          return `You sent your own text to ${to}, in the name of ${agent}.`;
        case "refused":
          return "You did not send the message. Nobody got it.";
        default: {
          const unhandled: never = status;
          return unhandled;
        }
      }
    },
    refusal: messageRefusalText,
    tryAgain: (decision) =>
      decision === "send" ? "Send message, try again" : tryAgainText(decision),
  };
}

function answerWords(item: PendingAnswer): PendingWords {
  const why = whyItWaits(item);
  const lead = `${nameOf(item.asker)} asks ${agentOf(item)}`;
  return {
    lead,
    place: `${lead} in ${chatOf(item.chat)}`,
    title: showHiddenCharacters(item.question),
    details: [
      showHiddenCharacters(item.purpose),
      ...(why === null ? [] : [why]),
    ],
    askerText: null,
    text: realTextOf(item),
    afterTheChange: () => "Only this text goes out, with no source.",
    sendLabel: "Send answer",
    newerText: null,
    blocker: blockerText(item),
    noLongerWaits: `This answer does not wait any more. ${agentOf(item)} wrote a newer text, the question ended, or you decided it in a different window.`,
    afterRefusal: (lastRefusal) => afterRefusalText(item, lastRefusal),
    result: (decided) => resultText(decided, item.asker),
    refusal: refusalText,
    tryAgain: tryAgainText,
  };
}

export const readOnlyTextOf = ({ kind }: Pick<PendingItem, "kind">): string =>
  kind === "answer"
    ? "This Workspace is read-only now. You can decide when it is not."
    : "This Workspace is read-only now. You can only select “Do not send”.";

export const wordsOf = (pending: PendingItem): PendingWords =>
  pending.kind === "answer"
    ? answerWords(pending.item)
    : messageWords(pending.item);
