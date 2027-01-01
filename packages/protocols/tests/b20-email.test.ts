import { test, expect } from "bun:test";
import {
  verifyResendWebhook,
  signStandardWebhook,
  parseReceivedEmail,
  stripQuotedReply,
  parseEmailCommand,
  NECH_REPLY_MARKER,
  buildResendEmailBody,
} from "../src";
test("[control:b20-protocol-email] verifies raw Svix bytes, sender proof and unquoted decisions", () => {
  const secret = "whsec_" + Buffer.alloc(32, 3).toString("base64");
  const headers = new Headers({
    "svix-id": "evt",
    "svix-timestamp": "1000",
    "svix-signature": signStandardWebhook(secret, "evt", 1000, "{}"),
  });
  expect(verifyResendWebhook(headers, "{}", secret, 1000000)).toEqual({
    ok: true,
    value: { webhookId: "evt", timestampSec: 1000 },
  });
  expect(verifyResendWebhook(headers, "{ }", secret, 1000000).ok).toBe(false);
  expect(verifyResendWebhook(headers, "{}", secret, 1301000).ok).toBe(false);
  const mail = {
    from: "Ada <ADA@example.org>",
    to: ["reply@example.org"],
    text: "Hi",
    id: "4ef9a417",
  };
  for (const bad of ["\0", "\ud800"]) {
    for (const fields of [
      { text: "Hi" + bad },
      { from: bad + mail.from },
      { to: [bad + " <reply@example.org>"] },
      { id: mail.id + bad },
    ])
      expect(
        parseReceivedEmail({
          ...mail,
          ...fields,
          authentication: { dmarc: "pass" },
        }).ok,
      ).toBe(false);
  }
  expect(
    parseReceivedEmail({
      ...mail,
      to: ["Nech <reply@example.org>"],
      authentication: { spf: "pass", dkim: "pass", dmarc: "pass" },
    }),
  ).toEqual({
    ok: true,
    value: {
      from: "ada@example.org",
      to: mail.to,
      text: mail.text,
      mailId: mail.id,
      dmarc: "pass",
    },
  });
  for (const [ids, expected] of [
    [{ message_id: " <one@example.org> " }, "<one@example.org>"],
    [{ message_id: null }, mail.id],
    [{ message_id: " " }, mail.id],
    [{ message_id: "<one@example.org>\0" }, mail.id],
    [{ id: null, message_id: "<one@example.org>" }, null],
    [{ id: "" }, null],
  ] as const) {
    const parsed = parseReceivedEmail({
      ...mail,
      ...ids,
      authentication: { dmarc: "pass" },
    });
    expect(parsed.ok ? parsed.value.mailId : null).toBe(expected);
  }
  expect(
    parseReceivedEmail({
      ...mail,
      authentication: { dmarc: "fail" },
    }).ok,
  ).toBe(false);
  expect(
    parseReceivedEmail({
      ...mail,
      authentication: { dmarc: null },
      headers: {
        "Authentication-Results": "mx; dmarc=pass header.from=example.org",
      },
    }).ok,
  ).toBe(false);
  for (const line of [NECH_REPLY_MARKER, "On Friday Ada wrote:", "> prior"]) {
    const text = stripQuotedReply("APPROVE\r\nOK\n" + line + "\nDECLINE");
    expect(parseEmailCommand(text, "approval")).toEqual({
      kind: "decide",
      decision: "approve",
      note: "OK",
    });
    expect(parseEmailCommand(text, "thread")).toEqual({
      kind: "reply",
      text: "APPROVE\nOK",
    });
  }
  expect(
    JSON.parse(
      buildResendEmailBody({
        from: "a",
        to: "b",
        replyTo: "c",
        subject: "s",
        text: "body",
      }),
    ),
  ).toEqual({
    from: "a",
    to: ["b"],
    reply_to: "c",
    subject: "s",
    text: NECH_REPLY_MARKER + "\nbody",
  });
});

test("buildResendEmailBody bounds oversized ASCII, emoji and escaped payloads within 524288 UTF-8 bytes", () => {
  for (const text of [
    "a".repeat(34 * 16000),
    "😀".repeat(200000),
    '\n"'.repeat(300000),
  ]) {
    const body = buildResendEmailBody({
      from: "noreply@example.org",
      to: "ada@example.org",
      replyTo: "reply+token@example.org",
      subject: "New message",
      text,
    });
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(524288);
    const parsed = JSON.parse(body);
    expect(typeof parsed.text).toBe("string");
    expect(parsed.text.isWellFormed()).toBe(true);
    expect(parsed.text.startsWith(NECH_REPLY_MARKER + "\n")).toBe(true);
    expect(parsed.text.endsWith("...")).toBe(true);
  }
});
