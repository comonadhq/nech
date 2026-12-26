import type { ApiErrorDto, MemoryRecordDto } from "@nech/contracts";
import { showHiddenCharacters } from "../../lib/approval-text";
import { formatUtcDateTime } from "../../lib/shared";

export type Fact = NonNullable<MemoryRecordDto["fact"]>;
type FactRecord = Pick<
  MemoryRecordDto,
  "confirmedAt" | "status" | "body" | "replacesMemoryId"
>;

const dateOf = (iso: string): string => `${formatUtcDateTime(iso)} UTC`;

const hasEnded = ({ endsAt }: Pick<Fact, "endsAt">, now: number): boolean =>
  endsAt !== null && Date.parse(endsAt) <= now;

export function factStateText(
  fact: Fact,
  { confirmedAt }: Pick<FactRecord, "confirmedAt">,
  now: number,
): string {
  if (fact.endsAt !== null && hasEnded(fact, now))
    return `This ended on ${dateOf(fact.endsAt)}, so AIs do not get it any more.`;
  if (confirmedAt !== null)
    return `${showHiddenCharacters(fact.confirmedByDisplayName ?? "A former member")} confirmed this on ${dateOf(confirmedAt)}.`;
  return fact.endsAt === null
    ? "Nobody confirmed this yet."
    : `Nobody confirmed this yet. It ends on ${dateOf(fact.endsAt)}.`;
}

export const canConfirmFact = ({
  status,
  body,
  replacesMemoryId,
}: Pick<FactRecord, "status" | "body" | "replacesMemoryId">): boolean =>
  body !== "[redacted]" &&
  (status === "active" || (status === "proposed" && replacesMemoryId === null));

export function confirmRefusalText({
  status,
  failure,
}: {
  readonly status: number | null;
  readonly failure: Pick<ApiErrorDto, "code"> | null;
}): string {
  switch (status) {
    case 402:
      return "This Workspace is read-only now. You can confirm this when it is not.";
    case 403:
      return "You cannot confirm this fact.";
    case 404:
      return "You cannot read this any more, or it is gone.";
    case 409:
      return failure?.code === "MEMORY_VERSION_CONFLICT"
        ? "This fact changed since you opened it. Read it again before you press."
        : "Nobody can confirm this fact now. Its source is gone, or its chat is in the archive.";
    default:
      return "Nech could not save this. Press again. One press counts only one time.";
  }
}

export function citedFactText({
  saidByDisplayName,
  keptAt,
  endsAt,
  confirmedAt,
  confirmedByDisplayName,
}: Pick<Fact, "saidByDisplayName" | "endsAt" | "confirmedByDisplayName"> & {
  readonly keptAt: string;
  readonly confirmedAt: string | null;
}): string {
  const name = (text: string | null) =>
    showHiddenCharacters(text ?? "a former member");
  const said = `From a fact of ${dateOf(keptAt)}, said by ${name(saidByDisplayName)}`;
  if (confirmedAt !== null)
    return `${said}, confirmed by ${name(confirmedByDisplayName)}`;
  return endsAt === null ? said : `${said}, ends on ${dateOf(endsAt)}`;
}
