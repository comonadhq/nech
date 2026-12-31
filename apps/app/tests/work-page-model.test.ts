import { describe, expect, test } from "bun:test";
import {
  buildWorkQuery,
  describeWorkFilters,
  goToWorkPlace,
  keepFiltersFor,
  NO_WORK_FILTERS,
  nameWorkPlace,
  readWorkAddress,
  writeWorkAddress,
  type WorkFilters,
} from "../src/lib/work-address";
import type { WorkDependencies } from "../src/lib/work-dependencies";
import { describeWorkRow, findWorkEnd } from "../src/lib/work-row";
import { KIND_WORDS, verbOf } from "../src/lib/waiting-item-view";
import {
  formatShortTime,
  WORK_KIND_WORDS,
  type WorkRowDto,
} from "../src/lib/work-words";

const id = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW_MS = Date.parse("2026-12-25T12:00:00.000Z");
const minutesFromNow = (minutes: number) =>
  new Date(NOW_MS + minutes * 60_000).toISOString();
const person = (n: number, displayName: string) => ({
  participantId: id(n),
  displayName,
  kind: "human" as const,
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
});
const alice = person(1, "Alice Morgan");
const maya = person(2, "Maya Ortiz");
const claude = {
  ...person(3, "Claude"),
  kind: "agent" as const,
  primaryProvider: "claude",
  ownerParticipantId: alice.participantId,
  ownerDisplayName: alice.displayName,
};
const copilot = {
  ...person(4, "Copilot"),
  kind: "agent" as const,
  ownerParticipantId: id(9),
  ownerDisplayName: "Priya Shah",
};
const row = (over: Partial<WorkRowDto> = {}): WorkRowDto => ({
  itemId: id(100),
  kind: "request",
  title: "Insurance for the workshop",
  status: "accepted",
  group: "in_progress",
  conversation: {
    conversationId: id(20),
    kind: "public_channel",
    channelSlug: "office",
    channelName: "office",
    archived: false,
  },
  starter: alice,
  holder: claude,
  waitsForParticipantId: null,
  goneSide: null,
  changedAt: minutesFromNow(-120),
  request: {
    awaiting: null,
    isClaimable: false,
    requiredCapabilities: [],
    expiresAt: minutesFromNow(3 * 24 * 60),
    leaseExpiresAt: null,
  },
  nextAction: null,
  line: null,
  ...over,
});
const requestFacts = (over: Partial<NonNullable<WorkRowDto["request"]>>) => ({
  request: {
    awaiting: null,
    isClaimable: false,
    requiredCapabilities: [],
    expiresAt: minutesFromNow(3 * 24 * 60),
    leaseExpiresAt: null,
    ...over,
  },
});
const read = (
  item: WorkRowDto,
  dependencies: WorkDependencies = {
    kind: "loaded",
    byRequestId: new Map([[item.itemId, null]]),
  },
) =>
  describeWorkRow(item, {
    dependencies,
    participantId: alice.participantId,
    capabilities: ["contracts"],
    nowMs: NOW_MS,
    formatChat: ({ channelSlug }) => `#${channelSlug}`,
  });

