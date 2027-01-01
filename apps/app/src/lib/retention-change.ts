import type { GetRetentionResponseDto } from "@nech/contracts/schemas";
import { retentionBound } from "./compliance-model";

export const RETENTION_WINDOWS = [
  "revokedBlobRetentionDays",
  "deletedMessageRetentionDays",
  "aiUsageRetentionDays",
  "auditRetentionDays",
] as const;

export type RetentionWindow = (typeof RETENTION_WINDOWS)[number];

export type RetentionFacts = Pick<
  GetRetentionResponseDto,
  RetentionWindow | "bounds"
>;

export type RetentionDraft = Readonly<
  Partial<
    Record<RetentionWindow, { readonly text: string; readonly seen: number }>
  >
>;

export type RetentionValues = Readonly<
  Partial<Record<RetentionWindow, number>>
>;

export type RetentionCheck =
  | { readonly kind: "same" }
  | { readonly kind: "invalid"; readonly field: RetentionWindow }
  | { readonly kind: "moved"; readonly fields: readonly RetentionWindow[] }
  | {
      readonly kind: "shorter";
      readonly fields: readonly RetentionWindow[];
      readonly values: RetentionValues;
    }
  | { readonly kind: "ready"; readonly values: RetentionValues };

const DELETED_FOR_GOOD: Readonly<
  Record<RetentionWindow, ((days: string) => string) | null>
> = {
  revokedBlobRetentionDays: (days) =>
    `Files that somebody took back more than ${days} ago.`,
  deletedMessageRetentionDays: (days) =>
    `The earlier versions of messages that somebody deleted more than ${days} ago.`,
  aiUsageRetentionDays: (days) =>
    `Records of the use of AI that are older than ${days} and not from this month.`,
  auditRetentionDays: null,
};

const countDays = (days: number): string =>
  days === 1 ? "1 day" : `${days} days`;

export function typeRetention(
  draft: RetentionDraft,
  facts: RetentionFacts,
  field: RetentionWindow,
  text: string,
  isFresh = true,
): RetentionDraft {
  const { [field]: before, ...others } = draft;
  return isFresh && text === String(facts[field])
    ? others
    : { ...others, [field]: { text, seen: before?.seen ?? facts[field] } };
}

export function checkRetention(
  draft: RetentionDraft,
  latest: RetentionFacts,
): RetentionCheck {
  const typed = RETENTION_WINDOWS.flatMap((field) => {
    const entry = draft[field];
    return entry === undefined
      ? []
      : [{ field, days: Number(entry.text), ...entry }];
  });
  const wrong = typed.find(({ field, text, days }) => {
    const bound = retentionBound(latest.bounds[field]);
    return (
      bound === undefined ||
      text.trim() === "" ||
      !Number.isSafeInteger(days) ||
      days < bound.min ||
      days > bound.max
    );
  });
  if (wrong !== undefined) return { kind: "invalid", field: wrong.field };
  const changed = typed.filter(({ field, days }) => days !== latest[field]);
  if (changed.length === 0) return { kind: "same" };
  const moved = changed.filter(({ field, seen }) => seen !== latest[field]);
  if (moved.length > 0)
    return { kind: "moved", fields: moved.map(({ field }) => field) };
  const values = Object.fromEntries(
    changed.map(({ field, days }) => [field, days]),
  );
  const shorter = changed.filter(
    ({ field, days }) =>
      days < latest[field] && DELETED_FOR_GOOD[field] !== null,
  );
  return shorter.length === 0
    ? { kind: "ready", values }
    : { kind: "shorter", fields: shorter.map(({ field }) => field), values };
}

export const isStored = (
  values: RetentionValues,
  latest: RetentionFacts,
): boolean =>
  RETENTION_WINDOWS.every(
    (field) => values[field] === undefined || values[field] === latest[field],
  );

export function seeLatest(
  draft: RetentionDraft,
  latest: RetentionFacts,
): RetentionDraft {
  return Object.fromEntries(
    RETENTION_WINDOWS.flatMap((field) => {
      const entry = draft[field];
      return entry === undefined || Number(entry.text) === latest[field]
        ? []
        : [[field, { text: entry.text, seen: latest[field] }]];
    }),
  );
}

export function listDeletedForGood(
  fields: readonly RetentionWindow[],
  values: RetentionValues,
): readonly string[] {
  return fields.flatMap((field) => {
    const describe = DELETED_FOR_GOOD[field];
    const days = values[field];
    return describe === null || days === undefined
      ? []
      : [describe(countDays(days))];
  });
}

export const describeMoved = (
  fields: readonly RetentionWindow[],
  draft: RetentionDraft,
  latest: RetentionFacts,
): string =>
  fields
    .map(
      (field) =>
        `${field} changed to ${countDays(latest[field])} after you opened this page. You wrote ${draft[field]?.text ?? ""}.`,
    )
    .concat("Nech saved nothing. Save again to use your number.")
    .join(" ");
