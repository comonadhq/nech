import { expect, test } from "bun:test";
import {
  channelGroupMatchesPrefix,
  parseChannelGroupPath,
  parseChannelGroupPrefix,
} from "@nech/domain";
import postgres from "postgres";
import { ADMIN_URL } from "./test-env";

test("[control:group-sql] SQL and the domain agree on group paths and whole prefixes", async () => {
  const admin = postgres(ADMIN_URL, { max: 1 });
  const max = "a".repeat(32) + "/" + "b".repeat(31);
  const inputs = [
    "ops",
    "ops/",
    "\uFEFFops/\t",
    "ops/billing",
    "ops-legacy",
    "ops /",
    "ops//",
    "a/b/c",
    "a/b/c/d",
    "a/-x",
    "A",
    "é",
    "",
    "_",
    "%",
    "a".repeat(33),
    max,
    max + "/",
    max + "c",
  ];
  try {
    const rows = await admin`
      select path, input, util.normalize_channel_group_path(input) as normalized,
        util.normalize_channel_group_prefix(input) as prefix,
        util.channel_group_matches_prefix(path, input) as matches
      from unnest(${inputs}::text[]) as inputs(input)
      cross join unnest(${[null, "ops", "ops/billing", "ops-legacy", max]}::text[]) as groups(path)`;
    expect(rows.length).toBe(inputs.length * 5);
    for (const row of rows) {
      expect(row.normalized).toBe(parseChannelGroupPath(row.input));
      expect(row.prefix).toBe(parseChannelGroupPrefix(row.input));
      expect(row.matches).toBe(channelGroupMatchesPrefix(row.path, row.input));
    }
  } finally {
    await admin.end();
  }
});