describe("a row of Work", () => {
  test("[control:b06-row-button] a button of a row says what opens, and never an action that a press does not do", () => {
    const button = (nextAction: WorkRowDto["nextAction"]) =>
      read(row({ nextAction })).button;
    expect(
      (
        [
          "accept",
          "provide_input",
          "provide_clarification",
          "respond",
          "return_result",
          "complete",
          "claim",
          null,
        ] as const
      ).map(button),
    ).toEqual([
      "Decide",
      "Answer",
      "Answer",
      "Write result",
      "Write result",
      "Check",
      null,
      null,
    ]);
  });

  test.each([
    ["request", "requested", "asked", "accept", null, false],
    ["request", "submitted", "asker", "complete", null, false],
    ["request", "needs_input", "asker", "provide_input", "requester", false],
    ["request", "needs_input", "asked", "respond", "assignee", false],
    ["request", "requested", "asked", "decline", null, true],
    ["request", "submitted", "asker", "complete", null, true],
    ["request", "needs_input", "asker", "cancel", "requester", true],
    ["request", "needs_input", "asked", "fail", "assignee", true],
    ["handoff", "open", "asked", "accept", null, false],
    [
      "handoff",
      "needs_clarification",
      "asker",
      "provide_clarification",
      null,
      false,
    ],
    ["handoff", "returned", "asker", "complete", null, true],
  ] as const)(
    "[control:b06-same-words] the button of a %s that is %s is the same on Home and on Work for the person %s",
    (kind, status, side, nextAction, awaiting, isPeerGone) => {
      const task = row({
        kind,
        status,
        nextAction,
        ...requestFacts({ awaiting }),
      });
      expect(read(task).button).toBe(
        verbOf({ kind, status, side, isPeerGone }),
      );
      expect(KIND_WORDS[kind]).toBe(WORK_KIND_WORDS[kind]);
    },
  );

  test("[control:b06-row-names] the own AI has one name, and the AI of a different person keeps the name of its person", () => {
    const own = read(row());
    expect([own.starter, own.holder]).toEqual([
      { name: "You", mustAct: false },
      { name: "Claude", mustAct: true },
    ]);
    expect(read(row({ starter: maya, holder: alice })).description).toBe(
      "Asked by Maya Ortiz. You have it. #office.",
    );
    expect(read(row({ holder: copilot })).holder.name).toBe(
      "Copilot, Priya Shah",
    );
  });

  test("[control:b06-row-turn] one name says who must act, and the state for a screen reader says it too", () => {
    const question = {
      status: "needs_input",
      starter: maya,
      waitsForParticipantId: maya.participantId,
      group: "waits_for_others",
    } as const;
    const waiting = read(row(question));
    expect([waiting.starter.mustAct, waiting.holder.mustAct]).toEqual([
      true,
      false,
    ]);
    expect(waiting.state).toBe("waits for Maya Ortiz");
    const mine = read(
      row({
        ...question,
        starter: alice,
        waitsForParticipantId: alice.participantId,
        group: "needs_you",
        nextAction: "provide_input",
        line: { kind: "question", text: "Which offer do you want?" },
      }),
    );
    expect(mine).toMatchObject({
      isForViewer: true,
      state: "needs you",
      button: "Answer",
      quietText: "Which offer do you want?",
    });
  });

  test("an item that waits for nobody has no name that must act", () => {
    const gone = read(
      row({
        status: "submitted",
        group: "waits_for_others",
        goneSide: "asker",
      }),
    );
    expect([gone.starter.mustAct, gone.holder.mustAct]).toEqual([false, false]);
    expect(gone.state).toBe("waits for other people");
  });

  test.each<[string, Partial<WorkRowDto>, string | null, boolean]>([
    ["3 days before the end", {}, null, false],
    [
      "20 hours before the end",
      requestFacts({ expiresAt: minutesFromNow(20 * 60) }),
      "ends in 20 h",
      false,
    ],
    [
      "40 minutes before the end",
      requestFacts({ expiresAt: minutesFromNow(40) }),
      "ends in 40 min",
      true,
    ],
    [
      "after the end",
      requestFacts({ expiresAt: minutesFromNow(0) }),
      "time is over",
      true,
    ],
    [
      "a task in an archived chat",
      {
        group: "waits_for_others",
        conversation: { ...row().conversation, archived: true },
        ...requestFacts({ expiresAt: minutesFromNow(40) }),
      },
      "archived chat",
      false,
    ],
    [
      "a task whose other side left the chat",
      { group: "waits_for_others", goneSide: "asker" },
      "somebody left",
      false,
    ],
    [
      "a finished task in an archived chat",
      {
        status: "completed",
        group: "finished",
        conversation: { ...row().conversation, archived: true },
      },
      null,
      false,
    ],
    [
      "a result, which has no end",
      {
        status: "submitted",
        ...requestFacts({ expiresAt: minutesFromNow(5) }),
      },
      null,
      false,
    ],
    [
      "work that somebody passed on",
      { kind: "handoff", request: null },
      "passed on",
      false,
    ],
    [
      "a free request that fits",
      {
        status: "requested",
        group: "not_started",
        holder: null,
        nextAction: "claim",
        ...requestFacts({
          isClaimable: true,
          requiredCapabilities: ["contracts"],
        }),
      },
      "fits you",
      false,
    ],
    [
      "a free request with no need",
      {
        status: "requested",
        group: "not_started",
        holder: null,
        nextAction: "claim",
        ...requestFacts({ isClaimable: true }),
      },
      null,
      false,
    ],
    [
      "a declined request",
      { status: "declined", group: "closed" },
      "declined",
      false,
    ],
  ])("[control:b06-row-hint] %s", (_name, over, text, isUrgent) => {
    const { hint } = read(row(over));
    expect(hint === null ? null : hint.text).toBe(text);
    expect(hint?.isUrgent ?? false).toBe(isUrgent);
  });

  test("[control:b06-end] the open task says its end also when the row does not show it", () => {
    const find = (over: Partial<WorkRowDto>) =>
      findWorkEnd(row(over), NOW_MS)?.text ?? null;
    const inDays = (days: number) =>
      requestFacts({ expiresAt: minutesFromNow(days * 24 * 60) });
    expect([
      find(inDays(7)),
      find({ ...inDays(7), status: "submitted" }),
      find({ ...inDays(7), group: "finished" }),
      find({ ...inDays(7), status: "cancelled", group: "closed" }),
      find({ kind: "handoff", request: null }),
    ]).toEqual(["ends in 7 d", null, null, null, null]);
  });

  test.each([
    [{ kind: "loading" }, "Checking earlier tasks"],
    [
      { kind: "error", message: "Nech could not check the earlier tasks." },
      "State not known",
    ],
    [{ kind: "loaded", byRequestId: new Map() }, "State not known"],
  ] as const)(
    "a pool task without a verified state says %s",
    (dependencies, hint) => {
      const task = row({
        status: "requested",
        group: "not_started",
        holder: null,
        nextAction: "claim",
        ...requestFacts({
          isClaimable: true,
          requiredCapabilities: ["contracts"],
        }),
      });
      const view = read(task, dependencies);
      expect(view.holder.name).toBe("nobody");
      expect(view.hint?.text).toBe(hint);
      expect(view.description).not.toMatch(/ready|free to take/i);
    },
  );

  test("a free request says so, and a request that ended with nobody says that", () => {
    const free = {
      status: "requested",
      group: "not_started",
      holder: null,
      ...requestFacts({ isClaimable: true }),
    } as const;
    expect(read(row(free)).holder.name).toBe("free to take");
    const waiting = row(free);
    expect(
      describeWorkRow(waiting, {
        participantId: alice.participantId,
        capabilities: [],
        nowMs: NOW_MS,
        formatChat: () => "#office",
        dependencies: {
          kind: "loaded",
          byRequestId: new Map([
            [
              waiting.itemId,
              {
                label: "Waiting on 1 task",
                wait: "Wait for the earlier task to finish first.",
              },
            ],
          ]),
        },
      }).holder.name,
    ).toBe("nobody");
    expect(read(row({ ...free, goneSide: "asker" })).holder.name).toBe(
      "nobody",
    );
    expect(
      read(row({ ...free, status: "expired", group: "closed" })).description,
    ).toBe("Asked by You. Nobody has it. #office. Nobody finished it.");
  });

  test("a hidden character of an AI shows its number", () => {
    const { quietText } = read(
      row({ line: { kind: "question", text: "pay\u202Eyap" } }),
    );
    expect(quietText).toBe("pay[U+202E]yap");
  });

  test.each([
    [0, "1 min"],
    [59, "59 min"],
    [60, "1 h"],
    [47 * 60 + 59, "47 h"],
    [48 * 60, "2 d"],
  ])("%p minutes read as %p", (minutes, text) => {
    expect(formatShortTime(minutes * 60_000)).toBe(text);
  });
});

