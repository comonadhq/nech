import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface ChannelTarget {
  readonly provider: "slack" | "github" | "linear";
  readonly targetRef: string;
  readonly team: boolean;
}
type ChannelEvent =
  | { kind: "invalid" | "ignore" }
  | { kind: "challenge"; challenge: string }
  | {
      kind: "post";
      linkedOnly?: boolean;
      eventId: string;
      digest: string;
      thread: string;
      text: string;
    };

function object(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input))
    : {};
}
function parse(raw: string) {
  try {
    return object(JSON.parse(raw));
  } catch {
    return {};
  }
}
function string(value: unknown) {
  return typeof value === "string" ? value : "";
}
function identifier(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? String(value)
    : string(value);
}
function authentic(secret: Buffer, signature: string, body: string) {
  return (
    /^[0-9a-f]{64}$/i.test(signature) &&
    timingSafeEqual(
      createHmac("sha256", secret).update(body).digest(),
      Buffer.from(signature, "hex"),
    )
  );
}

export function verifyChannelEvent(
  target: ChannelTarget,
  secret: Buffer,
  headers: Headers,
  raw: string,
  now: number,
): ChannelEvent {
  const invalid = { kind: "invalid" } as const;
  const ignore = { kind: "ignore" } as const;
  const post = (
    eventId: string,
    thread: string,
    text: string,
    linkedOnly = false,
  ): ChannelEvent => {
    if (
      !eventId ||
      eventId.length > 256 ||
      !thread ||
      thread.length > 128 ||
      !text.trim() ||
      text.includes("[nech-sync:") ||
      text.includes("\0") ||
      Array.from(text).length > 16000
    )
      return ignore;
    return {
      kind: "post",
      ...(linkedOnly ? { linkedOnly } : {}),
      eventId,
      thread,
      text,
      digest: createHash("sha256").update(raw).digest("hex"),
    };
  };
  const ref = target.targetRef;
  switch (target.provider) {
    case "slack": {
      const ts = headers.get("x-slack-request-timestamp") ?? "";
      const signature = headers.get("x-slack-signature") ?? "";
      if (
        !/^\d{10}$/.test(ts) ||
        Math.abs(now - Number(ts) * 1000) > 300000 ||
        !signature.startsWith("v0=") ||
        !authentic(secret, signature.slice(3), "v0:" + ts + ":" + raw)
      )
        return invalid;
      const payload = parse(raw);
      if (
        payload.type === "url_verification" &&
        typeof payload.challenge === "string"
      )
        return { kind: "challenge", challenge: payload.challenge };
      const e = object(payload.event);
      if (
        payload.type !== "event_callback" ||
        e.type !== "message" ||
        e.channel !== ref ||
        e.bot_id ||
        (e.subtype &&
          !(e.subtype === "thread_broadcast" && string(e.thread_ts))) ||
        object(e.metadata).event_type === "nech_sync"
      )
        return ignore;
      return post(
        string(payload.event_id),
        string(e.thread_ts ?? e.ts),
        string(e.text),
      );
    }
    case "github": {
      const id = headers.get("x-github-delivery");
      const signature = headers.get("x-hub-signature-256") ?? "";
      if (
        !id ||
        !signature.startsWith("sha256=") ||
        !authentic(secret, signature.slice(7), raw)
      )
        return invalid;
      const payload = parse(raw);
      const [repo, number] = ref.split("#");
      const issue = object(payload.issue);
      const thread = identifier(issue.number);
      if (
        !/^[1-9]\d{0,9}$/.test(thread) ||
        string(object(payload.repository).full_name).toLowerCase() !==
          repo?.toLowerCase() ||
        (number && thread !== number)
      )
        return ignore;
      const type = headers.get("x-github-event");
      if (type === "issues" && payload.action === "opened")
        return post(
          id,
          thread,
          [string(issue.title), string(issue.body)].join("\n").trim(),
        );
      if (type === "issue_comment" && payload.action === "created")
        return post(id, thread, string(object(payload.comment).body));
      return ignore;
    }
    case "linear": {
      if (!authentic(secret, headers.get("linear-signature") ?? "", raw))
        return invalid;
      const payload = parse(raw);
      if (
        payload.action !== "create" ||
        !["Issue", "Comment"].includes(string(payload.type))
      )
        return ignore;
      const data = object(payload.data);
      const comment = payload.type === "Comment";
      const issue = comment ? object(data.issue) : data;
      const thread = string(comment ? data.issueId : issue.id);
      const team = object(issue.team);
      const key = string(issue.identifier);
      const matches = target.team
        ? team.id === ref ||
          team.key === ref ||
          issue.teamId === ref ||
          data.teamId === ref ||
          (key.includes("-") && key.slice(0, key.lastIndexOf("-")) === ref)
        : ref === thread || ref === key;
      if (
        !matches &&
        (!comment || key || team.id || team.key || issue.teamId || data.teamId)
      )
        return ignore;
      const eventId =
        headers.get("linear-delivery") ||
        string(data.id) ||
        string(payload.webhookId);
      return post(
        eventId,
        thread,
        comment
          ? string(data.body)
          : [string(data.title), string(data.description)].join("\n").trim(),
        !matches,
      );
    }
  }
}

