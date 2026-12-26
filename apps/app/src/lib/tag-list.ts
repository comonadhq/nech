import { readTopicList } from "@nech/contracts";

const MOST_TOPICS_READ = 32;

export interface TagList {
  readonly tags: readonly string[];
  readonly typed: string;
}

export const EMPTY_TAG_LIST: TagList = { tags: [], typed: "" };

export interface AddedTags {
  readonly tags: readonly string[];
  readonly rest: string;
  readonly problem: string | null;
}

export const describeWrongWord = (field: string): string =>
  `Change the word in ${field} first.`;

export function addTypedTags(
  { tags: known, typed }: TagList,
  limit: number,
): AddedTags {
  const { topics, dropped } = readTopicList(typed);
  const all = [...new Set([...known, ...topics])];
  const kept = all.slice(0, limit);
  const rest = [...all.slice(limit), ...dropped].join(", ");
  const isFull = all.length > limit || topics.length === MOST_TOPICS_READ;
  return {
    tags: kept.length === known.length ? known : kept,
    rest,
    problem:
      rest === ""
        ? null
        : isFull
          ? `Nech keeps ${limit} here at most. Remove one before you add ${rest}.`
          : `Nech cannot save ${rest}. Use only the letters a to z, digits and hyphens, and 64 characters at most.`,
  };
}
