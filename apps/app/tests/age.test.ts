import { expect, test } from "bun:test";
import { formatAge, formatAgo } from "../src/lib/age";
import { formatShortExpiry } from "../src/lib/item-words";

const NOW = Date.parse("2026-12-25T12:00:00.000Z");
const MINUTE = 60_000;

test("[control:b22-short-times] a short time is a full sentence at each border, also in the last minute", () => {
  expect(
    [
      0,
      MINUTE - 1,
      MINUTE,
      60 * MINUTE,
      47 * 60 * MINUTE,
      48 * 60 * MINUTE,
    ].map((ms) => [formatAge(ms), formatAgo(ms)]),
  ).toEqual([
    ["now", "now"],
    ["now", "now"],
    ["1 min", "1 min ago"],
    ["1 h", "1 h ago"],
    ["47 h", "47 h ago"],
    ["2 d", "2 d ago"],
  ]);
  expect(
    [-1, 0, 1, MINUTE - 1, MINUTE, 23 * 60 * MINUTE].map((ms) =>
      formatShortExpiry(new Date(NOW + ms).toISOString(), NOW),
    ),
  ).toEqual([
    "Expired",
    "Expired",
    "Ends in less than a minute",
    "Ends in less than a minute",
    "Ends in 1 min",
    "Ends in 23 h",
  ]);
});