describe("the address of Work", () => {
  const everyFilter = {
    in: id(20),
    holder: id(3),
    from: id(1),
    state: "silent",
    kind: "handoff",
    show: "waiting",
    who: id(2),
    view: "board",
    requestId: id(100),
    new: "handoff",
  };

  test("[control:b06-address] what a person selects comes back from the address", () => {
    const written = writeWorkAddress(readWorkAddress(everyFilter));
    expect(written).toEqual({
      ...everyFilter,
      handoffId: null,
      approvalId: null,
      answer: null,
    });
    expect(
      Object.values(writeWorkAddress(readWorkAddress({}))).every(
        (value) => value === null,
      ),
    ).toBe(true);
  });

  test("[control:b06-approval-address] an approval has its own part of Work, and no filter of the tasks", () => {
    const approval = { approvalId: id(8), answer: "declined", from: id(1) };
    const address = readWorkAddress({
      ...approval,
      state: "silent",
      kind: "handoff",
      new: "request",
      requestId: id(100),
      show: "open",
    });
    expect(address).toEqual({
      ...NO_WORK_FILTERS,
      view: "approvals",
      open: { kind: "approval", itemId: id(8) },
      form: null,
      starter: id(1),
      answer: "declined",
    });
    expect(readWorkAddress(writeWorkAddress(address))).toEqual(address);
    expect(readWorkAddress({ answer: "declined" }).answer).toBeNull();
  });

  test("[control:b06-place-view] an item opens in its own part of Work, and the filters stay when the part stays", () => {
    const board = readWorkAddress({
      view: "board",
      in: id(20),
      holder: id(3),
      state: "silent",
    });
    const approvals = readWorkAddress({
      view: "approvals",
      in: id(20),
      answer: "declined",
    });
    const task = { kind: "request", itemId: id(100) } as const;
    const approval = { kind: "approval", itemId: id(8) } as const;
    const form = { open: null, form: "request" } as const;
    expect(goToWorkPlace(board, { open: task, form: null })).toEqual({
      ...board,
      open: task,
    });
    expect(goToWorkPlace(approvals, { open: null, form: null })).toEqual(
      approvals,
    );
    expect(goToWorkPlace(approvals, { open: task, form: null })).toEqual({
      ...NO_WORK_FILTERS,
      view: "list",
      chat: id(20),
      open: task,
      form: null,
    });
    expect(goToWorkPlace(approvals, form)).toMatchObject({
      view: "list",
      ...form,
    });
    expect(goToWorkPlace(board, { open: approval, form: null })).toEqual({
      ...NO_WORK_FILTERS,
      view: "approvals",
      chat: id(20),
      open: approval,
      form: null,
    });
  });

  test("[control:b06-view-filters] the list and the board share each filter, and only the way to the approvals and back clears the ones with a different meaning", () => {
    const list = readWorkAddress({
      in: id(20),
      holder: id(3),
      state: "silent",
      show: "waiting",
      who: id(2),
    });
    const goTo = (address: typeof list, view: (typeof list)["view"]) => ({
      ...address,
      ...keepFiltersFor(view, address),
      view,
    });
    const board = goTo(list, "board");
    expect(board).toEqual({ ...list, view: "board" });
    expect(goTo(board, "list")).toEqual(list);
    const approvals = goTo({ ...board, holder: id(3) }, "approvals");
    expect(approvals).toEqual({
      ...NO_WORK_FILTERS,
      view: "approvals",
      open: null,
      form: null,
      chat: id(20),
      show: "waiting",
      who: id(2),
    });
    expect(goTo({ ...approvals, holder: id(4) }, "list").holder).toBeNull();
  });

  test("[control:b06-form-address] a form has its own place, also with the task that it passes on", () => {
    const search = { requestId: id(9), new: "handoff" };
    const address = readWorkAddress(search);
    expect(address.form).toBe("handoff");
    expect(address.open).toEqual({ kind: "request", itemId: id(9) });
    expect(writeWorkAddress(address)).toMatchObject(search);
    expect(nameWorkPlace(address)).toBe(`new-handoff ${id(9)}`);
    expect(nameWorkPlace({ ...address, form: null })).toBe(id(9));
    expect(nameWorkPlace({ open: null, form: "request" })).toBe("new-request ");
    expect(nameWorkPlace({ open: null, form: null })).toBeNull();
    expect(readWorkAddress({ new: "task" }).form).toBeNull();
  });

  test("a wrong value is no filter, and an ID with capital letters works", () => {
    expect(
      readWorkAddress({
        in: "office",
        state: "done",
        kind: "task",
        view: "table",
        show: "waiting",
        handoffId: "30000000-0000-4000-8000-0000000000AB",
      }),
    ).toEqual({
      ...NO_WORK_FILTERS,
      view: "list",
      open: {
        kind: "handoff",
        itemId: "30000000-0000-4000-8000-0000000000ab",
      },
      form: null,
    });
  });

  test("the read has each filter and the rows of each group", () => {
    const query = new URLSearchParams(
      buildWorkQuery(readWorkAddress(everyFilter), {
        silent: 100,
        finished: 50,
      }),
    );
    expect(Object.fromEntries(query)).toEqual({
      conversationId: id(20),
      holderParticipantId: id(3),
      starterParticipantId: id(1),
      state: "silent",
      kind: "handoff",
      show: "waiting",
      who: id(2),
      silentRows: "100",
      finishedRows: "50",
    });
  });

  test("[control:b06-chips] each filter has words, also a person or a chat that the viewer cannot see", () => {
    const names = {
      viewerId: id(1),
      person: (participantId: string) =>
        participantId === id(3) ? "Claude" : null,
      chat: () => null,
    };
    const chipsOf = (filters: Partial<WorkFilters>) =>
      describeWorkFilters({ ...NO_WORK_FILTERS, ...filters }, names, "free");
    expect(
      describeWorkFilters(readWorkAddress(everyFilter), names, "free").map(
        ({ label }) => label,
      ),
    ).toEqual([
      "Silent",
      "A chat you cannot see",
      "Asked by you",
      "Claude has it",
      "Passed on",
      "Waits for someone you cannot see",
    ]);
    expect(
      describeWorkFilters(
        { ...NO_WORK_FILTERS, show: "open" },
        names,
        "unknown",
      )[0]?.label,
    ).toBe("Unassigned");
    expect(chipsOf({ show: "hands", who: id(1) })).toEqual([
      { label: "In your hands", removed: { show: null, who: null } },
    ]);
    expect(chipsOf({ holder: id(1) })[0]?.label).toBe("You have it");
    expect(chipsOf({ holder: id(2) })[0]?.label).toBe(
      "Someone you cannot see has it",
    );
  });
});
