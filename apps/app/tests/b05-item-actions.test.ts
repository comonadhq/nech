import { describe, expect, test } from "bun:test";
import { WAITING_SIDE_BY_STATUS, type WaitingItemDto } from "@nech/contracts";
import {
  HANDOFF_PARTICIPANT_ACTION_VALUES,
  nextHandoffState,
  nextRequestState,
  REQUEST_PARTICIPANT_TRANSITION_ACTION_VALUES,
} from "@nech/domain";
import { buildItemActionBody, listItemActions } from "../src/lib/item-actions";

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

describe("the actions of a waiting item", () => {
  test("[control:b05-actions-allowed] each person who must act has an action, and the server accepts each one", () => {
    for (const { kind, status, side } of STATES) {
      const actions = listItemActions({ kind, status, side });
      expect(actions.length).toBeGreaterThan(0);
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
      listItemActions({ kind: "request", status: "requested", side: "asker" }),
    ).toEqual([]);
    expect(
      listItemActions({ kind: "handoff", status: "returned", side: "asked" }),
    ).toEqual([]);
  });

  test("the text goes into the field of the action, and an empty text goes nowhere", () => {
    const [accept, decline] = listItemActions({
      kind: "request",
      status: "requested",
      side: "asked",
    });
    if (accept === undefined || decline === undefined) throw new Error("none");
    expect(buildItemActionBody(decline, " Too late ")).toEqual({
      reason: "Too late",
    });
    expect(buildItemActionBody(decline, "  ")).toEqual({});
    expect(buildItemActionBody(accept, "text")).toEqual({});
  });
});
