import { describe, expect, test } from "bun:test";
import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  type ParticipantId,
} from "@nech/auth";
import {
  REPORT_GAP_MS,
  REPORT_TAGS,
  WORKFLOW_STATUS_TAGS,
  type ReportTag,
  type WorkflowStatusTag,
} from "@nech/contracts";
import {
  AGENT_REPORT_GROUPS,
  classifyAgentReport,
  decodeAgentReportCursor,
  encodeAgentReportCursor,
  addReportHistories,
  foldTaskMessages,
  pageAgentReports,
  parseAgentReportQuery,
  QUIET_AFTER_MS,
  type AgentReport,
  type AgentReportFacts,
  type AgentReportQuery,
  type ReportStep,
  type TaskAuthor,
  type TaskMessage,
} from "@nech/domain";
import { Effect } from "effect";

function must<T>(
  result: { readonly ok: true; readonly value: T } | { readonly ok: false },
): T {
  if (!result.ok) throw new Error("invalid fixture");
  return result.value;
}
const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = (n: number) => must(parseParticipantId(uuid(n)));
const message = (n: number) => must(parseMessageId(uuid(n)));
const conversation = (n: number) => must(parseConversationId(uuid(n)));

const VIEWER = person(1);
const OTHER = person(2);
const AI = person(3);
const NOW = new Date("2026-12-24T12:00:00.000Z");
const viewer = { participantId: VIEWER, observedAt: NOW };

interface Shape {
  readonly n?: number;
  readonly stage?: ReportTag;
  readonly newestTag?: ReportTag | null;
  readonly ageMs?: number;
  readonly mentions?: boolean;
  readonly sender?: ParticipantId;
  readonly owner?: ParticipantId | null;
  readonly title?: string;
}

function facts({
  n = 100,
  stage = "START",
  newestTag = stage,
  ageMs = 0,
  mentions = false,
  sender = AI,
  owner = VIEWER,
  title = "Task",
}: Shape): AgentReportFacts {
  const base = {
    messageId: message(n),
    postedAt: new Date(NOW.getTime() - ageMs),
    senderParticipantId: AI,
    stepName: null,
    title,
    nextAction: null,
    pullRequest: null,
  };
  return {
    ai: {
      participantId: owner === VIEWER ? AI : person(4),
      displayName: "Codex",
      kind: "agent",
      primaryProvider: "codex",
      ownerParticipantId: owner,
      ownerDisplayName: owner === null ? null : "Somebody",
    },
    conversation: {
      conversationId: conversation((n % 3) + 10),
      kind: "public_channel",
      channelSlug: "general",
      channelName: "General",
      archived: false,
    },
    root: { ...base, tag: "START" },
    latestReport: { ...base, tag: stage },
    latestStage: stage === "STEP" ? null : stage,
    newest: { ...base, tag: newestTag, senderParticipantId: sender },
    newestMentionsViewer: mentions,
  };
}

const query = (over: Partial<AgentReportQuery> = {}): AgentReportQuery => ({
  _tag: "AgentReportQuery",
  audience: "all",
  includeWaiting: false,
  includeHeld: false,
  includeSteps: false,
  limit: 50,
  ...over,
});

const EXPECTED_GROUP = {
  START: "in_progress",
  PLAN: "in_progress",
  QUESTION: "needs_you",
  BLOCKED: "needs_you",
  PR: "in_progress",
  REVIEW: "in_progress",
  CI: "in_progress",
  MERGED: "finished",
  RELEASED: "finished",
  DONE: "finished",
} as const;

function mixedReports(count: number): readonly AgentReport[] {
  return Array.from({ length: count }, (_, i) =>
    classifyAgentReport(
      facts({
        n: 1000 + ((i * 37) % count),
        stage: WORKFLOW_STATUS_TAGS[i % 10] ?? "START",
        ageMs: ((i * 7) % 5) * 11 * 60 * 60 * 1000,
        mentions: i % 9 === 0,
      }),
      viewer,
    ),
  );
}

