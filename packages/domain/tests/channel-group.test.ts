import { expect, test } from "bun:test";
import {
  channelGroupMatchesPrefix,
  parseChannelGroupPath,
  parseChannelGroupPrefix,
} from "../src";

test("[control:group-laws] whole segments are reflexive and transitive with either prefix spelling", () => {
  const parts = ["ops", "ops-legacy", "a", "2", "billing", "b-"];
  const paths = parts.flatMap((a) => [
    a,
    ...parts.flatMap((b) => [
      a + "/" + b,
      ...parts.map((c) => [a, b, c].join("/")),
    ]),
  ]);
  for (const path of paths) {
    expect(channelGroupMatchesPrefix(path, path)).toBe(true);
    for (const prefix of parts) {
      const matches = path.split("/")[0] === prefix;
      expect(channelGroupMatchesPrefix(path, prefix)).toBe(matches);
      expect(channelGroupMatchesPrefix(path, prefix + "/")).toBe(matches);
      const middle = path.split("/").slice(0, 2).join("/");
      if (
        channelGroupMatchesPrefix(middle, prefix) &&
        channelGroupMatchesPrefix(path, middle)
      )
        expect(channelGroupMatchesPrefix(path, prefix)).toBe(true);
    }
  }
  expect(channelGroupMatchesPrefix(null, "ops")).toBe(false);
  expect(channelGroupMatchesPrefix("ops-legacy", "ops")).toBe(false);
});
test("channel groups reject malformed paths and trim surrounding whitespace", () => {
  expect(parseChannelGroupPath(" ops/billing ")).toBe("ops/billing");
  expect(parseChannelGroupPrefix(" ops/ ")).toBe("ops");
  expect(parseChannelGroupPath("ops/")).toBeNull();
  const max = "a".repeat(32) + "/" + "b".repeat(31);
  expect(parseChannelGroupPath(max)).toBe(max);
  for (const path of [
    "",
    "/",
    "ops//",
    "o//s",
    "A",
    "x/y/z/4",
    "-a",
    "a/-",
    "é",
    "%",
    "_",
    "x".repeat(33),
    max + "b",
  ]) {
    expect(parseChannelGroupPath(path)).toBeNull();
    expect(parseChannelGroupPrefix(path)).toBeNull();
  }
});
