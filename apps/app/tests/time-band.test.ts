import { describe, expect, test } from "bun:test";
import {
  buildTimeBand,
  describeTimeBand,
  listTicks,
  pickScaleTicks,
  placeLabels,
  type BandHistory,
  type BandState,
  type TimeBand,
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
  }: {
    readonly name?: string | null;
    readonly rounds?: number;
    readonly lastHoursAgo?: number;
  } = {},
): Step => ({
  tag,
  name,
  rounds,
  firstAt: hoursAgo(firstHoursAgo),
  lastAt: hoursAgo(lastHoursAgo),
});
const history = (
  steps: readonly Step[],
  lastHoursAgo: number | null,
  {
    silences = [],
    isComplete = true,
  }: {
    readonly silences?: readonly (readonly [from: number, to: number])[];
    readonly isComplete?: boolean;
  } = {},
): BandHistory => ({
  steps,
  silences: silences.map(([from, to]) => ({
    from: hoursAgo(from),
    to: hoursAgo(to),
  })),
  lastFromAiAt: lastHoursAgo === null ? null : hoursAgo(lastHoursAgo),
  isComplete,
});
const build = (
  task: BandHistory,
  state: BandState,
  newestHoursAgo = 0,
): TimeBand =>
  buildTimeBand(task, { state, newestAt: hoursAgo(newestHoursAgo) }, NOW);
const linesOf = ({ lines }: TimeBand) =>
  lines.map(({ from, to, form, tone }) => [from, to, form, tone]);

describe("The time band of a task", () => {
  test("[control:b22-band-silence] the line is dashed exactly in each silence of the AI, also after its last step", () => {
    const band = build(
      history(
        [step("START", 21), step("CI", 18, { rounds: 3, lastHoursAgo: 15 })],
        3,
        {
          silences: [[12, 6]],
        },
      ),
      "moving",
    );
    expect(linesOf(band)).toEqual([
      [0.125, 0.5, "solid", "state"],
      [0.5, 0.75, "dashed", "state"],
      [0.75, 0.875, "solid", "state"],
    ]);
    expect(band.points).toEqual([
      {
        place: 0.125,
        atMs: NOW - 21 * 3_600_000,
        text: "Started",
        rounds: 1,
        isLast: false,
      },
      {
        place: 0.25,
        atMs: NOW - 18 * 3_600_000,
        text: null,
        rounds: 1,
        isLast: false,
      },
      {
        place: 0.375,
        atMs: NOW - 15 * 3_600_000,
        text: "CI ×3",
        rounds: 3,
        isLast: true,
      },
    ]);
    expect(band.lastFromAi).toBe(0.875);
  });

  test("[control:b22-band-unknown] no line stands where a reply can be missing", () => {
    expect(
      linesOf(
        build(
          history([step("START", 18), step("CI", 12), step("PR", 9)], 9, {
            isComplete: false,
          }),
          "moving",
        ),
      ),
    ).toEqual([
      [0.5, 0.625, "solid", "state"],
      [0.625, 1, "dashed", "quiet"],
    ]);
    expect(
      linesOf(
        build(history([step("START", 18)], 3, { isComplete: false }), "moving"),
      ),
    ).toEqual([]);
  });

  test("[control:b22-band-end] after the last message of the AI, each state shows only what Nech knows", () => {
    const after = (state: BandState, newestHoursAgo: number, lastAgo = 6) =>
      linesOf(
        build(
          history([step("QUESTION", lastAgo)], lastAgo),
          state,
          newestHoursAgo,
        ),
      );
    expect(after("need", 6)).toEqual([[0.75, 1, "solid", "wait"]]);
    expect(after("need", 3)).toEqual([[0.875, 1, "solid", "wait"]]);
    expect(after("silent", 6)).toEqual([[0.75, 1, "dashed", "quiet"]]);
    expect(after("moving", 6)).toEqual([[0.75, 1, "dashed", "quiet"]]);
    expect(after("moving", 5, 5)).toEqual([]);
    expect(after("done", 6)).toEqual([]);
  });

  test("[control:b22-band-old] a task older than a day enters at the left edge, and its last step keeps its name", () => {
    expect(
      build(
        history([step("START", 60), step("STEP", 50, { name: "Offers" })], 50, {
          silences: [[60, 50]],
        }),
        "silent",
        50,
      ),
    ).toEqual({
      lines: [{ from: 0, to: 1, form: "dashed", tone: "quiet" }],
      points: [],
      lastFromAi: null,
      earlier: "Offers",
    });
  });

  test("[control:b22-band-true] for each random task, the band has a solid line exactly where the AI is not silent", () => {
    let seed = 5;
    const random = (limit: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % limit;
    };
    for (let run = 0; run < 400; run += 1) {
      let at = 23;
      const times = [at];
      while (at > 0) {
        at -= 1 + random(9);
        if (at >= 0) times.push(at);
      }
      const silences = times.flatMap((to, index) => {
        const from = times[index - 1];
        return from !== undefined && from - to >= 6
          ? [[from, to] as const]
          : [];
      });
      const band = build(
        history(
          times.map((time) => step("STEP", time, { name: `s${time}` })),
          times.at(-1) ?? null,
          { silences },
        ),
        "moving",
      );
      for (let hour = 23; hour > 0; hour -= 1) {
        const place = 1 - (hour - 0.5) / 24;
        const line = band.lines.find(
          ({ from, to }) => from < place && place < to,
        );
        const from = times.findLast((time) => time >= hour);
        const to = times.find((time) => time < hour);
        const expected =
          from === undefined || (to === undefined && from < 6)
            ? undefined
            : from - (to ?? 0) >= 6
              ? "dashed"
              : "solid";
        expect([run, hour, line?.form]).toEqual([run, hour, expected]);
      }
    }
  });
});

