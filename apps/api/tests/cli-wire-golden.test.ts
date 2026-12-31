import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import {
  CreateSandboxTokenInputSchema,
  ChannelSyncCreateInputSchema,
  ChannelSyncUpdateInputSchema,
  ChannelSyncSetCredentialsInputSchema,
  ChannelSyncDecisionInputSchema,
  CreateChannelInputSchema,
  UpdateChannelInputSchema,
  ScheduleMessageInputSchema,
  SendMessageInputSchema,
  EditMessageInputSchema,
  ThreadTargetSchema,
  SnoozeThreadInputSchema,
  SetThreadLabelInputSchema,
  MessageReactionInputSchema,
  CreateRequestInputSchema,
  CreateRequestBatchInputSchema,
  AcceptRequestInputSchema,
  DeclineRequestInputSchema,
  AskRequestInputInputSchema,
  ProvideRequestInputInputSchema,
  RespondToRequestInputSchema,
  CompleteRequestInputSchema,
  ReturnRequestInputSchema,
  FailRequestInputSchema,
  CancelRequestInputSchema,
  ClaimRequestInputSchema,
  RenewRequestLeaseInputSchema,
  ReleaseRequestInputSchema,
  UpdateParticipantProfileInputSchema,
  AskKnowledgeInputSchema,
  AnswerKnowledgeInputSchema,
  CancelKnowledgeRequestInputSchema,
  CreateMemoryInputSchema,
  UpdateMemoryInputSchema,
  DisputeMemoryInputSchema,
  ResolveMemoryInputSchema,
  SupersedeMemoryInputSchema,
  ArchiveMemoryInputSchema,
  ExtractMemoriesInputSchema,
} from "@nech/domain";
import {
  isRecord,
  createWorkspaceExportContract,
  requestWorkspaceDeletionContract,
  renameWorkspaceContract,
  redactCorrelatedContract,
  updateRetentionContract,
  requestApprovalContract,
  consumeApprovalContract,
  cancelApprovalContract,
  decideApprovalContract,
  setPolicyContract,
  releaseHeldWakeContract,
  setAdapterContract,
  setAdapterCredentialContract,
  revokeAdapterBindingContract,
  bindMyEmailAdapterContract,
  createMyAdapterLinkCodeContract,
  revokeMyAdapterBindingContract,
  setContactDomainContract,
  setContactWebhookContract,
} from "@nech/runtime";
import { runCli } from "../../../packages/sdk/cli/src/cli";
import {
  pathFields,
  CLI_OPERATIONS,
} from "../../../packages/sdk/cli/src/operations";
import { parseQueryInput } from "../src/main";
import { createAppRouter, listProjectedDoors } from "../src/router";

