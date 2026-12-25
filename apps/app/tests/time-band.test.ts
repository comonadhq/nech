import { describe, expect, test } from "bun:test";
import {
  buildTimeBand,
  describeTimeBand,
  listTicks,
  placeLabels,
  type BandHistory,
} from "../src/lib/time-band";

const NOW = Date.parse("2026-12-25T12:00:00.000Z");
const hoursAgo = (hours: number) =>
  new Date(NOW - hours * 3_600_000).toISOString();

type Step = BandHistory["steps"][number];
const step = (
  tag: Step["tag"],
  firstHoursAgo: number,
  {
    name = null,
    rounds = 1,
    lastHoursAgo = firstHoursAgo,
    hasGap = false,
  }: {
    readonly name?: string | null;
    readonly rounds?: number;
    readonly lastHoursAgo?: number;
    readonly hasGap?: boolean;
  } = {},
): Step => ({
  tag,
  name,
  rounds,
  firstAt: hoursAgo(firstHoursAgo),
  lastAt: hoursAgo(lastHoursAgo),
  hasGap,
});
const history = (
  steps: readonly Step[],
  lastHoursAgo: number | null,
  isComplete = true,
): BandHistory => ({
  steps,
  lastReportAt: lastHoursAgo === null ? null : hoursAgo(lastHoursAgo),
  isComplete,
});

describe("The time band of a task", () => {
  test("[control:b22-band-silence] a line is solid below 6 hours, and dashed from 6 hours on", () => {
    const band = buildTimeBand(
      history([step("START", 18), step("PLAN", 12.01), step("PR", 6)], 6),
      "moving",
      NOW,
    );
    expect(band.lines.map(({ from, to, form }) => [from, to, form])).toEqual([
      [0.25, expect.closeTo(0.49958, 4), "solid"],
      [expect.closeTo(0.49958, 4), 0.75, "dashed"],
    ]);
  });

  test("[control:b22-band-silence] a silence inside one step is dashed too", () => {
    const band = buildTimeBand(
      history(
        [step("CI", 18, { lastHoursAgo: 6, rounds: 3, hasGap: true })],
        6,
      ),
      "moving",
      NOW,
    );
    expect(band.lines).toEqual([
      { from: 0.25, to: 0.75, form: "dashed", tone: "state" },
    ]);
    expect(band.points).toEqual([
      {
        place: 0.25,
        atMs: NOW - 18 * 3_600_000,
        text: null,
        rounds: 1,
        isLast: false,
      },
      {
        place: 0.75,
        atMs: NOW - 6 * 3_600_000,
        text: "CI ×3",
        rounds: 3,
        isLast: true,
      },
    ]);
  });

  test("[control:b22-band-unknown] no line stands where an older report can be missing", () => {
    const band = buildTimeBand(
      history([step("START", 18), step("CI", 12), step("PR", 9)], 9, false),
      "moving",
      NOW,
    );
    expect(band.lines).toEqual([
      { from: 0.5, to: 0.625, form: "solid", tone: "state" },
    ]);
  });

  test.each([
    ["need", [{ from: 0.75, to: 1, form: "solid", tone: "wait" }]],
    ["silent", [{ from: 0.75, to: 1, form: "dashed", tone: "quiet" }]],
    ["moving", []],
    ["done", []],
  ] as const)(
    "[control:b22-band-end] after the last report, the state %s shows only what Nech knows",
    (state, lines) => {
      expect(
        buildTimeBand(history([step("QUESTION", 6)], 6), state, NOW).lines,
      ).toEqual([...lines]);
    },
  );

  test("[control:b22-band-last-report] a message without a tag after the last step moves the end of the line", () => {
    const band = buildTimeBand(history([step("PLAN", 6)], 3), "moving", NOW);
    expect(band.lines).toEqual([
      { from: 0.75, to: 0.875, form: "solid", tone: "state" },
    ]);
    expect(band.lastReport).toBe(0.875);
  });

  test("[control:b22-band-old] a task older than a day enters at the left edge, and its last step keeps its name", () => {
    const band = buildTimeBand(
      history([step("START", 60), step("STEP", 50, { name: "Offers" })], 50),
      "silent",
      NOW,
    );
    expect(band).toEqual({
      lines: [{ from: 0, to: 1, form: "dashed", tone: "quiet" }],
      points: [],
      lastReport: null,
      earlier: "Offers",
    });
  });
});

describe("The words of the band", () => {
  test("[control:b22-band-words] a screen reader hears each step, each silence and what the task waits for", () => {
    const task = history(
      [
        step("START", 20),
        step("STEP", 19, { name: "Offers", rounds: 2, lastHoursAgo: 18 }),
        step("QUESTION", 2),
      ],
      2,
    );
    expect(describeTimeBand(task, "need", NOW)).toBe(
      "Started 20 h ago. Offers, 2 times, 18 h ago. Then nothing for 16 h. Question 2 h ago. Waits for you",
    );
  });

  test("[control:b22-band-words] a silent task says how long, and a cut one says that older steps can be missing", () => {
    expect(
      describeTimeBand(
        history([step("START", 90), step("CI", 47)], 47, false),
        "silent",
        NOW,
      ),
    ).toBe(
      "Started 3 d ago. Older steps are not shown. CI 47 h ago. No report for 47 h",
    );
  });
});

describe("The labels of the band", () => {
  const measure = (text: string) => text.length * 6;

  test("[control:b22-band-labels] no label covers a different one, and the last step wins", () => {
    const band = buildTimeBand(
      history([step("START", 4), step("PLAN", 3.8), step("REVIEW", 3.6)], 3.6),
      "moving",
      NOW,
    );
    const labels = placeLabels(band, 480, measure);
    expect(labels).toEqual([
      { text: "Review", x: 405, isLast: true },
      { text: "Plan", x: 375, isLast: false },
    ]);
  });

  test("[control:b22-band-labels] a narrow band has only the label of the last step, inside its edges", () => {
    const band = buildTimeBand(
      history([step("START", 23.9), step("PR", 0.1)], 0.1),
      "moving",
      NOW,
    );
    expect(placeLabels(band, 120, measure)).toEqual([
      { text: "Pull request", x: 42, isLast: true },
    ]);
  });
});

test("[control:b22-band-hours] the hours are full hours of the day in the time zone of the person", () => {
  const now = new Date(2026, 11, 25, 9, 12).getTime();
  expect(listTicks(now).map(({ text }) => text)).toEqual([
    "06:00",
    "Fri 00:00",
    "18:00",
    "12:00",
  ]);
  expect(listTicks(now)[0]?.place).toBeCloseTo(1 - 3.2 / 24, 5);
});
