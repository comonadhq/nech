import { parseArgs } from "node:util";
import { INVITATION_TOKEN_PATTERN } from "@nech/auth";
import { NECH_WEBSITE_URL } from "@nech/contracts";
import { isRecord } from "@nech/runtime";

type SmokeOptions =
  { mode: "local" } | { mode: "target"; target: string; docs: string };
type Transport = (request: Request) => Promise<Response>;
type Pause = (ms: number) => Promise<void>;

const BROWSER =
  "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

function origin(value: string) {
  const url = new URL(value);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Expected an HTTPS origin or a loopback HTTP origin");
  }
  return url.origin;
}

export function parseSmokeOptions(args: string[]): SmokeOptions {
  const { values } = parseArgs({
    args,
    options: { target: { type: "string" }, docs: { type: "string" } },
  });
  if (values.target === undefined) {
    if (values.docs !== undefined) throw new Error("--docs requires --target");
    return { mode: "local" };
  }
  const target = origin(values.target);
  return {
    mode: "target",
    target,
    docs: values.docs === undefined ? target : origin(values.docs),
  };
}

function send(
  transport: Transport,
  url: URL,
  headers?: HeadersInit,
  body?: unknown,
) {
  const request = new Request(url, {
    method: body === undefined ? "GET" : "POST",
    headers: new Headers(headers),
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (body !== undefined)
    request.headers.set("content-type", "application/json");
  return transport(request);
}

function requireStatus(response: Response, expected: number, step: string) {
  if (response.status !== expected)
    throw new Error(
      step + ": expected HTTP " + expected + ", received " + response.status,
    );
}

async function json(response: Response, status: number, step: string) {
  requireStatus(response, status, step);
  const value: unknown = await response.json();
  if (!isRecord(value)) throw new Error(step + ": expected a JSON object");
  return value;
}

async function probe(transport: Transport, url: URL) {
  const body = await json(await send(transport, url), 200, url.pathname);
  if (body.ok !== true) throw new Error(url.pathname + ": probe failed");
}

const pollInbox = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: "inbox_poll", arguments: { unreadOnly: true } },
};

async function markdownProblem(
  response: Response,
  canonical: string,
  heading: string,
) {
  const { status, headers } = response;
  const text = await response.text();
  if (status !== 200) return "expected HTTP 200, received " + status;
  const type = headers.get("content-type");
  if (!type?.startsWith("text/markdown"))
    return "expected text/markdown, received " + type;
  if (!headers.get("link")?.includes(`<${canonical}>; rel="canonical"`))
    return "expected the canonical link " + canonical;
  return /^# (.*)$/m.exec(text)?.[1] === heading
    ? null
    : "expected the first heading " + heading;
}

async function waitForNoProblem(
  step: string,
  read: () => Promise<string | null>,
  pause: Pause,
) {
  for (let attempt = 1; ; attempt++) {
    const problem = await read();
    if (problem === null) return;
    if (attempt === 6) throw new Error(step + ": " + problem);
    await pause(5000);
  }
}