describe("The words of the band", () => {
  const describeTask = (task: BandHistory, state: BandState) =>
    describeTimeBand(task, state, NOW);

  test("[control:b22-band-words] a screen reader hears each step, each silence and what the task waits for", () => {
    expect(
      describeTask(
        history(
          [
            step("START", 20),
            step("STEP", 19, { name: "Offers", rounds: 2, lastHoursAgo: 18 }),
            step("QUESTION", 2),
          ],
          2,
          { silences: [[18, 2]] },
        ),
        "need",
      ),
    ).toBe(
      "Started 20 h ago. Offers, 2 times, 18 h ago. Then the AI was silent for 16 h. Question 2 h ago. Waits for you",
    );
  });

  test("[control:b22-band-words-end] a silence after the last step and a message without a tag have words too", () => {
    expect(
      describeTask(
        history([step("PLAN", 12)], 1, { silences: [[12, 3]] }),
        "moving",
      ),
    ).toBe(
      "Plan 12 h ago. Then the AI was silent for 9 h. Last message 1 h ago",
    );
  });

  test("[control:b22-band-person] the report of a person stands on the dashed line of a silence, and its words come after the silence", () => {
    const task = history(
      [step("CI", 11), step("QUESTION", 6), step("CI", 1)],
      1,
      { silences: [[11, 1]] },
    );
    const band = build(task, "moving");
    expect(band.lines.map(({ form }) => form)).toEqual(["dashed"]);
    expect(band.points.map(({ text }) => text)).toEqual([
      "CI",
      "Question",
      "CI",
    ]);
    expect(describeTimeBand(task, "moving", NOW)).toBe(
      "CI 11 h ago. Then the AI was silent for 10 h. Question 6 h ago. CI 1 h ago",
    );
  });

  test("[control:b22-band-words-silent] a silent task says how long, and a cut one says that older steps can be missing", () => {
    expect(
      describeTask(
        history([step("START", 90), step("CI", 47)], 47, { isComplete: false }),
        "silent",
      ),
    ).toBe(
      "Started 3 d ago. Older steps are not shown. CI 47 h ago. Silent for 47 h",
    );
    expect(describeTask(history([step("CI", 0.005)], 0.005), "moving")).toBe(
      "CI now",
    );
  });
});

describe("The labels of the band", () => {
  const measure = (text: string) => text.length * 6;

  test("[control:b22-band-labels] no label covers a different one, and the last step wins", () => {
    const band = build(
      history([step("START", 4), step("PLAN", 3.8), step("REVIEW", 3.6)], 3.6),
      "moving",
    );
    const labels = placeLabels(band, 480, measure);
    expect(labels).toEqual([
      { text: "Review", x: 405, isLast: true },
      { text: "Plan", x: 375, isLast: false },
    ]);
  });

  test("[control:b22-band-labels-narrow] a narrow band has only the label of the last step, inside its edges", () => {
    const band = build(
      history([step("START", 23.9), step("PR", 0.1)], 0.1),
      "moving",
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

test("[control:b22-band-hours-narrow] each line stands on a full quarter of the day, also on a day when the clock changes at midnight", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Africa/Cairo";
  try {
    expect(
      listTicks(new Date(2027, 3, 30, 13, 30).getTime()).map(
        ({ text, isMidnight }) => [text, isMidnight],
      ),
    ).toEqual([
      ["12:00", false],
      ["06:00", false],
      ["Fri 01:00", true],
      ["18:00", false],
    ]);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("[control:b22-band-hours-clock] in a narrow band, no hour covers a different one, and midnight stays", () => {
  const now = new Date(2026, 11, 25, 9, 12).getTime();
  const shown = (width: number) =>
    pickScaleTicks(listTicks(now), width).map(({ text }) => text);
  expect(shown(480)).toEqual(["Fri 00:00", "06:00", "18:00", "12:00"]);
  expect(shown(160)).toEqual(["Fri 00:00"]);
});
