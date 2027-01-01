import { UUID_PATTERN } from "./uuid-pattern";

export const PEOPLE_SHOWS = ["yours", "guests"] as const;
export const PEOPLE_ONLY = ["needs_you", "recent"] as const;
export const LONGEST_ABOUT = 80;

export interface PeopleFilters {
  readonly show: (typeof PEOPLE_SHOWS)[number] | null;
  readonly only: (typeof PEOPLE_ONLY)[number] | null;
  readonly about: string;
}

export type PeoplePlace =
  | { readonly kind: "participant"; readonly participantId: string }
  | { readonly kind: "links" };

export interface PeopleAddress extends PeopleFilters {
  readonly open: PeoplePlace | null;
}

export type PeopleSearch = Readonly<Record<string, string | null | undefined>>;

export const NO_PEOPLE_FILTERS: PeopleFilters = {
  show: null,
  only: null,
  about: "",
};

const readOne = <Known extends string>(
  known: readonly Known[],
  value: string | null | undefined,
): Known | null => known.find((option) => option === value) ?? null;

function readPlace({ participantId, panel }: PeopleSearch): PeoplePlace | null {
  if (typeof participantId === "string" && UUID_PATTERN.test(participantId))
    return { kind: "participant", participantId: participantId.toLowerCase() };
  return panel === "links" ? { kind: "links" } : null;
}

export function readPeopleAddress(search: PeopleSearch): PeopleAddress {
  return {
    open: readPlace(search),
    show: readOne(PEOPLE_SHOWS, search.show),
    only: readOne(PEOPLE_ONLY, search.only),
    about: [...(search.about ?? "")].slice(0, LONGEST_ABOUT).join(""),
  };
}

export function writePeopleAddress({ open, show, only, about }: PeopleAddress) {
  return {
    participantId: open?.kind === "participant" ? open.participantId : null,
    panel: open?.kind === "links" ? "links" : null,
    show,
    only,
    about: about.trim() === "" ? null : about,
  };
}

export function namePeoplePlace(open: PeoplePlace | null): string | null {
  if (open === null) return null;
  return open.kind === "links" ? "links" : open.participantId;
}

export function buildPeopleHref(
  workspaceSlug: string,
  address: Partial<PeopleAddress>,
): string {
  const query = new URLSearchParams();
  const written = writePeopleAddress({
    open: null,
    ...NO_PEOPLE_FILTERS,
    ...address,
  });
  for (const [key, value] of Object.entries(written))
    if (value !== null) query.set(key, value);
  const path = `/w/${workspaceSlug}/agents`;
  return query.size === 0 ? path : `${path}?${query}`;
}
