import { describe, expect, test } from "bun:test";
import {
  checkRetention,
  listDeletedForGood,
  seeLatest,
  typeRetention,
  type RetentionDraft,
  type RetentionFacts,
  type RetentionWindow,
} from "../src/lib/retention-change";

const facts: RetentionFacts = {
  revokedBlobRetentionDays: 30,
  deletedMessageRetentionDays: 30,
  aiUsageRetentionDays: 90,
  auditRetentionDays: 730,
  bounds: {
    revokedBlobRetentionDays: { min: 7, max: 90 },
    deletedMessageRetentionDays: { min: 7, max: 90 },
    aiUsageRetentionDays: { min: 30, max: 90 },
    auditRetentionDays: { min: 365, max: 2555 },
  },
};

const typed = (
  ...entries: readonly (readonly [RetentionWindow, string])[]
): RetentionDraft =>
  entries.reduce<RetentionDraft>(
    (draft, [field, text]) => typeRetention(draft, facts, field, text),
    {},
  );

describe("a change of the storage times", () => {
  test("sends only the numbers that the person changed", () => {
    expect(
      checkRetention(
        typed(
          ["deletedMessageRetentionDays", "90"],
          ["revokedBlobRetentionDays", "31"],
          ["revokedBlobRetentionDays", "30"],
        ),
        facts,
      ),
    ).toEqual({ kind: "ready", values: { deletedMessageRetentionDays: 90 } });
  });

  test("asks before a shorter time deletes data, and a shorter time for events deletes none", () => {
    const check = checkRetention(
      typed(
        ["deletedMessageRetentionDays", "7"],
        ["revokedBlobRetentionDays", "60"],
        ["auditRetentionDays", "365"],
      ),
      facts,
    );
    expect(check).toEqual({
      kind: "shorter",
      fields: ["deletedMessageRetentionDays"],
      values: {
        revokedBlobRetentionDays: 60,
        deletedMessageRetentionDays: 7,
        auditRetentionDays: 365,
      },
    });
    expect(
      listDeletedForGood(["deletedMessageRetentionDays"], {
        deletedMessageRetentionDays: 7,
      }),
    ).toEqual([
      "The earlier versions of messages that somebody deleted more than 7 days ago.",
    ]);
  });

  test("stops when somebody changed the same number, and goes on after the person saw it", () => {
    const draft = typed(["deletedMessageRetentionDays", "60"]);
    const latest = { ...facts, deletedMessageRetentionDays: 45 };
    expect(checkRetention(draft, latest)).toEqual({
      kind: "moved",
      fields: ["deletedMessageRetentionDays"],
    });
    expect(checkRetention(seeLatest(draft, latest), latest)).toEqual({
      kind: "ready",
      values: { deletedMessageRetentionDays: 60 },
    });
    expect(
      checkRetention(draft, { ...facts, deletedMessageRetentionDays: 60 }),
    ).toEqual({ kind: "same" });
  });

  test.each(["", " ", "6", "91", "7.5", "1e1000"])(
    "refuses the text %j",
    (text) => {
      expect(
        checkRetention(typed(["deletedMessageRetentionDays", text]), facts),
      ).toEqual({ kind: "invalid", field: "deletedMessageRetentionDays" });
    },
  );
});
