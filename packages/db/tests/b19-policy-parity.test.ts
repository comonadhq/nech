import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  generateParticipantToken,
  parseParticipantId,
  parseIdempotencyKey,
  type ConversationId,
  type ParticipantPrincipal,
  type ParticipantId,
  type MessageId,
} from "@nech/auth";
import {
  appendMessage,
  appendMessageInTx,
  askKnowledge,
  answerKnowledgeRequest,
  cancelKnowledgeRequest,
  createHandoff,
  transitionHandoff,
  createPgCredentialLookupStore,
  createDirectMessageInTx,
  createRequest,
  transitionRequest,
  withRlsTransaction,
  readPgErrorCode,
} from "@nech/db";
import {
  WAKE_MODE_VALUES,
  meetPolicies,
  resolvePolicyLayers,
  isWakeTarget,
  type PolicyLayer,
  type PolicyRules,
  type WakeFacts,
} from "@nech/domain";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";
import { fixture, first, must, type Fixture } from "./b17-schema-counts.test";
import { expect, test } from "bun:test";
import { mapPolicyBudgetError } from "../src/governance";

test("only a well formed NB409 breach is a policy failure", () => {
  const breach = {
    code: "NB409",
    message: "policy_budget_exceeded:hop_depth:4:3",
  };
  expect(mapPolicyBudgetError({ cause: breach })).toEqual({
    _tag: "PolicyBudgetExceeded",
    cap: "hop_depth",
    value: 4,
    limit: 3,
    reason: "hop_depth 4 is above the limit 3",
  });
  expect(mapPolicyBudgetError({ ...breach, code: "23505" })).toBeUndefined();
  expect(
    mapPolicyBudgetError({
      ...breach,
      message: "policy_budget_exceeded:unknown:4:3",
    }),
  ).toBeUndefined();
});

const key = () => must(parseIdempotencyKey(randomUUID()));
const blocks = [{ type: "text", text: "Review" }] as const;
async function member(f: Fixture, human = false) {
  const id = must(parseParticipantId(randomUUID())),
    user = randomUUID(),
    conn = randomUUID(),
    token = generateParticipantToken();
  const lookup = createPgCredentialLookupStore(f.db);
  await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name,capabilities,knowledge_domains,owner_participant_id)
 values(${id},${f.ws},${human ? "human" : "agent"},'member',${human ? user : null},'Reviewer',array['review'],array['architecture'],${human ? null : f.owner})`;
  await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.conv},${id},'member')`;
  if (human)
    return must(
      await authenticateHumanJwt(
        createTestHumanJwtVerifier(),
        lookup,
        signHumanTestJwt(user),
        f.ws,
      ),
    );
  await f.admin`insert into public.connections(id,workspace_id,participant_id,transport,provider) values(${conn},${f.ws},${id},'mcp','chatgpt')`;
  await f.admin`insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes)
 values(${randomUUID()},${f.ws},${id},${conn},'machine',${token.tokenHash},array['messages:read','messages:send','requests:read','requests:write','handoffs:read','handoffs:write','knowledge:read','knowledge:write'])`;
  return must(await authenticateBearerToken(lookup, token.rawToken, f.ws));
}
async function dm(f: Fixture, ...participantIds: ParticipantId[]) {
  return must(
    await withRlsTransaction(f.db, f.human, (tx) =>
      createDirectMessageInTx(tx, f.human, { participantIds }),
    ),
  ).conversationId;
}
async function request(
  f: Fixture,
  conversationId: ConversationId,
  assigneeParticipantId: ParticipantId | null,
  threadRootMessageId: MessageId | null = null,
  causationMessageId: MessageId | null = null,
) {
  return must(
    await createRequest(f.db, f.human, {
      conversationId,
      assigneeParticipantId,
      title: "Review",
      body: "Review this",
      input: {},
      requiresReview: true,
      expiresInSeconds: 3600,
      threadRootMessageId,
      causationMessageId,
      claimable: assigneeParticipantId === null,
      requiredCapabilities: assigneeParticipantId === null ? ["review"] : [],
      idempotencyKey: key(),
    }),
  );
}
async function handoff(
  f: Fixture,
  conversationId: ConversationId,
  recipientParticipantId: ParticipantId,
  messageId: MessageId,
) {
  return must(
    await createHandoff(f.db, f.human, {
      conversationId,
      recipientParticipantId,
      requestId: null,
      title: "Review",
      objective: "Check",
      summary: "Review evidence",
      expectedResult: "Confirm",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: conversationId,
          messageId,
          note: null,
        },
      ],
      idempotencyKey: key(),
    }),
  );
}
async function ask(
  f: Fixture,
  conversationId: ConversationId,
  recipientParticipantId: ParticipantId,
) {
  return must(
    await askKnowledge(f.db, f.human, {
      conversationId,
      recipientParticipantId,
      question: "What is the policy?",
      purpose: "Review",
      domains: ["architecture"],
      sourcesRequested: false,
      followUpAllowed: true,
      persistencePreference: "thread",
      expiresInSeconds: 3600,
      idempotencyKey: key(),
    }),
  );
}
function answer(
  f: Fixture,
  actor: ParticipantPrincipal,
  asked: Awaited<ReturnType<typeof ask>>,
) {
  return answerKnowledgeRequest(f.db, actor, {
    knowledgeRequestId: asked.request.id,
    outcome: "answered",
    answer: "Read the policy",
    note: null,
    sources: [],
    uncertainties: [],
    asOfAt: null,
    idempotencyKey: key(),
  });
}

