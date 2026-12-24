import type { IsoDate, PublicDocument } from "../../content/public-document";

const LONG_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export const atMidnight = (date: IsoDate) => `${date}T00:00:00Z`;

export function longDate(date: IsoDate): string {
  return LONG_DATE.format(new Date(atMidnight(date)));
}

const MONTH_AND_YEAR = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function monthAndYear(date: IsoDate): string {
  return MONTH_AND_YEAR.format(new Date(atMidnight(date)));
}

export function dayOfMonth(date: IsoDate): number {
  return new Date(atMidnight(date)).getUTCDate();
}

export interface PageDate {
  readonly label: "Published" | "Last checked" | "Last change" | "Last updated";
  readonly date: IsoDate;
}

function newestChange({ blocks }: PublicDocument): IsoDate | undefined {
  return blocks
    .flatMap((block) =>
      block.kind === "changelog" ? block.days.map(({ date }) => date) : [],
    )
    .sort()
    .at(-1);
}

export function pageDates(
  document: PublicDocument,
  updated: IsoDate,
): readonly PageDate[] {
  const lastUpdated = { label: "Last updated", date: updated } as const;
  switch (document.family) {
    case "post":
      return [
        { label: "Published", date: document.published },
        ...(updated > document.published ? [lastUpdated] : []),
      ];
    case "comparison":
      return [{ label: "Last checked", date: document.checked }, lastUpdated];
    case "changelog":
      return [
        { label: "Last change", date: newestChange(document) ?? updated },
      ];
    case "home":
    case "about":
    case "support":
    case "legal":
    case "hub":
    case "docs":
    case "guide":
    case "reference":
      return [lastUpdated];
    default:
      return document satisfies never;
  }
}
