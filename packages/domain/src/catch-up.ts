export const CATCH_UP_MAX_BYTES = 1_500;
const MAX_TITLE_CHARACTERS = 80;

export const CATCH_UP_GROUPS = [
  "questions",
  "askYourPersonFirst",
  "answers",
  "mentions",
  "work",
  "threads",
] as const;
export type CatchUpGroup = (typeof CATCH_UP_GROUPS)[number];

export type CatchUpSide = "mine" | "member" | "outside";

export interface CatchUpLine {
  readonly id: string;
  readonly from: string;
  readonly side: CatchUpSide;
  readonly company?: string;
  readonly where: string;
  readonly title: string;
  readonly cut?: true;
}

type CatchUpLines = Readonly<Record<CatchUpGroup, readonly CatchUpLine[]>>;

export interface CatchUpFacts extends CatchUpLines {
  readonly you: string;
  readonly since: string;
  readonly cursor: string;
  readonly stillOpen: number;
  readonly places: ReadonlyMap<string, string>;
}

export interface CatchUpAnswer extends Partial<CatchUpLines> {
  readonly you: string;
  readonly cursor: string;
  readonly stillOpen?: number;
  readonly places?: Readonly<Record<string, string>>;
  readonly first?: CatchUpGroup;
  readonly more?: Readonly<Partial<Record<CatchUpGroup, number>>>;
  readonly rest?: string;
}

function toPlainText(text: string): string {
  return text.replace(/\s+/gu, " ").replace(/\p{C}/gu, "").trim();
}

function cleanLine(line: CatchUpLine): CatchUpLine {
  const title = Array.from(toPlainText(line.title));
  const isCut = title.length > MAX_TITLE_CHARACTERS;
  return {
    ...line,
    from: toPlainText(line.from),
    where: toPlainText(line.where),
    ...(line.company === undefined
      ? {}
      : { company: toPlainText(line.company) }),
    title: isCut
      ? title.slice(0, MAX_TITLE_CHARACTERS - 1).join("") + "…"
      : title.join(""),
    ...(isCut ? { cut: true } : {}),
  };
}

function buildAnswer(
  { you, since, cursor, stillOpen, places, ...groups }: CatchUpFacts,
  shown: CatchUpLines,
): CatchUpAnswer {
  const lines = CATCH_UP_GROUPS.flatMap((group) => shown[group]);
  const named = [...places].filter(([place]) =>
    lines.some(({ where }) => where === place),
  );
  const cut = CATCH_UP_GROUPS.flatMap((group) => {
    const count = groups[group].length - shown[group].length;
    return count > 0 ? [[group, count] as const] : [];
  });
  return {
    you,
    cursor,
    ...(stillOpen > 0 ? { stillOpen } : {}),
    ...(named.length > 0 ? { places: Object.fromEntries(named) } : {}),
    ...Object.fromEntries(
      CATCH_UP_GROUPS.flatMap((group) =>
        shown[group].length > 0 ? [[group, shown[group]] as const] : [],
      ),
    ),
    ...(lines.length === 0 && cut[0] ? { first: cut[0][0] } : {}),
    ...(cut.length > 0
      ? {
          more: Object.fromEntries(cut),
          rest: `catch_up {cursor: ${JSON.stringify(since)}, group, afterId}`,
        }
      : {}),
  };
}

function fits(answer: CatchUpAnswer): boolean {
  return (
    new TextEncoder().encode(JSON.stringify(answer)).length <=
    CATCH_UP_MAX_BYTES
  );
}

export function composeCatchUp(raw: CatchUpFacts): CatchUpAnswer {
  const cleaned = (lines: readonly CatchUpLine[]) => lines.map(cleanLine);
  const facts: CatchUpFacts = {
    ...raw,
    you: toPlainText(raw.you),
    places: new Map(
      [...raw.places].map(([place, id]) => [toPlainText(place), id]),
    ),
    questions: cleaned(raw.questions),
    askYourPersonFirst: cleaned(raw.askYourPersonFirst),
    answers: cleaned(raw.answers),
    mentions: cleaned(raw.mentions),
    work: cleaned(raw.work),
    threads: cleaned(raw.threads),
  };
  let shown: CatchUpLines = {
    questions: [],
    askYourPersonFirst: [],
    answers: [],
    mentions: [],
    work: [],
    threads: [],
  };
  const showNext = (group: CatchUpGroup): boolean => {
    const next = facts[group][shown[group].length];
    if (next === undefined) return false;
    const longer = { ...shown, [group]: [...shown[group], next] };
    if (!fits(buildAnswer(facts, longer))) return false;
    shown = longer;
    return true;
  };
  for (const group of CATCH_UP_GROUPS) showNext(group);
  for (const group of CATCH_UP_GROUPS) while (showNext(group));
  return buildAnswer(facts, shown);
}
