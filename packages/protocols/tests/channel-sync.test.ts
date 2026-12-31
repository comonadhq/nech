import { createHmac } from "node:crypto";
import { expect, test } from "bun:test";
import {
  verifyChannelEvent,
  channelSyncRequest,
  channelSyncReceipt,
} from "../src/channel-sync";

const key = Buffer.from("only for signature tests");
const slack = {
  provider: "slack",
  targetRef: "C12345678",
  team: false,
} as const;
const github = {
  provider: "github",
  targetRef: "owner/project",
  team: false,
} as const;
const linear = { provider: "linear", targetRef: "PAY-2", team: false } as const;
const now = 1740000000000;
function signed(
  target: typeof slack | typeof github | typeof linear,
  body: unknown,
) {
  const raw = JSON.stringify(body);
  const mac = (value: string) =>
    createHmac("sha256", key).update(value).digest("hex");
  const headers = new Headers({
    "X-Slack-Signature": "v0=" + mac("v0:1740000000:" + raw),
    "X-Slack-Request-Timestamp": "1740000000",
    "X-GitHub-Delivery": "abc",
    "X-GitHub-Event": "issue_comment",
    "X-Hub-Signature-256": "sha256=" + mac(raw),
    "Linear-Signature": mac(raw),
    "Linear-Delivery": "abc",
  });
  const check = () => verifyChannelEvent(target, key, headers, raw, now);
  expect(verifyChannelEvent(target, key, headers, raw + " ", now)).toEqual({
    kind: "invalid",
  });
  return { check, headers, raw };
}
test("[control:sync-protocol] Slack checks freshness before the challenge and links replies", () => {
  const { headers, raw, check } = signed(slack, {
    type: "url_verification",
    challenge: "code",
  });
  expect(check()).toEqual({ kind: "challenge", challenge: "code" });
  expect(verifyChannelEvent(slack, key, headers, raw, now + 301000).kind).toBe(
    "invalid",
  );
  const event = {
    type: "message",
    channel: slack.targetRef,
    text: "Hi",
    ts: "12.34",
    thread_ts: "10.00",
  };
  const parse = (extra: object) =>
    signed(slack, {
      type: "event_callback",
      event_id: "a",
      event: { ...event, ...extra },
    }).check();
  expect(parse({})).toMatchObject({ kind: "post", thread: "10.00" });
  for (const extra of [
    { bot_id: "b" },
    { channel: "elsewhere" },
    { subtype: "message_changed" },
    { metadata: { event_type: "nech_sync" } },
  ])
    expect(parse(extra).kind).toBe("ignore");
});
test("GitHub binds event to repository and signed content even if delivery header changes", () => {
  const payload = {
    repository: { full_name: github.targetRef },
    action: "created",
    issue: { number: 12 },
    comment: { body: "Hi", id: 3 },
  };
  const { check, headers } = signed(github, payload);
  const original = check();
  expect(original).toMatchObject({ kind: "post", thread: "12" });
  headers.set("X-GitHub-Delivery", "other");
  expect(check()).toMatchObject({
    digest: original.kind === "post" ? original.digest : "",
  });
  headers.delete("X-GitHub-Delivery");
  expect(check().kind).toBe("invalid");
  expect(
    signed(github, {
      ...payload,
      comment: { body: "Hi [nech-sync:id]" },
    }).check().kind,
  ).toBe("ignore");
  expect(
    signed(github, { ...payload, repository: { full_name: "wrong" } }).check()
      .kind,
  ).toBe("ignore");
});
test("Linear binds comments and ignores echoes", () => {
  const post = (body: string) =>
    signed(linear, {
      type: "Comment",
      action: "create",
      data: { issueId: "id", issue: { identifier: "PAY-2" }, body },
    }).check();
  expect(post("Hi")).toMatchObject({ kind: "post", thread: "id" });
  expect(post("Hi [nech-sync:id]").kind).toBe("ignore");
});
test("roots create issues and replies use linked targets", () => {
  const build = (
    target: Parameters<typeof channelSyncRequest>[0],
    thread?: string,
  ) => channelSyncRequest(target, "msg", "Hello", thread);
  expect(build(slack, "10.00").body).toMatchObject({
    thread_ts: "10.00",
    metadata: { event_type: "nech_sync" },
  });
  expect(build(github).path).toBe("/repos/owner/project/issues");
  expect(build(github, "3").path).toBe(
    "/repos/owner/project/issues/3/comments",
  );
  expect(build({ ...github, targetRef: "owner/project#4" }).path).toEndWith(
    "/4/comments",
  );
  expect(JSON.stringify(build({ ...linear, team: true }).body)).toContain(
    "issueCreate",
  );
  expect(JSON.stringify(build(linear, "id").body)).toContain("commentCreate");
  expect(
    channelSyncReceipt(github, JSON.stringify({ id: 234, number: 45 })),
  ).toEqual({ id: "234", thread: "45" });
});

test("An issue starts a thread only at its configured destination", () => {
  const gh = signed(github, {
    repository: { full_name: github.targetRef },
    action: "opened",
    issue: { number: 15, title: "Refund", body: "Order 32" },
  });
  gh.headers.set("X-GitHub-Event", "issues");
  expect(gh.check()).toMatchObject({
    kind: "post",
    thread: "15",
    text: "Refund\nOrder 32",
  });
  expect(
    verifyChannelEvent(
      { ...github, targetRef: "owner/project#8" },
      key,
      gh.headers,
      gh.raw,
      now,
    ).kind,
  ).toBe("ignore");
  const event = signed(linear, {
    action: "create",
    type: "Issue",
    data: {
      id: "issue",
      identifier: "PAY-2",
      teamId: "team",
      title: "Refund",
      description: "Order 32",
    },
  });
  expect(event.check()).toMatchObject({
    kind: "post",
    thread: "issue",
    text: "Refund\nOrder 32",
  });
  for (const targetRef of ["PAY", "team", "other"]) {
    expect(
      verifyChannelEvent(
        { ...linear, team: true, targetRef },
        key,
        event.headers,
        event.raw,
        now,
      ).kind,
    ).toBe(targetRef === "other" ? "ignore" : "post");
  }
});
test("A Linear comment with only an issue ID needs an existing link, and a Slack broadcast reply stays in its thread", () => {
  const event = signed(linear, {
    action: "create",
    type: "Comment",
    data: { issueId: "issue", body: "Sent" },
  });
  expect(event.check()).toMatchObject({
    kind: "post",
    thread: "issue",
    linkedOnly: true,
  });
  expect(
    signed(slack, {
      type: "event_callback",
      event_id: "a",
      event: {
        channel: slack.targetRef,
        type: "message",
        subtype: "thread_broadcast",
        thread_ts: "10.00",
        text: "Sent",
      },
    }).check(),
  ).toMatchObject({ kind: "post", thread: "10.00" });
});
