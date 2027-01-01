import { RESERVED_MENTION_HANDLES } from "@nech/contracts";
import { UUID_PATTERN } from "./return-url";
import { isRecord } from "./shared";

export type Guard<T> = (value: unknown) => value is T;

export function exact<T extends object>(fields: {
  readonly [K in keyof T]-?: Guard<T[K]>;
}): Guard<T> {
  return (value): value is T => {
    if (!isRecord(value)) return false;
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(fields, key) || value[key] === undefined) return false;
    }
    for (const key in fields) {
      if (!fields[key](Object.hasOwn(value, key) ? value[key] : undefined))
        return false;
    }
    return true;
  };
}

export function parser<T>(check: Guard<T>) {
  return (raw: unknown): T | undefined => (check(raw) ? raw : undefined);
}

export function optional<T>(check: Guard<T>): Guard<T | undefined> {
  return (value): value is T | undefined => value === undefined || check(value);
}

export function nullable<T>(check: Guard<T>): Guard<T | null> {
  return (value): value is T | null => value === null || check(value);
}

export function array<T>(
  check: Guard<T>,
  max = Infinity,
  min = 0,
): Guard<readonly T[]> {
  return (value): value is readonly T[] =>
    Array.isArray(value) &&
    value.length >= min &&
    value.length <= max &&
    value.every(check);
}

export function oneOf<const T extends string | boolean>(
  ...choices: readonly T[]
): Guard<T> {
  return (value): value is T => choices.some((choice) => choice === value);
}

export function everyOf<T extends string>(
  words: Readonly<Record<T, true>>,
): Guard<T> {
  return (value): value is T =>
    typeof value === "string" && Object.hasOwn(words, value);
}

export function integer(min: number, max = 2147483647): Guard<number> {
  return (value): value is number =>
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max;
}

export function nonBlank(max: number): Guard<string> {
  return (value): value is string =>
    typeof value === "string" &&
    value.trim() !== "" &&
    Array.from(value).length <= max;
}

export const string: Guard<string> = (value): value is string =>
  typeof value === "string";
export const bool = oneOf(true, false);
export const id: Guard<string> = (value): value is string =>
  string(value) && UUID_PATTERN.test(value);
export const sequence: Guard<string> = (value): value is string =>
  string(value) &&
  /^[1-9]\d{0,18}$/.test(value) &&
  BigInt(value) <= 9223372036854775807n;
export const timestamp: Guard<string> = (value): value is string =>
  string(value) &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));
export const handle: Guard<string> = (value): value is string =>
  string(value) &&
  /^[a-z0-9][a-z0-9_-]{0,30}[a-z0-9]$/.test(value) &&
  !RESERVED_MENTION_HANDLES.includes(value);
export const tag: Guard<string> = (value): value is string =>
  string(value) && /^[a-z0-9](?:[a-z0-9._:-]{0,62}[a-z0-9])?$/.test(value);
export const nonNegative = integer(0);
export const positive = integer(1);
