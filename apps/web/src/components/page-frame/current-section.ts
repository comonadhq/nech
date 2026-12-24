export interface SectionPlace {
  readonly id: string;
  readonly top: number;
}

export interface ReadingPlace {
  readonly place: "start" | "middle" | "end";
  readonly hash: string;
}

const READING_LINE_PX = 128;

export function currentSection(
  sections: readonly SectionPlace[],
  { place, hash }: ReadingPlace,
): string | undefined {
  const first = sections[0]?.id;
  switch (place) {
    case "start":
      return first;
    case "middle":
      return (
        sections.findLast(({ top }) => top <= READING_LINE_PX)?.id ?? first
      );
    case "end": {
      const chosen = sections.find(({ id }) => `#${id}` === hash);
      return chosen !== undefined && chosen.top >= 0
        ? chosen.id
        : sections.at(-1)?.id;
    }
    default:
      return place satisfies never;
  }
}