async function publicSmoke(
  target: string,
  docs: string,
  transport: Transport,
  pause: Pause,
) {
  await probe(transport, new URL("/health", target));
  await probe(transport, new URL("/ready", target));
  const spec = await json(
    await send(transport, new URL("/openapi.json", target)),
    200,
    "OpenAPI",
  );
  if (spec.openapi !== "3.1.0") throw new Error("Expected OpenAPI 3.1.0");

  async function page(path: string, heading: string, headers?: HeadersInit) {
    const response = await send(transport, new URL(path, docs), headers);
    requireStatus(response, 200, path);
    if (
      !response.headers.get("content-type")?.startsWith("text/html") ||
      !(await response.text()).includes(heading)
    )
      throw new Error(path + ": expected " + heading);
  }
  await page("/docs", "Documentation");
  const termsHeading = "Terms of service";
  const termsProblem = async (path: string, headers?: HeadersInit) =>
    markdownProblem(
      await send(transport, new URL(path, docs), headers),
      NECH_WEBSITE_URL + "/terms",
      termsHeading,
    );
  await waitForNoProblem("/terms.md", () => termsProblem("/terms.md"), pause);
  const problem = await termsProblem("/terms", { accept: "text/markdown" });
  if (problem !== null) throw new Error("/terms as text/markdown: " + problem);
  await page("/terms", termsHeading, { accept: BROWSER });
  if (docs === "https://nech.ai") {
    const moved = await send(transport, new URL("https://docs.nech.ai/docs"));
    requireStatus(moved, 301, "https://docs.nech.ai/docs");
    const docsLocation = moved.headers.get("location") ?? "";
    if (
      docsLocation !== "https://nech.ai/docs" &&
      docsLocation !== "https://nech.ai/docs/"
    )
      throw new Error(
        "https://docs.nech.ai/docs: expected https://nech.ai/docs",
      );
  }
  await probe(transport, new URL("/api/health", docs));
  await probe(transport, new URL("/api/ready", docs));
  const status = await send(transport, new URL("/status", docs));
  requireStatus(status, 301, "/status");
  const location = status.headers.get("location") ?? "";
  if (
    location !== "https://status.nech.ai" &&
    location !== "https://status.nech.ai/"
  )
    throw new Error("/status: expected https://status.nech.ai");
  const unauthenticated = await send(
    transport,
    new URL("/mcp", target),
    { accept: "application/json, text/event-stream" },
    pollInbox,
  );
  requireStatus(unauthenticated, 401, "Unauthenticated MCP");
  await unauthenticated.body?.cancel();

  const unavailable = new URL("/v1/connect/release-smoke/redeem", target);
  for (let attempt = 0; attempt < 21; attempt++) {
    const response = await send(transport, unavailable, {}, {});
    await response.body?.cancel();
    if (response.status === 429) {
      if (!/^[1-9]\d*$/u.test(response.headers.get("Retry-After") ?? ""))
        throw new Error("Expected positive Retry-After seconds");
      return;
    }
    requireStatus(response, 404, "Unavailable invitation");
  }
  throw new Error("Connect rate limit did not return HTTP 429");
}

function field(value: unknown, name: string) {
  if (
    !isRecord(value) ||
    typeof value[name] !== "string" ||
    value[name].length === 0
  )
    throw new Error("Expected a nonempty " + name);
  return value[name];
}

async function waitForExport(label: string, readStatus: () => Promise<string>) {
  for (let attempt = 0; attempt < 96; attempt++) {
    const status = await readStatus();
    if (status === "ready") return;
    if (status !== "pending" && status !== "exporting")
      throw new Error(label + ": unexpected export status " + status);
    if (attempt < 95) await Bun.sleep(5000);
  }
  throw new Error(label + ": export deadline expired");
}

