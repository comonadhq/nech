import {
  resolveAgentHarness,
  type ListPendingAnswersResponseDto,
} from "@nech/contracts";
import { resolveSenderBadgeSpec } from "./agent-onboarding-model";
import { showHiddenCharacters } from "./approval-text";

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

export const andMore = (count: number): readonly string[] =>
  count === 0 ? [] : [`${count} more`];

const readersWithNoName = (count: number): string =>
  count === 1
    ? "1 reader whose name you cannot see"
    : `${count} readers whose names you cannot see`;

const listOf = (names: readonly string[]): string =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);

function describeLabel(
  { agent, readers }: Pick<HeldMessage, "agent" | "readers">,
  senderHarness: string | null,
): string | null {
  if (senderHarness === null) return null;
  const badge = (label: string | null) =>
    resolveSenderBadgeSpec(agent.kind, agent.primaryProvider, label)?.label;
  if (badge(senderHarness) === badge(null)) return null;
  const name = showHiddenCharacters(agent.displayName);
  const label = showHiddenCharacters(badge(senderHarness) ?? senderHarness);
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

export function describeGoesOut({
  message,
  goesOut,
  chatName,
  nameOf,
  isChanged,
}: {
  readonly message: Pick<HeldMessage, "agent" | "readers">;
  readonly goesOut: GoesOut;
  readonly chatName: string;
  readonly nameOf: (reader: Reader) => string;
  readonly isChanged: boolean;
}): GoesOutWords {
  const { people, moreCount } = isChanged
    ? goesOut.mentionsAfterChange
    : goesOut.mentions;
  const names =
    people.length === 0 && moreCount > 0
      ? [readersWithNoName(moreCount)]
      : [...people.map(nameOf), ...andMore(moreCount)];
  return {
    notice:
      names.length === 0
        ? null
        : `Nech tells ${listOf(names)}${isChanged ? ", also after your change" : ""}.`,
    place: goesOut.isAlsoInChannel
      ? `In the thread, and also in ${chatName} itself.`
      : null,
    label: describeLabel(message, goesOut.senderHarness),
  };
}
