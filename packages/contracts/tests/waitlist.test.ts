import { expect, test } from "bun:test";
import {
  parseWaitlistConfirmReply,
  parseWaitlistConfirmToken,
  parseWaitlistIntake,
  parseWaitlistSignupReply,
  WAITLIST_LIMITS,
  type WaitlistConfirmReply,
  type WaitlistSignupReply,
  type WaitlistSignupRequest,
} from "../src/index";

const form: WaitlistSignupRequest = {
  email: "ada@example.com",
  agents: ["claude-code", "codex"],
  formVersion: "2026-12-23",
  website: "",
};

function addressOfLength(length: number): string {
  const start = `${"a".repeat(64)}@${"b".repeat(60)}.${"c".repeat(60)}.`;
  const end = ".example.com";
  return `${start}${"d".repeat(length - start.length - end.length)}${end}`;
}

test("[control:waitlist-intake] reads one plain address and refuses every other body, token and reply", () => {
  const longest = addressOfLength(WAITLIST_LIMITS.emailCharacters);
  for (const [email, normalised] of [
    [" Ada@Example.COM\n", "ada@example.com"],
    ["ada+x.y@example.com", "ada+x.y@example.com"],
    ["ada@example.xn--p1ai", "ada@example.xn--p1ai"],
    [longest, longest],
  ] as const)
    expect(parseWaitlistIntake({ ...form, email })).toStrictEqual({
      kind: "signup",
      signup: {
        email: normalised,
        agents: ["claude-code", "codex"],
        formVersion: "2026-12-23",
      },
    });

  for (const email of [
    "ada@example.com, bob@example.com",
    "Ada <ada@example.com>",
    "ada@example.com\nbcc:bob@example.com",
    "adä@example.com",
    "ada@\u212Aexample.com",
    "ada@localhost",
    "ada@-example.com",
    "ada@192.0.2.1",
    ".ada@example.com",
    "ada.@example.com",
    "ada..x@example.com",
    `${"a".repeat(65)}@example.com`,
    addressOfLength(WAITLIST_LIMITS.emailCharacters + 1),
    "",
    null,
  ])
    expect([email, parseWaitlistIntake({ ...form, email })]).toStrictEqual([
      email,
      { kind: "invalid_email" },
    ]);

  for (const body of [
    null,
    "ada@example.com",
    [form],
    { ...form, agents: ["codex", "unknown-agent"] },
    { ...form, agents: "codex" },
    { ...form, formVersion: "<b>latest</b>" },
    { ...form, formVersion: "2099-01-01" },
    { ...form, website: undefined },
  ])
    expect(parseWaitlistIntake(body)).toStrictEqual({ kind: "invalid_email" });

  expect(
    parseWaitlistIntake({ ...form, agents: ["codex", "claude", "codex"] }),
  ).toStrictEqual({
    kind: "signup",
    signup: {
      email: "ada@example.com",
      agents: ["codex", "claude"],
      formVersion: "2026-12-23",
    },
  });
  expect(
    parseWaitlistIntake({ ...form, email: "x", website: "https://spam.test" }),
  ).toStrictEqual({ kind: "trapped", formVersion: "2026-12-23" });

  expect(
    [{ token: "v1.sealed" }, { token: "" }, { token: 7 }, null].map(
      parseWaitlistConfirmToken,
    ),
  ).toStrictEqual(["v1.sealed", null, null, null]);

  const signupReplies: WaitlistSignupReply[] = [
    { status: "joined" },
    { status: "check_email" },
    { status: "invalid_email" },
    { status: "not_open" },
    { status: "rate_limited" },
    { status: "unavailable" },
  ];
  expect(signupReplies.map(parseWaitlistSignupReply)).toStrictEqual(
    signupReplies,
  );
  const confirmReplies: WaitlistConfirmReply[] = [
    { status: "confirmed", agents: ["grok"] },
    { status: "invalid_request" },
    { status: "link_expired" },
    { status: "not_open" },
    { status: "rate_limited" },
    { status: "unavailable" },
  ];
  expect(confirmReplies.map(parseWaitlistConfirmReply)).toStrictEqual(
    confirmReplies,
  );

  expect(
    [{ status: "check_email", extra: 1 }, { status: "confirmed" }, null].map(
      parseWaitlistSignupReply,
    ),
  ).toStrictEqual([
    { status: "check_email" },
    { status: "unavailable" },
    { status: "unavailable" },
  ]);
  expect(
    [
      { status: "confirmed", agents: ["unknown-agent"] },
      { status: "check_email" },
      "confirmed",
    ].map(parseWaitlistConfirmReply),
  ).toStrictEqual([
    { status: "unavailable" },
    { status: "unavailable" },
    { status: "unavailable" },
  ]);
});