function strict<A>(schema: Schema.Codec<A, A>) {
  return Schema.decodeUnknownSync(schema, { onExcessProperty: "error" });
}
const decoders = new Map<string, (raw: unknown) => unknown>([
  [
    "/v1/exports",
    (raw) => Effect.runPromise(createWorkspaceExportContract.decodeInput(raw)),
  ],
  [
    "/v1/workspace/deletion",
    (raw) =>
      Effect.runPromise(requestWorkspaceDeletionContract.decodeInput(raw)),
  ],
  [
    "/v1/workspace",
    (raw) => Effect.runPromise(renameWorkspaceContract.decodeInput(raw)),
  ],
  [
    "/v1/messages/{messageId}/redact",
    (raw) => Effect.runPromise(redactCorrelatedContract.decodeInput(raw)),
  ],
  [
    "/v1/retention",
    (raw) => Effect.runPromise(updateRetentionContract.decodeInput(raw)),
  ],
  [
    "/v1/contact/domain",
    (raw) => Effect.runPromise(setContactDomainContract.decodeInput(raw)),
  ],
  [
    "/v1/contact/webhook",
    (raw) => Effect.runPromise(setContactWebhookContract.decodeInput(raw)),
  ],
  [
    "/v1/approvals",
    (raw) => Effect.runPromise(requestApprovalContract.decodeInput(raw)),
  ],
  [
    "/v1/approvals/consume",
    (raw) => Effect.runPromise(consumeApprovalContract.decodeInput(raw)),
  ],
  [
    "/v1/approvals/cancel",
    (raw) => Effect.runPromise(cancelApprovalContract.decodeInput(raw)),
  ],
  [
    "/v1/approvals/decide",
    (raw) => Effect.runPromise(decideApprovalContract.decodeInput(raw)),
  ],
  [
    "/v1/policies",
    (raw) => Effect.runPromise(setPolicyContract.decodeInput(raw)),
  ],
  [
    "/v1/deliveries/release-held",
    (raw) => Effect.runPromise(releaseHeldWakeContract.decodeInput(raw)),
  ],
  [
    "/v1/adapters",
    (raw) => Effect.runPromise(setAdapterContract.decodeInput(raw)),
  ],
  [
    "/v1/adapters/{adapterId}/credentials",
    (raw) => Effect.runPromise(setAdapterCredentialContract.decodeInput(raw)),
  ],
  [
    "/v1/adapter-bindings/{bindingId}/revoke",
    (raw) => Effect.runPromise(revokeAdapterBindingContract.decodeInput(raw)),
  ],
  [
    "/v1/me/adapters/{adapterId}/email-binding",
    (raw) => Effect.runPromise(bindMyEmailAdapterContract.decodeInput(raw)),
  ],
  [
    "/v1/me/adapters/{adapterId}/link-code",
    (raw) =>
      Effect.runPromise(createMyAdapterLinkCodeContract.decodeInput(raw)),
  ],
  [
    "/v1/me/adapter-bindings/{bindingId}/revoke",
    (raw) => Effect.runPromise(revokeMyAdapterBindingContract.decodeInput(raw)),
  ],
  ["/v1/connection-credentials/sandbox", strict(CreateSandboxTokenInputSchema)],
  ["/v1/channel-syncs", strict(ChannelSyncCreateInputSchema)],
  ["/v1/channel-syncs/{syncId}", strict(ChannelSyncUpdateInputSchema)],
  [
    "/v1/channel-syncs/{syncId}/credentials",
    strict(ChannelSyncSetCredentialsInputSchema),
  ],
  [
    "/v1/channel-syncs/deliveries/{deliveryId}/approve",
    strict(ChannelSyncDecisionInputSchema),
  ],
  [
    "/v1/channel-syncs/deliveries/{deliveryId}/reject",
    strict(ChannelSyncDecisionInputSchema),
  ],
  ["/v1/messages/scheduled", strict(ScheduleMessageInputSchema)],
  ["/v1/messages", strict(SendMessageInputSchema)],
  ["/v1/inbox/snooze", strict(SnoozeThreadInputSchema)],
  [
    "/v1/inbox/threads/{threadRootMessageId}/follow",
    strict(ThreadTargetSchema),
  ],
  ["/v1/messages/{messageId}/labels", strict(SetThreadLabelInputSchema)],
  ["/v1/messages/{messageId}/reactions", strict(MessageReactionInputSchema)],
  ["/v1/requests", strict(CreateRequestInputSchema)],
  ["/v1/requests/batch", strict(CreateRequestBatchInputSchema)],
  ["/v1/requests/accept", strict(AcceptRequestInputSchema)],
  ["/v1/requests/decline", strict(DeclineRequestInputSchema)],
  ["/v1/requests/ask-input", strict(AskRequestInputInputSchema)],
  ["/v1/requests/provide-input", strict(ProvideRequestInputInputSchema)],
  ["/v1/requests/respond", strict(RespondToRequestInputSchema)],
  ["/v1/requests/complete", strict(CompleteRequestInputSchema)],
  ["/v1/requests/return", strict(ReturnRequestInputSchema)],
  ["/v1/requests/fail", strict(FailRequestInputSchema)],
  ["/v1/requests/cancel", strict(CancelRequestInputSchema)],
  ["/v1/requests/claim", strict(ClaimRequestInputSchema)],
  ["/v1/requests/renew-lease", strict(RenewRequestLeaseInputSchema)],
  ["/v1/requests/release", strict(ReleaseRequestInputSchema)],
  ["/v1/participants/profile", strict(UpdateParticipantProfileInputSchema)],
  ["/v1/knowledge/requests", strict(AskKnowledgeInputSchema)],
  ["/v1/knowledge/requests/answer", strict(AnswerKnowledgeInputSchema)],
  ["/v1/knowledge/requests/cancel", strict(CancelKnowledgeRequestInputSchema)],
  ["/v1/memories", strict(CreateMemoryInputSchema)],
  ["/v1/memories/update", strict(UpdateMemoryInputSchema)],
  ["/v1/memories/dispute", strict(DisputeMemoryInputSchema)],
  ["/v1/memories/resolve", strict(ResolveMemoryInputSchema)],
  ["/v1/memories/supersede", strict(SupersedeMemoryInputSchema)],
  ["/v1/memories/archive", strict(ArchiveMemoryInputSchema)],
  ["/v1/memories/extract", strict(ExtractMemoriesInputSchema)],
]);

