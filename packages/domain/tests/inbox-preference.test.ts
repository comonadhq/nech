import { expect, test } from "bun:test";
import { Effect } from "effect";
import { parseThreadPreference, parseInboxPollQuery } from "../src";

test("[control:snooze-window] snooze accepts real UTC instants from one minute through thirty days", () => {
  const threadRootMessageId = "80000000-0000-4000-8000-000000000001";
  const now = Date.parse("2028-02-01T12:00:00Z");
  const accepts = (until: string) =>
    Effect.runSync(
      Effect.isSuccess(
        parseThreadPreference(
          { action: "snooze", threadRootMessageId, until },
          now,
        ),
      ),
    );
  for (const until of ["2028-02-01T12:01:00Z", "2028-03-02T12:00:00.000Z"])
    expect(accepts(until)).toBe(true);
  for (const until of [
    "2028-02-01T12:00:59.999Z",
    "2028-03-02T12:00:00.001Z",
    "2028-02-30T12:00:00Z",
    "2028-02-02T12:00:00+00:00",
    "1h",
  ])
    expect(accepts(until)).toBe(false);
  expect(
    Effect.runSync(parseInboxPollQuery({ snoozedOnly: true })).snoozedOnly,
  ).toBe(true);
});