test("[control:b19-policy-parity] 200 seeded SQL resolutions match the meet of all applicable layers", () =>
  fixture(async (f) => {
    const peer = await member(f, true);
    const direct = await dm(f, peer.participantId);
    const a = await request(f, f.conv, peer.participantId);
    const b = await request(f, f.conv, peer.participantId, null, a.messageId);
    const c = await request(f, direct, peer.participantId);
    let seed = 1963;
    function next(n: number) {
      seed = Math.imul(seed, 48271) >>> 0;
      return Math.floor((seed / 4294967296) * n);
    }
    const layers = new Map<string, PolicyLayer>();
    const versions = new Map<string, number>();
    for (let i = 0; i < 200; i++) {
      const isDm = i % 4 === 0;
      const conv = isDm ? direct : f.conv;
      const ids = isDm ? [c.request.id] : [a.request.id, b.request.id];
      const scope =
        (
          ["workspace", "participant", "channel", "request", "request"] as const
        )[i % 5] ?? "request";
      const req =
        scope === "request"
          ? i % 2
            ? first(ids)
            : (ids.at(-1) ?? null)
          : null;
      const layerKey = req ?? scope;
      const start = next(1440);
      const rules: Partial<PolicyRules> = {
        ...(next(4) ? { wakeMode: WAKE_MODE_VALUES[next(3)] ?? "manual" } : {}),
        ...(next(3)
          ? {
              maxHopDepth: next(11),
              maxWorkflowMessages: next(200) + 1,
              burstPerMinute: next(120) + 1,
            }
          : {}),
        wakeRatePerMinute: next(2) ? null : next(600) + 1,
        paused: next(6) === 0,
        quietWindows: next(3)
          ? [{ startMinute: start, endMinute: (start + 30) % 1440 }]
          : [],
        maxApprovalTtlSeconds: 300 + next(604501),
        blockedActions: new Set(["a" + next(4)]),
        approvalRequiredActions: new Set(["b" + next(5)]),
      };
      const wire = {
        ...rules,
        blockedActions: [...(rules.blockedActions ?? [])],
        approvalRequiredActions: [...(rules.approvalRequiredActions ?? [])],
      };
      const v = versions.get(layerKey) ?? 0;
      const row = await f.tenant(async (tx) =>
        first(
          await tx`select outcome,version from private.set_policy_in_tx(${scope},${scope === "channel" ? f.conv : null},${scope === "participant" ? f.owner : null},${req},${v},${JSON.stringify(wire)}::text::jsonb)`,
        ),
      );
      expect(row).toEqual({ outcome: "ok", version: v + 1 });
      versions.set(layerKey, v + 1);
      layers.set(layerKey, { scope, rules });
      const resolved = meetPolicies(
        resolvePolicyLayers(
          [...layers]
            .filter(
              ([id, layer]) =>
                layer.scope !== "request" || ids.some((q) => q === id),
            )
            .map(([, layer]) => layer),
          isDm ? "dm" : "channel",
        ),
      );
      const sqlRules = await f.admin.begin(async (tx) => {
        await tx`select set_config('nech.workspace_id',${f.ws},true)`;
        return first(
          await tx`select wake_mode as "wakeMode",max_hop_depth as "maxHopDepth",max_workflow_messages as "maxWorkflowMessages",
 burst_per_minute as "burstPerMinute",wake_rate_per_minute as "wakeRatePerMinute",quiet_windows as "quietWindows",paused,
 blocked_actions as "blockedActions",approval_required_actions as "approvalRequiredActions",max_approval_ttl_seconds as "maxApprovalTtlSeconds"
 from private.resolve_effective_policy(${f.ws},${conv},${f.owner},${ids}::uuid[])`,
        );
      });
      expect(sqlRules).toEqual({
        ...resolved,
        blockedActions: [...resolved.blockedActions].sort(),
        approvalRequiredActions: [...resolved.approvalRequiredActions].sort(),
      });
    }
  }));

