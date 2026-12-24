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

export function pageDate(document: PublicDocument, updated: IsoDate): PageDate {
  switch (document.family) {
    case "post":
      return { label: "Published", date: document.published };
    case "comparison":
      return { label: "Last checked", date: document.checked };
    case "changelog":
      return { label: "Last change", date: newestChange(document) ?? updated };
    case "home":
    case "about":
    case "support":
    case "legal":
    case "hub":
    case "docs":
    case "guide":
    case "reference":
      return { label: "Last updated", date: updated };
    default:
      return document satisfies never;
  }
}