describe("agent reports", () => {
  test("[control:b02-one-group] each tag and age gives exactly one group", () => {
    for (const stage of WORKFLOW_STATUS_TAGS) {
      const group = EXPECTED_GROUP[stage];
      const at = (ageMs: number) =>
        classifyAgentReport(facts({ stage, ageMs }), viewer).group;
      expect(at(0)).toBe(group);
      expect(at(QUIET_AFTER_MS - 1)).toBe(group);
      expect(at(QUIET_AFTER_MS)).toBe(
        group === "in_progress" ? "quiet" : group,
      );
    }
  });

  test("[control:b02-recorded-need] only a Mention or a recorded tag needs a person, whatever the words say", () => {
    const words = facts({ title: "Await owner merge grant. Please approve!" });
    expect(classifyAgentReport(words, viewer)).toMatchObject({
      group: "in_progress",
      need: null,
    });
    const need = (shape: Shape) =>
      classifyAgentReport(facts(shape), viewer).need;
    expect(need({ mentions: true, stage: "DONE" })).toBe("mention");
    expect(need({ stage: "QUESTION" })).toBe("question");
    expect(need({ stage: "BLOCKED" })).toBe("blocked");
    expect(
      need({ stage: "QUESTION", newestTag: null, sender: OTHER }),
    ).toBeNull();
    expect(
      need({ mentions: true, stage: "QUESTION", sender: VIEWER }),
    ).toBeNull();
  });

  test("[control:b02-answered-question] an answered question is in progress and keeps its stage", () => {
    expect(
      classifyAgentReport(
        facts({ stage: "QUESTION", newestTag: null, sender: VIEWER }),
        viewer,
      ),
    ).toMatchObject({ group: "in_progress", stage: "QUESTION", need: null });
  });

  test("[control:b02-audience] the start view has your own AI, and another AI only while it mentions you", () => {
    const reports = [
      facts({ n: 101 }),
      facts({ n: 102, owner: OTHER }),
      facts({ n: 103, owner: OTHER, mentions: true }),
      facts({ n: 104, owner: OTHER, stage: "QUESTION" }),
      facts({ n: 105, owner: null }),
    ].map((fact) => classifyAgentReport(fact, viewer));
    const ids = (audience: "mine" | "all") =>
      pageAgentReports(reports, query({ audience }), viewer, [])
        .reports.map(({ rootMessageId }) => rootMessageId)
        .toSorted();
    expect(ids("mine")).toEqual([message(101), message(103)]);
    expect(ids("all")).toEqual([101, 102, 103, 104, 105].map(message));
  });

  test("[control:b02-pages-equal-list] the pages joined in order equal the ordered list and the counts", () => {
    const reports = mixedReports(83);
    const whole = pageAgentReports(reports, query({ limit: 100 }), viewer, []);
    expect(whole.nextCursor).toBeNull();
    expect(new Set(whole.reports.map((r) => r.rootMessageId)).size).toBe(83);
    for (const limit of [1, 7, 82, 83]) {
      const joined: AgentReport[] = [];
      let cursor: AgentReportQuery["cursor"];
      do {
        const page = pageAgentReports(
          reports,
          query({ limit, cursor }),
          viewer,
          [],
        );
        expect(page.counts).toEqual(whole.counts);
        joined.push(...page.reports);
        cursor =
          page.nextCursor === null
            ? undefined
            : must(
                decodeAgentReportCursor(
                  encodeAgentReportCursor(page.nextCursor),
                ),
              );
      } while (cursor !== undefined);
      expect(joined).toEqual([...whole.reports]);
    }
    for (const group of AGENT_REPORT_GROUPS)
      expect(whole.counts[group]).toBe(
        whole.reports.filter((report) => report.group === group).length,
      );
    const order = whole.reports.map((r) =>
      AGENT_REPORT_GROUPS.indexOf(r.group),
    );
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });

  test("[control:b02-filters] a filter changes rows and counts but not the filter options", () => {
    const reports = mixedReports(60);
    const all = pageAgentReports(reports, query(), viewer, []);
    const one = pageAgentReports(
      reports,
      query({ stage: "CI", conversationId: conversation(11) }),
      viewer,
      [],
    );
    expect(one.reports.length).toBeGreaterThan(0);
    for (const report of one.reports) {
      expect(report.stage).toBe("CI");
      expect(report.conversation.conversationId).toBe(conversation(11));
    }
    expect(Object.values(one.counts).reduce((a, b) => a + b)).toBe(
      one.reports.length,
    );
    expect(one.conversations).toEqual(all.conversations);
    expect(one.ais).toEqual(all.ais);
  });

  test("[control:b02-cursor] a changed cursor gives an input failure", () => {
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const at = NOW.toISOString();
    for (const cursor of [
      "not a cursor!",
      encode({}),
      encode([at, "needs_you", at]),
      encode([at, "other", at, uuid(1)]),
      encode(["yesterday", "quiet", at, uuid(1)]),
      encode([at, "quiet", "2026-13-40T00:00:00.000Z", uuid(1)]),
      encode([at, "quiet", at, "x"]),
    ])
      expect(
        Effect.runSync(Effect.flip(parseAgentReportQuery({ cursor })))._tag,
      ).toBe("InvalidInput");
    expect(Effect.runSync(parseAgentReportQuery({}))).toMatchObject({
      audience: "mine",
      limit: 50,
    });
  });
});