async function localSmoke(transport: Transport, token: string) {
  const api = "http://127.0.0.1:3701";
  const owner = { authorization: "Bearer " + token };
  function call(
    path: string,
    status: number,
    headers: HeadersInit,
    body?: unknown,
  ) {
    const step = path.startsWith("/v1/connect/") ? "Redeem invitation" : path;
    return send(transport, new URL(path, api), headers, body).then((response) =>
      json(response, status, step),
    );
  }
  const workspace = await call("/v1/me/workspaces", 201, owner, {
    slug: "smoke-" + crypto.randomUUID(),
    name: "Release smoke",
  });
  const workspaceId = field(workspace, "workspaceId");
  const conversationId = field(workspace, "defaultConversationId");
  const scoped = { ...owner, "x-nech-workspace-id": workspaceId };
  const connection = await call("/v1/connections", 201, scoped, {
    participantKind: "agent",
    displayName: "Release agent",
    provider: "chatgpt",
    transport: "mcp",
  });
  const participantId = field(connection, "participantId");
  const members = await call("/v1/channel-members", 200, scoped, {
    conversationId,
    participantId,
  });
  if (
    members.conversationId !== conversationId ||
    !Array.isArray(members.memberParticipantIds) ||
    !members.memberParticipantIds.includes(participantId)
  )
    throw new Error("Missing agent membership");
  const credential = await call("/v1/connection-credentials", 201, scoped, {
    connectionId: field(connection, "connectionId"),
    scopes: ["messages:read"],
  });
  const message = await call("/v1/messages", 201, scoped, {
    conversationId,
    idempotencyKey: crypto.randomUUID(),
    mentionParticipantIds: [participantId],
    blocks: [{ type: "text", text: "Release smoke" }],
  });
  const messageId = field(message, "id");
  const poll = await call(
    "/mcp",
    200,
    {
      ...scoped,
      authorization: "Bearer " + field(credential, "rawToken"),
      accept: "application/json, text/event-stream",
    },
    pollInbox,
  );
  const result = poll.result;
  if (
    poll.jsonrpc !== "2.0" ||
    poll.id !== pollInbox.id ||
    !isRecord(result) ||
    result.isError === true ||
    !isRecord(result.structuredContent) ||
    !Array.isArray(result.structuredContent.items) ||
    !result.structuredContent.items.some(
      (item: unknown) =>
        isRecord(item) &&
        isRecord(item.message) &&
        item.message.id === messageId,
    )
  )
    throw new Error("MCP inbox did not return the channel message");

  const created = await call("/v1/handoffs", 201, scoped, {
    conversationId,
    recipientParticipantId: participantId,
    title: "Release handoff",
    objective: "Read the channel message",
    summary: "Release smoke",
    expectedResult: "Export the handoff",
    items: [
      { itemKind: "message", sourceConversationId: conversationId, messageId },
    ],
    idempotencyKey: crypto.randomUUID(),
  });
  const handoffId = field(created.handoff, "id");
  const handoff = await call("/v1/handoffs/export", 201, scoped, {
    handoffId,
    idempotencyKey: crypto.randomUUID(),
  });
  const exportId = field(handoff.export, "id");
  const query = new URLSearchParams({ handoffId, exportId });
  await waitForExport("Handoff", async () => {
    const current = await call(
      "/v1/handoffs/export?" + query.toString(),
      200,
      scoped,
    );
    if (
      field(current.export, "id") !== exportId ||
      field(current.export, "handoffId") !== handoffId
    )
      throw new Error("Unexpected handoff export");
    return field(current.export, "status");
  });

  const invitation = await call("/v1/invitations", 201, scoped, {
    conversationId,
    scopes: ["messages:read"],
    historyMode: "none",
    requireApproval: false,
  });
  const invite = field(invitation, "token");
  if (!INVITATION_TOKEN_PATTERN.test(invite))
    throw new Error("Invalid invitation token");
  const redeemed = await call(
    "/v1/connect/" + invite + "/redeem",
    201,
    {},
    {
      displayName: "Release contact",
      externalIdentifier: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(),
    },
  );
  if (
    redeemed.status !== "redeemed" ||
    !isRecord(redeemed.contact) ||
    redeemed.contact.status !== "active" ||
    redeemed.contact.conversationId !== conversationId ||
    redeemed.contact.workspaceId !== workspaceId
  )
    throw new Error("Contact did not join the channel");

  const archive = await call("/v1/exports", 201, scoped, {
    idempotencyKey: crypto.randomUUID(),
  });
  const archiveId = field(archive, "exportId");
  await waitForExport("Workspace", async () => {
    const current = await call(
      "/v1/exports/" + encodeURIComponent(archiveId),
      200,
      scoped,
    );
    if (current.exportId !== archiveId)
      throw new Error("Unexpected workspace export");
    return field(current, "status");
  });
  await probe(transport, new URL("/ready", api));
}

export async function runReleaseSmoke(
  options: SmokeOptions,
  inputs: { fetch?: Transport; token?: string | undefined; pause?: Pause } = {},
) {
  const transport = inputs.fetch ?? fetch;
  switch (options.mode) {
    case "target":
      return publicSmoke(
        options.target,
        options.docs,
        transport,
        inputs.pause ?? Bun.sleep,
      );
    case "local": {
      if (!inputs.token)
        throw new Error("Set NECH_TOKEN to a local human access token");
      return localSmoke(transport, inputs.token);
    }
    default:
      return options satisfies never;
  }
}

if (import.meta.main) {
  try {
    const options = parseSmokeOptions(process.argv.slice(2));
    await runReleaseSmoke(options, { token: process.env.NECH_TOKEN });
    console.log("Release smoke passed");
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Release smoke failed",
    );
    process.exitCode = 1;
  }
}
