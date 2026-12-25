import { expect, test } from "bun:test";
import { COMMIT_OUTCOME_UNKNOWN } from "@nech/contracts";
import { describeWriteFailure } from "../src/rls";

const failure = (message: string, fields: object) =>
  Object.assign(new Error(message), fields);

test.each([
  ["PostgreSQL refuses the commit", { severity: "ERROR", code: "23505" }],
  ["PostgreSQL rolls back", { code: "TRANSACTION_ROLLED_BACK" }],
  ["no connection ever opened", { code: "ECONNREFUSED" }],
])("[control:write-failure-proof] nothing is saved when %s", (text, fields) => {
  expect(describeWriteFailure(failure(text, fields))).toBe(text);
  expect(
    describeWriteFailure(new Error(text, { cause: failure("inner", fields) })),
  ).toBe(text);
});

test.each([
  ["the socket closes", { code: "CONNECTION_CLOSED" }],
  ["the server stops", { severity: "FATAL", code: "57P01" }],
  ["a pooler sends its own error", { severity: "FATAL", code: "XX000" }],
  ["the driver gives an error that nobody knows", {}],
])(
  "[control:write-failure-unknown] the state is unknown when %s",
  (text, fields) => {
    expect(describeWriteFailure(failure(text, fields))).toBe(
      COMMIT_OUTCOME_UNKNOWN,
    );
  },
);