test("an eleven argument caller maps the default burst rejection after rollout", () =>
  fixture(async (f) => {
    const { principal } = await f.joinContact();
    for (let i = 0; i < 30; i++) await f.post(null, f.conv, [], principal);
    const result = await f.post(null, f.conv, [], principal).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(readPgErrorCode(result)).toBe("NB409");
    expect(mapPolicyBudgetError(result)).toEqual({
      _tag: "PolicyBudgetExceeded",
      cap: "burst",
      value: 31,
      limit: 30,
      reason: "burst 31 is above the limit 30",
    });
  }));

test("[control:b19-budget-race] two conversations contend for the last charge and all automatic transitions pay", () =>
  fixture(async (f) => {
    const bot = await member(f);
    const other = await dm(f, bot.participantId);
    const root = await f.post();
    await f.admin`insert into private.workflow_budgets(workspace_id,correlation_key,automatic_count,updated_at) values(${f.ws},${root.id},19,now())`;
    const start = Promise.withResolvers<void>(),
      ready = Promise.withResolvers<number>();
    const input = { blocks, correlationId: root.id };
    const loser = withRlsTransaction(f.db, bot, async (tx) => {
      const [row] = await tx.execute(sql`select pg_backend_pid() as pid`);
      if (typeof row?.pid !== "number") throw Error("no worker pid");
      ready.resolve(row.pid);
      await start.promise;
      return appendMessageInTx(tx, bot, {
        ...input,
        conversationId: other,
        idempotencyKey: key(),
      });
    });
    const winner = withRlsTransaction(f.db, bot, async (tx) => {
      const pid = await ready.promise;
      const result = await appendMessageInTx(tx, bot, {
        ...input,
        conversationId: f.conv,
        idempotencyKey: key(),
      });
      start.resolve();
      if (!result.ok) return result;
      const deadline = performance.now() + 1500;
      while (performance.now() < deadline) {
        const [barrier] = await tx.execute(
          sql`select exists(select 1 from pg_locks where pid=${pid} and locktype='transactionid' and not granted and pg_backend_pid()=any(pg_blocking_pids(pid))) waiting`,
        );
        if (barrier?.waiting === true) return result;
      }
      throw Error("workflow charge did not wait on the first transaction");
    });
    const [one, two] = await Promise.all([winner, loser]);
    expect(must(one).sequence).toBe(2n);
    const rejected = {
      ok: false,
      error: {
        _tag: "PolicyBudgetExceeded",
        cap: "workflow_budget",
        value: 21,
        limit: 20,
        reason: "workflow_budget 21 is above the limit 20",
      },
    } as const;
    expect(two).toEqual(rejected);
    expect(
      first(
        await f.admin`select automatic_count,(select count(*)::int from public.messages where workspace_id=${f.ws} and conversation_id=${other}) losing from private.workflow_budgets where workspace_id=${f.ws} and correlation_key=${root.id}`,
      ),
    ).toEqual({ automatic_count: 20, losing: 0 });
    const r = await request(f, f.conv, bot.participantId);
    const h = await handoff(f, f.conv, bot.participantId, root.id);
    const k = await ask(f, f.conv, bot.participantId);
    const ids = [r.messageId, h.originMessageId, k.messageId];
    await f.admin`insert into private.workflow_budgets(workspace_id,correlation_key,automatic_count,updated_at)
 select workspace_id,workflow_key,20,now() from public.messages where id=any(${ids}::uuid[])`;
    expect(
      await transitionRequest(f.db, bot, {
        requestId: r.request.id,
        action: "accept",
        idempotencyKey: key(),
        note: null,
        responseText: null,
        responseData: null,
        expiresInSeconds: null,
      }),
    ).toEqual(rejected);
    expect(
      await transitionHandoff(f.db, bot, {
        handoffId: h.handoff.id,
        action: "accept",
        idempotencyKey: key(),
        note: null,
        resultSummary: null,
      }),
    ).toEqual(rejected);
    expect(await answer(f, bot, k)).toEqual(rejected);
    expect(
      first(
        await f.admin`select count(*)::int n from public.messages where causation_id=any(${ids}::uuid[])`,
      ),
    ).toEqual({ n: 0 });
  }));