export function channelSyncRequest(
  target: ChannelTarget,
  deliveryId: string,
  text: string,
  thread?: string,
) {
  const body = text + "\n\n[nech-sync:" + deliveryId + "]";
  const title = Array.from(text.split("\n")[0] || "Nech")
    .slice(0, 120)
    .join("");
  switch (target.provider) {
    case "slack":
      return {
        origin: "https://slack.com",
        path: "/api/chat.postMessage",
        body: {
          channel: target.targetRef,
          text,
          thread_ts: thread,
          metadata: {
            event_type: "nech_sync",
            event_payload: { delivery_id: deliveryId },
          },
        },
      } as const;
    case "github": {
      const [repo, n] = target.targetRef.split("#");
      const number = n ?? thread;
      return {
        origin: "https://api.github.com",
        path:
          "/repos/" +
          repo +
          "/issues" +
          (number ? "/" + number + "/comments" : ""),
        body: number ? { body } : { title, body },
      } as const;
    }
    case "linear": {
      const create = target.team && !thread;
      return {
        origin: "https://api.linear.app",
        path: "/graphql",
        body: create
          ? {
              query:
                "mutation Create($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id } } }",
              variables: {
                input: { title, description: body, teamId: target.targetRef },
              },
            }
          : {
              query:
                "mutation Reply($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id issue { id } } } }",
              variables: {
                input: { body, issueId: thread ?? target.targetRef },
              },
            },
      } as const;
    }
  }
}
export function channelSyncReceipt(target: ChannelTarget, raw: string) {
  const payload = parse(raw);
  switch (target.provider) {
    case "slack":
      return payload.ok === true && string(payload.ts)
        ? { id: string(payload.ts), thread: string(payload.ts) }
        : null;
    case "github":
      return identifier(payload.id)
        ? {
            id: identifier(payload.id),
            thread:
              identifier(payload.number) || target.targetRef.split("#")[1],
          }
        : null;
    case "linear": {
      const data = object(payload.data);
      const result = object(data.commentCreate ?? data.issueCreate);
      const comment = object(result.comment);
      const issue = object(result.issue ?? comment.issue);
      const id = string(comment.id ?? issue.id);
      return !payload.errors && result.success === true && id
        ? { id, thread: string(issue.id) }
        : null;
    }
  }
}

export function linearLookup(target: ChannelTarget) {
  return {
    query: target.team
      ? "query Team($key: String!) { teams(first: 1, filter: {key: {eq: $key}}) { nodes { id } } }"
      : "query Issue($key: String!) { issue(id: $key) { id } }",
    variables: { key: target.targetRef },
  };
}
export function linearTargetId(target: ChannelTarget, raw: string) {
  const payload = parse(raw);
  if (payload.errors) return "";
  const data = object(payload.data);
  const nodes = object(data.teams).nodes;
  return string(
    object(target.team && Array.isArray(nodes) ? nodes[0] : data.issue).id,
  );
}