const id = "dc333333-3333-4333-8333-333333333333";
const second = "bc444444-4444-4444-8444-444444444444";
const apiUrl = "https://api.example.test";
const time = "2026-10-01T01:02:03.000Z";
const pat = "nech_pat_fixture_cli";
const memory = {
  title: "Retained",
  summary: "summary",
  body: "body",
  tags: ["one"],
  knowledgeDomains: ["ops"],
  currentVersion: 4,
};
const detail = { record: memory, latestSources: [{ redacted: false }] };
const steps = JSON.stringify([
  { stepKey: "train", title: "Train", body: "Check", claimable: true },
]);
const fixture = join(import.meta.dir, "fixtures/cli-wire-golden.v1.json");
const conversation = "--conversation " + id;
const filters = `--scope conversation ${conversation} --kind decision --kind fact --status active --status proposed --tag tag --domain ops --cursor abc --limit 12`;
const version = `${id} --expected-version 4`;
const refs = `--source msg:${id} --source art:${second} --source url:https://example.test`;
const ask = `knowledge ask --to ${id} ${conversation} --question When --purpose Plan`;
const send = `messages send ${conversation} --text Hello`;
function write(args: string) {
  return args + " --idempotency-key cli-test-key";
}
const cases = [
  write(`${send} --no-sync`),
  `sync create ${conversation} --provider slack --target-ref C12345678 --display-name Sales`,
  `sync list ${conversation}`,
  `sync update ${id} --ai-sync-mode auto`,
  `sync set-credentials ${id} --credential-kind api_token --secret-stdin`,
  `sync deliveries --sync-id ${id} --status pending`,
  `sync approve ${id}`,
  `sync reject ${id}`,
  write(
    `messages send ${conversation} --data {"total":120} --data-schema invoice.summary`,
  ),
  `messages edit ${id} ${conversation} --text Paid --data-file FILE --expected-revision 0`,
  write(
    `messages schedule ${conversation} --data-file FILE --data-title Invoice --in 5m`,
  ),
  write(
    `approvals request ${conversation} --required-approver-participant-id ${second} --action publish --parameters-json FILE --reason review --consequences public`,
  ),
  `approvals get ${id}`,
  "approvals list",
  write(`approvals consume ${id} --action publish --parameters-json FILE`),
  `approvals cancel ${id}`,
  write(`approvals decide ${id} --decision approve`),
  "policies list",
  "policies set --scope workspace --rules-json RULES --expected-version 0",
  `policies effective ${conversation}`,
  "deliveries held",
  `deliveries release-held --connection-id ${second} ${conversation}`,
  `audit list --event-type created --entity-type message --entity-id ${id} --actor-participant-id ${second} ${conversation} --from ${time} --to ${time} --after-id ${second} --after-occurred-at ${time} --limit 5`,
  `audit get ${id}`,
  "retention get",
  "retention update --revoked-blob-retention-days 30 --deleted-message-retention-days 30 --ai-usage-retention-days 90 --audit-retention-days 365",
  `messages redact ${id} --reason personal_data`,
  write("exports create"),
  "exports list --limit 10",
  `exports get ${id}`,
  "workspace delete",
  "workspace undelete",
  "workspace rename --slug alex --name Alex",
  "billing get",
  "billing plans",
  "adapters list",
  "adapters available",
  "adapters set --kind telegram --expected-version 0 --settings-json SETTINGS",
  `adapters set-credential ${id} --purpose reply_token_key --secret-stdin`,
  `adapters bindings ${id}`,
  `adapters revoke-binding ${id}`,
  "adapters mine",
  `adapters bind-email ${id} --email ada@example.org`,
  `adapters link-code ${id}`,
  `adapters revoke-mine ${id}`,

  "--help",
  "--version",
  `auth login --api-url ${apiUrl} --workspace ${id} --token-stdin --profile local`,
  "auth status --profile local",
  "auth logout --profile local",
  "whoami",
  "channels list",
  "channels list --prefix ops",
  "channels create --slug invoices --name Invoices --group ops/billing",
  `channels update ${conversation} --clear-group`,
  `channels update ${conversation} --group ops`,
  "inbox poll --prefix ops",
  "messages search invoice --prefix ops",
  "wait --timeout 1 --prefix ops",
  "sandbox mint --channel-prefix ops --scope messages:read",
  `messages list ${conversation} --before 12 --limit 4 --all`,
  `messages list ${conversation}`,
  `messages thread ${id} ${conversation} --after 1 --limit 3`,
  write(
    `${send} --thread ${id} --expected-latest ${second} --broadcast --mention ${id} --mention ${second} --sender-harness claude-code`,
  ),
  `messages label --message ${id} --key invoice --value pending --if-unset`,
  `messages label --message ${id} --key invoice --value paid --expected-value pending`,
  `messages unlabel --message ${id} --key invoice --expected-value paid`,
  `messages list ${conversation} --label invoice=paid`,
  write(
    `messages schedule ${conversation} --text Hello --thread ${id} --broadcast --mention ${id} --in 1m`,
  ),
  write(
    `messages schedule ${conversation} --text Hello --at 2026-10-02T12:00:00Z`,
  ),
  `sandbox mint --connection ${id} --conversation ${id} --conversation ${second} --scope messages:read --scope messages:send --ttl 1h --format json`,
  `sandbox list --connection ${id} --all`,
  `sandbox revoke ${id}`,
  `messages scheduled ${conversation} --status all --limit 7`,
  `messages cancel-scheduled ${id}`,
  "inbox poll --snoozed-only",
  `inbox snooze --thread ${id} --until 2026-10-02T12:00:00Z`,
  `inbox unsnooze --thread ${id}`,
  `inbox follow --thread ${id}`,
  `inbox unfollow --thread ${id}`,
  "inbox poll --label invoice=paid",
  "wait --label invoice=paid --timeout 0",
  `messages react --message ${id} --reaction 👍`,
  `messages unreact --message ${id} --reaction 👍`,
  write("messages send --conversation #general --text-stdin --mention @Alex"),
  `messages search plan ${conversation} --sender @Alex --limit 10`,
  "inbox poll --after 22 --unread-only --limit 5",
  `wait ${conversation} --thread ${second} --after 22 --unread-only --limit 5 --timeout 30s`,
  `requests list --role claimable --status open ${conversation} --match-capabilities --ready-only --cursor page --limit 8`,
  "requests get " + id,
  write(
    `requests create ${conversation} --title task --body brief --assignee @Alex --expires-in 600 --requires-review --thread ${id} --causation ${second} --input-json FILE`,
  ),
  write(
    `requests create ${conversation} --title task --body-stdin --claimable --require-capability code --require-capability sql`,
  ),
  write(
    `requests send ${conversation} --title trip --body send --assignee @Alex --depends-on ${id} --depends-on ${second}`,
  ),
  write(`requests plan ${conversation} --items-stdin`),
  write(`requests plan ${conversation} --items-file STEPS`),
  write(`requests plan ${conversation} --items ${steps}`),
  write("requests accept " + id),
  write(`requests decline ${id} --reason busy`),
  write(`requests ask-input ${id} --question When --lease-token 2`),
  write(`requests provide-input ${id} --answer-stdin`),
  write(`requests respond ${id} --text Done --data-json FILE --lease-token 2`),
  write(`requests complete ${id} --note approved`),
  write(`requests return ${id} --feedback fix --expires-in 600`),
  write(`requests cancel ${id} --reason cancelled`),
  write(`requests fail ${id} --reason failed --lease-token 2`),
  write(`requests claim ${id} --lease-seconds 900`),
  `requests renew ${id} --lease-token 2 --lease-seconds 600`,
  write(`requests release ${id} --lease-token 2 --reason busy`),
  write(ask),
  write(
    `${ask} --domain ops --domain web --no-sources --no-follow-up --persistence shared --expires-in 90`,
  ),
  `knowledge list --role recipient --status open ${conversation} --cursor page --limit 4`,
  "knowledge get " + id,
  write(
    `knowledge answer ${id} --outcome answered --answer yes --note review ${refs} --uncertainty time --uncertainty place --as-of ${time}`,
  ),
  write(`knowledge answer ${id} --outcome partial --answer-stdin`),
  ...["restricted", "declined", "unknown"].map((s) =>
    write(`knowledge answer ${id} --outcome ${s}`),
  ),
  "knowledge cancel " + id,
  "memories list",
  "memories list " + filters,
  "memories search term " + filters,
  "memories get " + id,
  `memories versions ${id} --before 4 --limit 6`,
  "memories conflicts",
  `memories conflicts ${id} --status open --scope conversation ${conversation} --cursor page --limit 6`,
  write(
    `memories create --scope conversation --kind fact --title title ${conversation} --summary summary --body-file FILE --tag a --tag b --domain ops ${refs} --source kr:${id} --proposed --replaces ${second}`,
  ),
  write(`memories update ${version} --title New --change-reason r`),
  write(
    `memories update ${version} --clear-summary --clear-body --clear-tags --clear-domains --clear-sources`,
  ),
  write(
    `memories update ${version} --title Replace --replace-all --body-stdin ${refs} --source kr:${id}`,
  ),
  write(
    `memories dispute ${version} --reason Wrong --claim Friday --conflicting ${second}`,
  ),
  write(`memories resolve ${version} --resolution kept --note checked`),
  write(
    `memories resolve ${version} --resolution updated --title New --note n`,
  ),
  write(
    `memories resolve ${version} --resolution updated --replace-all --title New ${refs} --source kr:${id}`,
  ),
  write(`memories supersede ${version} --replacement ${second} --note new`),
  write(`memories archive ${version} --note expired`),
  write(`memories extract ${conversation} --message ${id} --message ${second}`),
  write(`memories extract ${conversation} --message ${id} --scope personal`),
  "agents find --query ops --capability sql --kind human --kind agent --cursor page --limit 5",
  "agents sources --domain ops --domain web --kind service --cursor page --limit 4",
  "agents get @Alex",
  "profile update --expected-revision 1 --handle alex --description coding --capability sql --domain ops",
  "profile update --expected-revision 2 --clear-description --clear-capabilities --clear-domains",
  "contact get",
  "contact domain set example.test",
  "contact domain clear",
  "contact webhook set --url https://example.test/hook",
  "contact webhook delete",
  `oversight conversations --kind dm --agent ${second} --include-member-conversations --limit 15`,
  `oversight conversation ${id}`,
  `oversight messages ${id} --before 42 --limit 20`,
  `oversight thread ${id} --conversation ${id} --after 5 --limit 10`,
  `oversight revisions ${id} --conversation ${id}`,
  `oversight entities ${id} --limit 25`,
  `oversight search quantum --conversation ${id} --agent ${second} --limit 10`,
  `watch ${conversation} --once`,
  send + " --idempotency-key recover",
  "replay recover",
  send + " --idempotency-key drop-key",
  "replay drop drop-key",
  "agents sources",
  `memories update ${version} --note wrong`,
  `memories resolve ${version} --resolution updated --change-reason wrong`,
];