test("[control:b19-wake-target] reachable messages and transitions agree for every recipient", () =>
  fixture(async (f) => {
    const peer = await member(f, true);
    const observer = await member(f, true);
    await f.admin`update public.participants set capabilities='{}' where id=${observer.participantId}`;
    const pair = await dm(f, peer.participantId),
      group = await dm(f, peer.participantId, observer.participantId);
    const counts: Record<string, number> = {};
    for (const conv of [f.conv, pair, group]) {
      const participants =
        conv === pair
          ? [f.owner, peer.participantId]
          : [f.owner, peer.participantId, observer.participantId];
      const direct = conv !== f.conv;
      const send = async (
        actor: ParticipantPrincipal,
        root?: MessageId,
        cause?: MessageId,
        mention?: ParticipantId,
      ) =>
        must(
          await appendMessage(f.db, actor, {
            conversationId: conv,
            blocks,
            idempotencyKey: key(),
            threadRootMessageId: root,
            causationId: cause,
            mentionParticipantIds: mention ? [mention] : [],
          }),
        );
      const source = await send(peer);
      const other = conv === pair ? source : await send(observer);
      for (const root of [undefined, source.id]) {
        for (const cause of [undefined, source.id]) {
          for (const mention of [undefined, peer.participantId])
            await send(f.human, root, cause, mention);
          const regular = await request(
            f,
            conv,
            peer.participantId,
            root ?? null,
            cause ?? null,
          );
          for (const action of [
            "accept",
            "ask_input",
            "provide_input",
            "respond",
            "complete",
          ] as const) {
            const actor =
              action === "provide_input" || action === "complete"
                ? f.human
                : peer;
            const result = must(
              await transitionRequest(f.db, actor, {
                requestId: regular.request.id,
                action,
                idempotencyKey: key(),
                note:
                  action === "ask_input" || action === "provide_input"
                    ? "Clarify"
                    : null,
                responseText: action === "respond" ? "Complete" : null,
                responseData: null,
                expiresInSeconds: null,
              }),
            );
            expect(result._tag).toBe("Transitioned");
          }
          if (!direct)
            await request(f, conv, null, root ?? null, cause ?? null);
        }
      }
      if (conv !== pair) {
        await send(f.human, source.id, other.id, observer.participantId);
        const third = await request(
          f,
          conv,
          peer.participantId,
          other.id,
          other.id,
        );
        must(
          await transitionRequest(f.db, peer, {
            requestId: third.request.id,
            action: "decline",
            idempotencyKey: key(),
            note: "Unavailable",
            responseText: null,
            responseData: null,
            expiresInSeconds: null,
          }),
        );
      }
      const h = await handoff(f, conv, peer.participantId, source.id);
      for (const action of ["accept", "ask_clarification"] as const)
        must(
          await transitionHandoff(f.db, peer, {
            handoffId: h.handoff.id,
            action,
            idempotencyKey: key(),
            note: "Confirm",
            resultSummary: null,
          }),
        );
      const knowledge = await ask(f, conv, peer.participantId);
      expect(must(await answer(f, peer, knowledge))._tag).toBe("Answered");
      const cancelled = await ask(f, conv, peer.participantId);
      expect(
        must(await cancelKnowledgeRequest(f.db, f.human, cancelled.request.id))
          ._tag,
      ).toBe("Cancelled");
      const approval = await f.tenant(async (tx) =>
        first(
          await tx<
            { outcome: string; approval_id: string }[]
          >`select outcome,approval_id from private.request_approval_in_tx(
 ${conv},${peer.participantId},'publish','{}','44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a','Review','Publish',${randomUUID()})`,
        ),
      );
      expect(approval.outcome).toBe("ok");
      expect(
        await f.tenant(
          async (tx) =>
            first(
              await tx`select outcome from private.decide_approval_in_tx(${approval.approval_id},'approve',null,${randomUUID()})`,
            ),
          peer,
        ),
      ).toEqual({ outcome: "ok" });
      const rows = await f.admin.begin(async (tx) => {
        await tx`select set_config('nech.workspace_id',${f.ws},true)`;
        return tx<
          {
            kind: string;
            actor: string;
            recipient: string;
            mention: boolean;
            reply: boolean;
            root: boolean;
            pool: boolean;
            origin: boolean;
            target: boolean;
          }[]
        >`
 select m.kind,m.sender_participant_id actor,p.id recipient,
 exists(select 1 from public.message_mentions mm where mm.message_id=m.id and mm.mentioned_participant_id=p.id) mention,
 coalesce(parent.sender_participant_id=p.id,false) reply,coalesce(root.sender_participant_id=p.id,false) root,
 coalesce(r.claimable,false) pool,m.causation_id is null origin,
 private.message_wakes_participant(m.workspace_id,m.conversation_id,m.id,p.id) target
 from public.messages m cross join unnest(${participants}::uuid[]) p(id)
 left join public.messages parent on parent.id=m.causation_id left join public.messages root on root.id=m.thread_root_message_id
 left join public.requests r on r.id=m.request_id
 where m.workspace_id=${f.ws} and m.conversation_id=${conv} order by m.sequence,p.id`;
      });
      for (const row of rows) {
        const participant =
          row.recipient === f.owner || row.recipient === peer.participantId;
        const facts: WakeFacts = {
          direct,
          mentioned: row.mention,
          requestRole:
            participant && ["request", "event", "response"].includes(row.kind),
          handoffRole: participant && row.kind === "handoff",
          knowledgeRole: participant && row.kind.startsWith("knowledge_"),
          approvalRole: participant && row.kind.startsWith("approval_"),
          reply: row.reply,
          threadRoot: row.root,
        };
        expect(row.target, JSON.stringify(row)).toBe(
          row.actor !== row.recipient && isWakeTarget(facts),
        );
        const shape = row.pool
          ? "pool"
          : row.kind === "knowledge_request" && !row.origin
            ? "cancel"
            : row.kind === "handoff" && !row.origin
              ? "handoff_transition"
              : row.kind;
        counts[shape] = (counts[shape] ?? 0) + 1;
      }
    }
    expect(Object.values(counts).reduce((total, n) => total + n, 0)).toBe(372);
    expect(counts).toEqual({
      message: 84,
      request: 38,
      event: 134,
      response: 32,
      pool: 12,
      handoff: 8,
      handoff_transition: 16,
      knowledge_request: 16,
      knowledge_response: 8,
      cancel: 8,
      approval_request: 8,
      approval_response: 8,
    });
  }));
