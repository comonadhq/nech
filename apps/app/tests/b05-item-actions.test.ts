import { describe, expect, test } from "bun:test";
import { WAITING_SIDE_BY_STATUS, type WaitingItemDto } from "@nech/contracts";
import {
  HANDOFF_PARTICIPANT_ACTION_VALUES,
  nextHandoffState,
  nextRequestState,
  REQUEST_PARTICIPANT_TRANSITION_ACTION_VALUES,
} from "@nech/domain";
import {
  buildItemActionBody,
  describeRefusal,
  findTextProblem,
  listItemActions,
  nameTextField,
  type ItemAction,
} from "../src/lib/item-actions";

const SIDES = ["asker", "asked"] as const;
const STATES: readonly Pick<WaitingItemDto, "kind" | "status" | "side">[] = [
  { kind: "request", status: "requested", side: "asked" },
  { kind: "request", status: "submitted", side: "asker" },
  { kind: "request", status: "needs_input", side: "asker" },
  { kind: "request", status: "needs_input", side: "asked" },
  { kind: "handoff", status: "open", side: "asked" },
  { kind: "handoff", status: "needs_clarification", side: "asker" },
  { kind: "handoff", status: "returned", side: "asker" },
];
const AFTER_THE_OTHER_LEFT: typeof STATES = [
  { kind: "handoff", status: "needs_clarification", side: "asked" },
];

const PEER_NEEDED: Readonly<Record<string, readonly string[]>> = {
  request: ["accept", "ask_input", "provide_input", "return", "respond"],
  handoff: ["ask_clarification", "provide_clarification"],
};
const NO_FACTS = { leaseToken: null, isDeadlineOver: false };

function findAction(
  state: Pick<WaitingItemDto, "kind" | "status" | "side">,
  name: string,
): ItemAction {
  const found = listItemActions({ ...state, isPeerGone: false }).find(
    ({ action }) => action === name,
  );
  if (found === undefined) throw new Error(name);
  return found;
}