describe("the steps of a task", () => {
  const HOUR = 3_600_000;
  const report = (
    hours: number,
    tag: ReportTag,
    stepName: string | null = null,
  ): TaskMessage => ({
    tag,
    stepName,
    author: "ai",
    postedAt: new Date(NOW.getTime() + hours * HOUR),
  });

  test("reports of one step that follow each other are one step with its rounds, until a silence ends it", () => {
    expect(REPORT_GAP_MS).toBe(6 * HOUR);
    const { steps, silences } = foldTaskMessages([
      report(0, "START"),
      report(1, "STEP", "Offers"),
      report(2, "STEP", "Offers"),
      report(3, "STEP", "Booked"),
      report(4, "CI"),
      report(10, "CI"),
      report(11, "CI"),
      report(12, "STEP", "Offers"),
    ]);
    const hours = (time: Date) => (time.getTime() - NOW.getTime()) / HOUR;
    expect(
      steps.map(({ tag, name, rounds, firstAt, lastAt }) => [
        tag,
        name,
        rounds,
        hours(firstAt),
        hours(lastAt),
      ]),
    ).toEqual([
      ["START", null, 1, 0, 0],
      ["STEP", "Offers", 2, 1, 2],
      ["STEP", "Booked", 1, 3, 3],
      ["CI", null, 1, 4, 4],
      ["CI", null, 2, 10, 11],
      ["STEP", "Offers", 1, 12, 12],
    ]);
    expect(silences.map(({ from, to }) => [hours(from), hours(to)])).toEqual([
      [4, 10],
    ]);
  });

  test("[control:b22-silence] only an AI ends a silence, also without a tag, and a person does not, also with a tag", () => {
    const say = (
      hour: number,
      author: TaskAuthor,
      tag: ReportTag | null = null,
    ): TaskMessage => ({ ...report(hour, "START"), tag, author });
    const foldWith = (...between: readonly TaskMessage[]) =>
      foldTaskMessages([report(0, "CI"), ...between, report(10, "CI")]);
    expect(foldWith(say(5, "person")).silences).toHaveLength(1);
    expect(foldWith(say(5, "other_ai")).silences).toHaveLength(1);
    expect(foldWith(say(5, "ai")).silences).toEqual([]);
    expect(foldWith(say(5, "ai")).steps).toHaveLength(1);
    expect(foldWith(say(5, "other_ai", "REVIEW")).silences).toEqual([]);
    const asked = foldWith(say(5, "person", "QUESTION"));
    expect(asked.silences).toEqual([
      { from: report(0, "CI").postedAt, to: report(10, "CI").postedAt },
    ]);
    expect(asked.steps.map(({ tag }) => tag)).toEqual(["CI", "QUESTION", "CI"]);
    const closed = foldTaskMessages([
      report(0, "CI"),
      say(1, "person", "PLAN"),
      say(20, "person", "DONE"),
    ]);
    expect(closed.silences).toEqual([
      { from: report(0, "CI").postedAt, to: report(20, "CI").postedAt },
    ]);
    const same = foldWith(say(1, "person", "CI"), report(2, "CI"));
    expect(same.steps.map(({ rounds }) => rounds)).toEqual([1, 1, 1, 1]);
  });

  test("[control:b22-clock-goes-back] a step never ends before it starts when two Messages have their times in the other order", () => {
    const { steps, silences } = foldTaskMessages([
      report(1, "CI"),
      report(0.9, "CI"),
      report(0.8, "DONE"),
      report(6.95, "DONE"),
    ]);
    const at = (hours: number) => report(hours, "CI").postedAt;
    expect(
      steps.map(({ tag, firstAt, lastAt }) => [tag, firstAt, lastAt]),
    ).toEqual([
      ["CI", at(1), at(1)],
      ["DONE", at(1), at(6.95)],
    ]);
    expect(silences).toEqual([]);
  });

  test("[control:b22-steps-equal-messages] the steps have each tagged Message one time and in its order, and each silence of the AI has its place between two steps or after the last one", () => {
    let seed = 7;
    const random = (limit: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % limit;
    };
    const pickAuthor = (): TaskAuthor =>
      (["ai", "ai", "other_ai", "person"] as const)[random(4)] ?? "ai";
    for (let run = 0; run < 500; run += 1) {
      let at = 0;
      const messages = Array.from({ length: random(30) }, (): TaskMessage => {
        at += random(9);
        const tag = REPORT_TAGS[random(REPORT_TAGS.length)] ?? "START";
        const said = report(at, tag, tag === "STEP" ? `s${random(2)}` : null);
        return random(3) === 0
          ? { ...said, tag: null, stepName: null, author: pickAuthor() }
          : { ...said, author: pickAuthor() };
      });
      const { steps, silences } = foldTaskMessages(messages);
      const tagged = messages.filter(({ tag }) => tag !== null);
      let next = 0;
      const stepsOfPeople = new Set<ReportStep>();
      for (const step of steps) {
        const own = tagged.slice(next, next + step.rounds);
        next += step.rounds;
        if (own.some(({ author }) => author === "person")) {
          expect(step.rounds).toBe(1);
          stepsOfPeople.add(step);
        }
        expect(own.map(({ tag, stepName }) => [tag, stepName])).toEqual(
          own.map(() => [step.tag, step.name]),
        );
        expect([step.firstAt, step.lastAt]).toEqual([
          own[0]?.postedAt ?? new Date(0),
          own.at(-1)?.postedAt ?? new Date(0),
        ]);
        if (step.rounds > 1)
          expect(
            silences.filter(
              ({ from, to }) => from < step.lastAt && to > step.firstAt,
            ),
          ).toEqual([]);
      }
      expect(next).toBe(tagged.length);
      const active = messages.filter(
        ({ tag, author }) =>
          author === "ai" || (author === "other_ai" && tag !== null),
      );
      const lastReport = tagged.at(-1);
      const known =
        lastReport?.author === "person" && active.length > 0
          ? [...active, lastReport]
          : active;
      expect(silences).toEqual(
        known.flatMap(({ postedAt: to }, index) => {
          const from = known[index - 1]?.postedAt;
          return from !== undefined &&
            to.getTime() - from.getTime() >= REPORT_GAP_MS
            ? [{ from, to }]
            : [];
        }),
      );
      expect(
        steps.filter((step, index) => {
          const last = steps[index - 1];
          return (
            step.tag === last?.tag &&
            step.name === last.name &&
            !stepsOfPeople.has(step) &&
            !stepsOfPeople.has(last) &&
            !silences.some(
              ({ from, to }) => from >= last.lastAt && to <= step.firstAt,
            )
          );
        }),
      ).toEqual([]);
    }
  });

  test("[control:b22-cut-task] in a very long task, the first Message stays alone, and nothing is said about the replies that nobody read", () => {
    const root = facts({ stage: "CI", ageMs: 40 * HOUR });
    const page = pageAgentReports(
      [classifyAgentReport(root, viewer)],
      query({}),
      viewer,
      [],
    );
    const historyOf = (isComplete: boolean) =>
      addReportHistories(
        page,
        [root],
        new Map([
          [
            root.root.messageId,
            { messages: [report(-2, "CI"), report(-1, "CI")], isComplete },
          ],
        ]),
      ).reports[0]?.history;
    expect(historyOf(false)?.steps.map(({ rounds }) => rounds)).toEqual([1, 2]);
    expect(historyOf(false)?.silences).toEqual([]);
    expect(historyOf(true)?.silences).toHaveLength(1);
  });

  test("[control:b22-old-answer] a named step keeps the last fixed stage, and a task that goes on after its end has started again", () => {
    const after = (latestStage: WorkflowStatusTag | null, ageMs = 0) => {
      const { stage, group } = classifyAgentReport(
        { ...facts({ stage: "STEP", ageMs }), latestStage },
        viewer,
      );
      return [stage, group];
    };
    expect(after("REVIEW")).toEqual(["REVIEW", "in_progress"]);
    expect(after("BLOCKED")).toEqual(["BLOCKED", "in_progress"]);
    expect(after(null)).toEqual(["START", "in_progress"]);
    for (const ended of ["MERGED", "RELEASED", "DONE"] as const)
      expect(after(ended)).toEqual(["START", "in_progress"]);
    expect(after("REVIEW", QUIET_AFTER_MS)).toEqual(["REVIEW", "quiet"]);
  });
});
