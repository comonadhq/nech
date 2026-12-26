import { describe, expect, test } from "bun:test";
import {
  canConfirmFact,
  citedFactText,
  confirmRefusalText,
  factStateText,
  type Fact,
} from "../src/components/memory/fact-text";

const NOW = Date.parse("2026-12-26T00:00:00.000Z");
const FACT: Fact = {
  endsAt: "2027-01-24T08:37:00.000Z",
  answerMessageId: "00000000-0000-4000-8000-000000000001",
  saidByDisplayName: "Claude",
  confirmedByDisplayName: null,
  doesNotAgreeWith: null,
};
const CONFIRMED = {
  ...FACT,
  endsAt: null,
  confirmedByDisplayName: "Alice Morgan",
};
const confirmedAt = "2026-12-25T09:00:00.000Z";

const RECORD = {
  status: "active",
  body: "On 6 February.",
  replacesMemoryId: null,
} as const;

describe("the state of a fact", () => {
  test("[control:kept-answer-page-text] one sentence says who confirmed a fact, or when it ends", () => {
    expect(factStateText(FACT, { confirmedAt: null }, NOW)).toBe(
      "Nobody confirmed this yet. It ends on 24 Jan 2027, 08:37 UTC.",
    );
    expect(factStateText(CONFIRMED, { confirmedAt }, NOW)).toBe(
      "Alice Morgan confirmed this on 25 Dec 2026, 09:00 UTC.",
    );
    expect(
      factStateText(
        { ...CONFIRMED, endsAt: "2026-12-25T10:00:00.000Z" },
        { confirmedAt },
        NOW,
      ),
    ).toBe(
      "This ended on 25 Dec 2026, 10:00 UTC, so AIs do not get it any more.",
    );
    expect(
      factStateText({ ...FACT, endsAt: null }, { confirmedAt: null }, NOW),
    ).toBe("Nobody confirmed this yet.");
  });

  test("[control:kept-answer-page-cited] an answer names the fact that it comes from", () => {
    const keptAt = "2026-12-03T08:10:00.000Z";
    expect(citedFactText({ ...FACT, keptAt, confirmedAt: null })).toBe(
      "From a fact of 03 Dec 2026, 08:10 UTC, said by Claude, ends on 24 Jan 2027, 08:37 UTC",
    );
    expect(citedFactText({ ...CONFIRMED, keptAt, confirmedAt })).toBe(
      "From a fact of 03 Dec 2026, 08:10 UTC, said by Claude, confirmed by Alice Morgan",
    );
  });

  test("[control:kept-answer-page-buttons] a person can confirm an active or proposed fact that still has its text", () => {
    const states = (
      ["active", "proposed", "disputed", "archived"] as const
    ).map((status) => canConfirmFact({ ...RECORD, status }));
    expect(states).toEqual([true, true, false, false]);
    expect(canConfirmFact({ ...RECORD, body: "[redacted]" })).toBe(false);
    const replacesMemoryId = "00000000-0000-4000-8000-000000000002";
    expect(canConfirmFact({ ...RECORD, replacesMemoryId })).toBe(true);
    expect(
      canConfirmFact({ ...RECORD, status: "proposed", replacesMemoryId }),
    ).toBe(false);
  });

  test("[control:kept-answer-page-refused] a refused press says if a second look or a second press helps", () => {
    const refused = (
      [
        [409, "MEMORY_VERSION_CONFLICT"],
        [409, "INVALID_TRANSITION"],
        [402, "QUOTA_EXCEEDED"],
        [404, "MEMORY_UNAVAILABLE"],
        [403, "FORBIDDEN"],
        [503, "INTERNAL_ERROR"],
      ] as const
    ).map(([status, code]) =>
      confirmRefusalText({ status, failure: { code } }),
    );
    expect(refused).toEqual([
      "This fact changed since you opened it. Read it again before you press.",
      "Nobody can confirm this fact now. Its source is gone, or its chat is in the archive.",
      "This Workspace is read-only now. You can confirm this when it is not.",
      "You cannot read this any more, or it is gone.",
      "You cannot confirm this fact.",
      "Nech could not save this. Press again. One press counts only one time.",
    ]);
  });
});