test("[control:b16-cli-wire-golden] exact serialized commands and decoded door inputs", async () => {
  const doors = listProjectedDoors(createAppRouter());
  const HOME = mkdtempSync(join(tmpdir(), "wire-cli-"));
  const stepFile = join(HOME, "steps.json");
  writeFileSync(stepFile, steps);
  const file = join(HOME, "input.json");
  writeFileSync(file, '{"value":true}');
  const rules = join(HOME, "rules.json"),
    settings = join(HOME, "settings.json");
  writeFileSync(rules, "{}");
  writeFileSync(
    settings,
    JSON.stringify({ displayName: "Team", telegramBotUsername: "team_bot" }),
  );
  const covered = new Set<string>();
  const rows: unknown[] = [];
  try {
    for (const command of cases) {
      const requests: {
        method: string;
        url: string;
        headers: Record<string, string>;
        body: string | null;
        authenticated: boolean;
        redirect: RequestRedirect | undefined;
      }[] = [];
      const args = command
        .split(" ")
        .map((s) =>
          s === "STEPS"
            ? stepFile
            : s === "FILE"
              ? file
              : s === "RULES"
                ? rules
                : s === "SETTINGS"
                  ? settings
                  : s,
        );
      let stdout = "",
        stderr = "";
      const exit = await runCli(
        [...args, "--json"],
        { HOME, NECH_API_URL: apiUrl, NECH_WORKSPACE_ID: id, NECH_TOKEN: pat },
        {
          stdin: async () =>
            command.includes("--items-stdin")
              ? steps
              : command.startsWith("auth login")
                ? pat
                : command.includes("--secret-stdin")
                  ? "fixture-only-value"
                  : "stdin text",
          stdout: (s) => {
            stdout += s;
          },
          stderr: (s) => {
            stderr += s;
          },
        },
        {
          now: () => new Date(time),
          fetch: async (url, init) => {
            const headers = new Headers(init.headers);
            const authorization = headers.get("authorization");
            headers.delete("authorization");
            const method = init.method;
            const body = typeof init.body === "string" ? init.body : null;
            const path = url.pathname;
            requests.push({
              method: method ?? "GET",
              url: url.href,
              headers: Object.fromEntries(headers),
              body,
              authenticated: authorization === "Bearer " + pat,
              redirect: init.redirect,
            });
            if (path === "/v1/inbox/wait")
              return Response.json({
                changed: false,
                timedOut: true,
                items: [],
                hasMore: false,
                nextCursor: "22",
              });
            if (path === "/v1/realtime/events")
              return new Response("event: ready\ndata: {}\n\n");
            if (path === "/v1/workspace-shell")
              return Response.json({
                channels: url.searchParams.has("groupPrefix")
                  ? [
                      {
                        conversationId: id,
                        groupPath: "ops/billing",
                        archivedAt: null,
                      },
                    ]
                  : [id],
                discoverableChannels: [],
                activeConversation: {
                  kind: "channel",
                  channel: { conversationId: id, slug: "general" },
                },
              });
            if (path === "/v1/participants/agents")
              return Response.json({
                agents: [{ handle: "alex", participantId: second }],
                nextCursor: null,
              });
            if (path === "/v1/memories/detail") return Response.json(detail);
            if (path === "/v1/messages" && method === "GET")
              return Response.json({
                messages: [
                  {
                    id:
                      url.searchParams.get("beforeSequence") === "4"
                        ? second
                        : id,
                  },
                ],
                nextBeforeSequence:
                  url.searchParams.get("beforeSequence") === "12" ? "4" : null,
              });
            if (
              command.endsWith("key recover") ||
              command.endsWith("key drop-key")
            )
              return Response.json(
                { error: { code: "LOST", message: "Lost receipt" } },
                { status: 500 },
              );
            if (path.endsWith("/link-code"))
              return Response.json(
                { code: "x".repeat(32), expiresAt: time },
                { status: 201 },
              );
            const status =
              doors.find(
                (d) =>
                  d.meta.rest.path.replace(/\{\w+\}/g, id) === path &&
                  d.meta.rest.method === method,
              )?.meta.rest.status ?? 200;
            return Response.json(
              { result: path, replayed: command === "replay recover" },
              { status },
            );
          },
        },
      );
      const wire = [];
      for (const raw of requests) {
        const url = new URL(raw.url);
        const op = CLI_OPERATIONS.find(
          (o) =>
            o.path.replace(/\{\w+\}/g, id) === url.pathname &&
            o.method === raw.method,
        );
        if (!op) throw new Error("Unexpected request " + url);
        covered.add(op.id);
        const input = doors.find((d) => d.procedurePath === op.id)?.meta
          .contract.inputJsonSchema ?? {
          properties: { conversationId: { type: "string" } },
        };
        const parsed = parseQueryInput(
          Object.fromEntries(
            Array.from(url.searchParams.keys(), (key) => [
              key,
              url.searchParams.getAll(key),
            ]),
          ),
          input,
        );
        if (!parsed.ok) throw new Error(parsed.message);
        if (
          op.method === "POST" ||
          op.method === "PUT" ||
          op.method === "PATCH"
        ) {
          const decoder =
            op.id === "channels.create"
              ? strict(CreateChannelInputSchema)
              : op.id === "channels.update"
                ? strict(UpdateChannelInputSchema)
                : op.id === "messages.edit"
                  ? strict(EditMessageInputSchema)
                  : decoders.get(op.path);
          if (typeof raw.body !== "string" || !decoder)
            throw new Error("No decoder for " + op.path);
          const body: unknown = JSON.parse(raw.body);
          const decodedInput =
            op.path.includes("{") && isRecord(body)
              ? {
                  ...body,
                  ...Object.fromEntries(
                    pathFields(op).map((name) => [name, id]),
                  ),
                }
              : body;
          expect(await decoder(decodedInput), command).toEqual(decodedInput);
          if (isRecord(body) && body.changeReason === "r")
            expect(() => decoder({ ...body, note: "n" })).toThrow(
              "Expected no excess property",
            );
          if (isRecord(body) && body.note === "n")
            expect(() => decoder({ ...body, changeReason: "r" })).toThrow(
              "Expected no excess property",
            );
        } else expect(raw.body, command).toBeNull();
        wire.push({ ...raw, query: parsed.value });
      }
      rows.push({
        command,
        requests: wire,
        stdout: stdout.replaceAll(HOME, "$HOME"),
        stderr: stderr.replaceAll(HOME, "$HOME"),
        exit,
      });
    }

    expect([...covered].sort()).toEqual(CLI_OPERATIONS.map((o) => o.id).sort());
    expect(
      parseQueryInput(
        { limit: ["1", "2"] },
        { properties: { limit: { type: "integer" } } },
      ),
    ).toEqual({ ok: false, message: "duplicate query parameter" });
    expect(rows).toEqual(JSON.parse(readFileSync(fixture, "utf8")));
  } finally {
    rmSync(HOME, { recursive: true, force: true });
  }
});
