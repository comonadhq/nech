export const HAS_NEWER_TEXT =
  "You have a newer text here. Nech did not replace it.";

export interface NotDecided {
  readonly itemName: string;
  readonly refusal: string | null;
}

export interface NotDecidedItem extends NotDecided {
  readonly workspaceId: string;
  readonly itemId: string;
  readonly href: string;
}

export type ItemPlace = Pick<NotDecidedItem, "workspaceId" | "itemId">;

export const buildHomeRowHref = (homePath: string, itemId: string): string =>
  `${homePath}?report=${itemId}`;

export const isNewsOfHomeRow = (
  { href, itemId }: Pick<NotDecidedItem, "href" | "itemId">,
  homePath: string,
): boolean => href === buildHomeRowHref(homePath, itemId);

export const isNewsOfPage = (
  { href }: Pick<NotDecidedItem, "href">,
  pagePath: string,
): boolean => href === pagePath || href.startsWith(`${pagePath}?`);

export function describeNotDecided(
  { itemName, refusal }: NotDecided,
  isOver: boolean,
): string {
  if (refusal !== null) return `Not done yet. ${refusal} (${itemName})`;
  return isOver
    ? `This no longer waits for you. Open it to see the result. (${itemName})`
    : `The result is unknown. Open it, and try again. (${itemName})`;
}