describe("the actions of a waiting item", () => {
  test("[control:b05-actions-allowed] each person who must act has an action, and the server accepts each one", () => {
    const whole = STATES.flatMap((state) =>
      [false, true].map((isPeerGone) => ({ ...state, isPeerGone })),
    );
    whole.push(
      ...AFTER_THE_OTHER_LEFT.map((state) => ({ ...state, isPeerGone: true })),
    );
    for (const state of whole) {
      const { kind, status, side, isPeerGone } = state;
      const actions = listItemActions(state);
      expect(actions.length).toBeGreaterThan(0);
      if (isPeerGone)
        expect(
          actions
            .filter(({ action }) => PEER_NEEDED[kind]?.includes(action))
            .map(({ action }) => action),
        ).toEqual([]);
      for (const { action } of actions) {
        if (kind === "request") {
          const known = REQUEST_PARTICIPANT_TRANSITION_ACTION_VALUES.find(
            (value) => value === action,
          );
          if (known === undefined) throw new Error(action);
          if (
            status !== "requested" &&
            status !== "submitted" &&
            status !== "needs_input"
          )
            throw new Error(status);
          expect(
            nextRequestState({
              fromStatus: status,
              action: known,
              actorRole: side === "asker" ? "requester" : "assignee",
              requiresReview: true,
              awaiting:
                status === "needs_input"
                  ? side === "asker"
                    ? "requester"
                    : "assignee"
                  : null,
              claimable: false,
            }).allowed,
          ).toBe(true);
        } else {
          const known = HANDOFF_PARTICIPANT_ACTION_VALUES.find(
            (value) => value === action,
          );
          if (known === undefined) throw new Error(action);
          if (
            status !== "open" &&
            status !== "needs_clarification" &&
            status !== "returned"
          )
            throw new Error(status);
          expect(
            nextHandoffState({
              fromStatus: status,
              action: known,
              actorRole: side === "asker" ? "sender" : "recipient",
            }).ok,
          ).toBe(true);
        }
      }
    }
  });

  test("a person on the other side has no action, and the table has no other state", () => {
    const states: string[] = [];
    for (const kind of ["request", "handoff"] as const)
      for (const status of Object.keys(WAITING_SIDE_BY_STATUS[kind]))
        for (const side of SIDES) {
          const known = STATES.find(
            (state) =>
              state.kind === kind &&
              state.status === status &&
              state.side === side,
          );
          if (known !== undefined) states.push(`${kind}.${status}.${side}`);
        }
    expect(states).toHaveLength(STATES.length);
    expect(
      listItemActions({
        kind: "request",
        status: "requested",
        side: "asker",
        isPeerGone: false,
      }),
    ).toEqual([]);
    expect(
      listItemActions({
        kind: "handoff",
        status: "returned",
        side: "asked",
        isPeerGone: false,
      }),
    ).toEqual([]);
  });

  const newRequest = {
    kind: "request",
    status: "requested",
    side: "asked",
  } as const;
  const newResult = {
    kind: "request",
    status: "needs_input",
    side: "asked",
  } as const;
  const review = {
    kind: "request",
    status: "submitted",
    side: "asker",
  } as const;

  test("the text goes into the field of the action, and an empty text goes nowhere", () => {
    const decline = findAction(newRequest, "decline");
    expect(buildItemActionBody(decline, " Too late ", NO_FACTS)).toEqual({
      reason: "Too late",
    });
    expect(buildItemActionBody(decline, "  ", NO_FACTS)).toEqual({});
  });

  test("[control:b05-no-lost-text] an action that sends no text stops when the person wrote one, and an action that needs text stops without it", () => {
    const accept = findAction(newRequest, "accept");
    expect(findTextProblem(accept, "text")).toBe(
      '"Accept the Request" sends no text. Remove your text here, or write it in the chat.',
    );
    expect(findTextProblem(accept, " ")).toBeNull();
    const sendBack = findAction(review, "return");
    expect(findTextProblem(sendBack, " ")).toBe(
      'Write your text first, then select "Send back".',
    );
    expect(findTextProblem(sendBack, "Add a test")).toBeNull();
    expect(
      STATES.map((state) =>
        nameTextField(listItemActions({ ...state, isPeerGone: false })),
      ),
    ).toEqual([
      "Reason, if you decline",
      "Note, or what must change",
      "Your answer",
      "Your answer",
      "Note or question",
      "Your answer",
      "Note",
    ]);
  });

  test("[control:b05-text-limit] a text that the server would refuse stops before the send, and the person sees the limit", () => {
    const sendBack = findAction(review, "return");
    expect(findTextProblem(sendBack, "x".repeat(2_000))).toBeNull();
    expect(findTextProblem(sendBack, "x".repeat(2_001))).toBe(
      "Your text has 2,001 characters. The limit is 2,000.",
    );
    expect(findTextProblem(sendBack, `${"👩".repeat(2_000)} `)).toBeNull();
    const limits = STATES.flatMap((state) =>
      listItemActions({ ...state, isPeerGone: false }).map(
        ({ action, maxText }) => `${state.kind}.${action} ${maxText}`,
      ),
    );
    expect(new Set(limits)).toEqual(
      new Set([
        "request.accept 2000",
        "request.decline 2000",
        "request.complete 2000",
        "request.return 2000",
        "request.provide_input 2000",
        "request.respond 12000",
        "request.fail 2000",
        "handoff.accept 4000",
        "handoff.ask_clarification 4000",
        "handoff.decline 4000",
        "handoff.provide_clarification 4000",
        "handoff.complete 4000",
      ]),
    );
  });

  test("[control:b05-read-only-actions] in a read-only Workspace only the actions that end an item stay", () => {
    const stays = [false, true].flatMap((isPeerGone) =>
      [...STATES, ...AFTER_THE_OTHER_LEFT].flatMap((state) =>
        listItemActions({ ...state, isPeerGone })
          .filter(({ worksReadOnly }) => worksReadOnly)
          .map(({ action }) => action),
      ),
    );
    expect([...new Set(stays)].toSorted()).toEqual([
      "cancel",
      "decline",
      "fail",
    ]);
  });

  test("[control:b05-lease-only-where-accepted] the lease goes only with an action that the server reads it from", () => {
    const facts = { leaseToken: 7, isDeadlineOver: false };
    expect(
      buildItemActionBody(findAction(newResult, "respond"), "Done", facts),
    ).toEqual({
      text: "Done",
      leaseToken: 7,
    });
    expect(
      buildItemActionBody(findAction(review, "complete"), "", facts),
    ).toEqual({});
    expect(
      buildItemActionBody(findAction(review, "return"), "Again", facts),
    ).toEqual({
      feedback: "Again",
    });
  });

  test("a result that goes back after its deadline gets three more days", () => {
    const late = { leaseToken: null, isDeadlineOver: true };
    expect(
      buildItemActionBody(findAction(review, "return"), "Again", late),
    ).toEqual({
      feedback: "Again",
      expiresInSeconds: 259_200,
    });
    expect(
      buildItemActionBody(findAction(review, "complete"), "", late),
    ).toEqual({});
  });

  test("a refusal says what happened in plain words", () => {
    expect([402, 403, 404, 409, 400].map(describeRefusal)).toEqual([
      "The Workspace is read-only now, or its plan has reached a limit.",
      "You cannot act on this now.",
      "You cannot act on this now.",
      "The server refused this, because the item changed or somebody left. You see its newest state.",
      "The server refused this action.",
    ]);
  });
});
