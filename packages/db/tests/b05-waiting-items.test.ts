import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseParticipantId,
  parseWorkspaceId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  listHomeFactsInTx,
  listWaitingItemFacts,
  MAX_WAITING_ITEMS_PER_KIND,
  withRlsTransaction,
  type RlsDb,
} from "@nech/db";
import { selectWaitingItems } from "@nech/domain";
import postgres from "postgres";
import {
  ADMIN_URL,
  createTestHumanJwtVerifier,
  RUNTIME_URL,
  signHumanTestJwt,
} from "./test-env";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const HASH = "0".repeat(64);
const DAY = 86_400;

const APPROVAL_STATUSES = [
  "pending",
  "clarification_requested",
  "approved",
  "declined",
  "expired",
  "consumed",
  "cancelled",
] as const;
const REQUEST_STATES = [
  ["requested", null],
  ["accepted", null],
  ["needs_input", "requester"],
  ["needs_input", "assignee"],
  ["submitted", null],
  ["completed", null],
  ["declined", null],
  ["failed", null],
  ["cancelled", null],
  ["expired", null],
] as const;
const HANDOFF_STATUSES = [
  "open",
  "accepted",
  "needs_clarification",
  "returned",
  "completed",
  "declined",
  "cancelled",
] as const;
const KNOWLEDGE_STATUSES = [
  "open",
  "responded",
  "cancelled",
  "expired",
] as const;

describe("waiting item facts", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const person = () => must(parseParticipantId(randomUUID()));
  const ws = must(parseWorkspaceId(randomUUID()));
  const alice = person();
  const bob = person();
  const carol = person();
  const dave = person();
  const codex = person();
  const gone = person();
  const users = new Map(
    [alice, bob, carol, dave].map((id) => [id, randomUUID()] as const),
  );
  const general = randomUUID();
  const archived = randomUUID();
  const goneDm = randomUUID();
  const principals = new Map<string, ParticipantPrincipal>();
  const sequences = new Map<string, number>();
  let db: RlsDb;

  async function message(input: {
    readonly conversationId: string;
    readonly sender: string;
    readonly kind?: string;
    readonly approvalId?: string;
    readonly root?: string;
    readonly causation?: string;
    readonly at?: Date;
    readonly text?: string;
    readonly isDeleted?: boolean;
  }): Promise<string> {
    const id = randomUUID();
    const sequence = (sequences.get(input.conversationId) ?? 0) + 1;
    sequences.set(input.conversationId, sequence);
    await admin`insert into public.messages
      (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, kind, approval_id, correlation_id, thread_root_message_id, causation_id, posted_at, deleted_at, deleted_by_participant_id)
      values (${id}, ${ws}, ${input.conversationId}, ${input.sender}, ${sequence}, ${id}, ${HASH},
        ${admin.json(input.isDeleted ? [] : [{ type: "text", text: input.text ?? "text" }])}, ${input.kind ?? "message"}, ${input.approvalId ?? null},
        ${input.approvalId ?? null}, ${input.root ?? null}, ${input.causation ?? null}, ${input.at ?? new Date()},
        ${input.isDeleted ? new Date() : null}, ${input.isDeleted ? input.sender : null})`;
    return id;
  }

  async function approval(input: {
    readonly title: string;
    readonly status?: (typeof APPROVAL_STATUSES)[number];
    readonly asker?: string;
    readonly asked?: string;
    readonly conversationId?: string;
    readonly isDue?: boolean;
  }): Promise<string> {
    const id = randomUUID();
    const status = input.status ?? "pending";
    const isTerminal = [
      "declined",
      "expired",
      "consumed",
      "cancelled",
    ].includes(status);
    const createdAt = new Date(Date.now() - 3_600_000);
    const expiresAt = new Date(Date.now() + (input.isDue ? -1_000 : DAY * 1e3));
    const at = new Date(Date.now() - 1_800_000);
    await admin`insert into public.approvals
      (id, workspace_id, conversation_id, requester_participant_id, required_approver_participant_id, action, parameters, parameters_sha256,
       reason, consequences, status, expires_at, decided_at, consumed_at, terminal_at, consume_idempotency_key, create_idempotency_key, create_payload_hash, created_at)
      values (${id}, ${ws}, ${input.conversationId ?? general}, ${input.asker ?? bob}, ${input.asked ?? alice}, ${input.title},
        '{}'::jsonb, ${HASH}, 'Reason', 'Consequences', ${status}, ${expiresAt},
        ${status === "pending" ? null : at}, ${status === "consumed" ? at : null}, ${isTerminal ? at : null},
        ${status === "consumed" ? "used" : null}, ${id}, ${HASH}, ${createdAt})`;
    return id;
  }

  async function request(input: {
    readonly title: string;
    readonly status: string;
    readonly awaiting?: "requester" | "assignee" | null;
    readonly asker?: string;
    readonly asked?: string | null;
    readonly conversationId?: string;
    readonly isDue?: boolean;
    readonly leaseSeconds?: number;
    readonly isPool?: boolean;
  }): Promise<void> {
    const id = randomUUID();
    const isTerminal = [
      "completed",
      "declined",
      "failed",
      "cancelled",
      "expired",
    ].includes(input.status);
    const isPool =
      input.isPool === true ||
      input.asked === null ||
      input.leaseSeconds !== undefined;
    await admin`insert into public.requests
      (id, workspace_id, conversation_id, requester_participant_id, assignee_participant_id, title, body, input, requires_review, status, awaiting,
       correlation_id, expires_at, transition_count, create_idempotency_key, create_payload_hash, created_at, terminal_at, claimable, claim_lease_expires_at)
      values (${id}, ${ws}, ${input.conversationId ?? general}, ${input.asker ?? bob}, ${input.asked === undefined ? alice : input.asked},
        ${input.title}, 'Body', '{}'::jsonb, true, ${input.status}, ${input.awaiting ?? null}, ${id},
        ${new Date(Date.now() + (input.isDue ? -1_000 : DAY * 1e3))}, 0, ${id}, ${HASH}, ${new Date(Date.now() - 3_600_000)},
        ${isTerminal ? new Date() : null}, ${isPool}, ${input.leaseSeconds === undefined ? null : new Date(Date.now() + input.leaseSeconds * 1e3)})`;
  }

  async function handoff(input: {
    readonly title: string;
    readonly status: string;
    readonly asker?: string;
    readonly asked?: string;
    readonly conversationId?: string;
  }): Promise<void> {
    const id = randomUUID();
    const isClosed = ["completed", "declined", "cancelled"].includes(
      input.status,
    );
    await admin`insert into public.handoffs
      (id, workspace_id, conversation_id, sender_participant_id, recipient_participant_id, status, title, objective, summary, expected_result,
       decisions, constraints, open_questions, citations, idempotency_key, payload_hash, closed_at)
      values (${id}, ${ws}, ${input.conversationId ?? general}, ${input.asker ?? bob}, ${input.asked ?? alice}, ${input.status}, ${input.title},
        'Objective', 'Summary', 'Expected', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, ${id}, ${HASH}, ${isClosed ? new Date() : null})`;
  }

  async function question(input: {
    readonly title: string;
    readonly status?: string;
    readonly asker?: string;
    readonly asked?: string;
    readonly conversationId?: string;
    readonly isDue?: boolean;
  }): Promise<void> {
    const id = randomUUID();
    const status = input.status ?? "open";
    await admin`insert into public.knowledge_requests
      (id, workspace_id, conversation_id, requester_participant_id, recipient_participant_id, question, purpose, domains, status, expiry_trigger,
       correlation_id, expires_at, created_at, terminal_at, create_idempotency_key, create_payload_hash)
      values (${id}, ${ws}, ${input.conversationId ?? general}, ${input.asker ?? bob}, ${input.asked ?? alice}, ${input.title}, 'Purpose', '{}'::text[],
        ${status}, ${status === "expired" ? "sweep" : null}, ${id}, ${new Date(Date.now() + (input.isDue ? -1_000 : DAY * 1e3))},
        ${new Date(Date.now() - 3_600_000)}, ${status === "open" ? null : new Date()}, ${id}, ${HASH})`;
  }

  async function titles(
    participantId: string,
    prefix: string,
  ): Promise<readonly string[]> {
    const principal = principals.get(participantId);
    if (principal === undefined) throw new Error("no principal");
    const { facts } = must(await listWaitingItemFacts(db, principal));
    return selectWaitingItems(facts, {
      participantId: principal.participantId,
      observedAt: new Date(),
    })
      .map(({ title }) => title)
      .filter((title) => title.startsWith(prefix))
      .toSorted();
  }

  beforeAll(async () => {
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`b05-${ws.slice(0, 8)}`}, 'B05')`;
    for (const [id, name, role] of [
      [alice, "alice", "member"],
      [bob, "bob", "member"],
      [carol, "carol", "member"],
      [dave, "dave", "owner"],
    ] as const)
      await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
        values (${id}, ${ws}, 'human', ${role}, ${users.get(id) ?? null}, ${name}, ${name})`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id) values
      (${codex}, ${ws}, 'agent', 'member', 'Codex', 'codex', ${carol}),
      (${gone}, ${ws}, 'agent', 'member', 'Gone', 'gone', ${alice})`;
    await admin`insert into public.conversations (id, workspace_id, kind, archived_at, dm_pair_key) values
      (${general}, ${ws}, 'public_channel', null, null), (${archived}, ${ws}, 'private_channel', now(), null), (${goneDm}, ${ws}, 'dm', null, ${[alice, gone].toSorted().join(":")})`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${general}, ${ws}, 'general', 'General'), (${archived}, ${ws}, 'old', 'Old')`;
    for (const [conversationId, members] of [
      [general, [alice, bob, carol, codex]],
      [archived, [alice, bob]],
      [goneDm, [alice, gone]],
    ] as const)
      for (const member of members)
        await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
          values (${ws}, ${conversationId}, ${member}, 'member', 'authorised', 0)`;
    await admin`update public.participants set revoked_at = now() where id = ${gone}`;
    const lookup = createPgCredentialLookupStore(db);
    for (const [id, user] of users)
      principals.set(
        id,
        must(
          await authenticateHumanJwt(
            createTestHumanJwtVerifier(),
            lookup,
            await signHumanTestJwt(user),
            ws,
          ),
        ),
      );
  }, 60_000);

  afterAll(async () => {
    await db.close();
    await admin`delete from public.requests where workspace_id = ${ws}`;
    await admin.end({ timeout: 5 });
  });

  test("[control:b05-one-actor] for each state, exactly the person of the design table gets the item", async () => {
    for (const [way, asker, asked] of [
      ["to-alice", bob, alice],
      ["to-bob", alice, bob],
    ] as const) {
      await Promise.all([
        ...APPROVAL_STATUSES.map((status) =>
          approval({ title: `state.a.${status}.${way}`, status, asker, asked }),
        ),
        ...REQUEST_STATES.map(([status, awaiting]) =>
          request({
            title: `state.r.${status}.${awaiting}.${way}`,
            status,
            awaiting,
            asker,
            asked,
          }),
        ),
        ...HANDOFF_STATUSES.map((status) =>
          handoff({ title: `state.h.${status}.${way}`, status, asker, asked }),
        ),
        ...KNOWLEDGE_STATUSES.map((status) =>
          question({ title: `state.k.${status}.${way}`, status, asker, asked }),
        ),
      ]);
    }
    const asked = [
      "state.a.pending",
      "state.r.requested.null",
      "state.r.needs_input.assignee",
      "state.h.open",
      "state.k.open",
    ];
    const asker = [
      "state.a.clarification_requested",
      "state.r.submitted.null",
      "state.r.needs_input.requester",
      "state.h.needs_clarification",
      "state.h.returned",
    ];
    const [forAlice, forBob, forCarol, forDave] = await Promise.all(
      [alice, bob, carol, dave].map((id) => titles(id, "state.")),
    );
    expect(forAlice).toEqual(
      [
        ...asked.map((title) => `${title}.to-alice`),
        ...asker.map((title) => `${title}.to-bob`),
      ].toSorted(),
    );
    expect(forBob).toEqual(
      [
        ...asked.map((title) => `${title}.to-bob`),
        ...asker.map((title) => `${title}.to-alice`),
      ].toSorted(),
    );
    expect(forCarol).toEqual([]);
    expect(forDave).toEqual([]);
  }, 30_000);

  test("[control:b05-item-can-still-act] an item that nobody can finish now is not in Needs you", async () => {
    await Promise.all([
      approval({ title: "act.a.due", isDue: true }),
      approval({ title: "act.a.archived", conversationId: archived }),
      request({ title: "act.r.due", status: "requested", isDue: true }),
      request({
        title: "act.r.review.due",
        status: "submitted",
        asker: alice,
        asked: bob,
        isDue: true,
      }),
      request({
        title: "act.r.archived",
        status: "requested",
        conversationId: archived,
      }),
      request({ title: "act.r.pool", status: "requested", asked: null }),
      request({
        title: "act.r.lease.ended",
        status: "needs_input",
        awaiting: "assignee",
        leaseSeconds: -1,
      }),
      request({
        title: "act.r.lease.runs",
        status: "needs_input",
        awaiting: "assignee",
        leaseSeconds: 600,
      }),
      handoff({
        title: "act.h.archived",
        status: "open",
        conversationId: archived,
      }),
      handoff({
        title: "act.h.peer.gone",
        status: "open",
        asker: gone,
        conversationId: goneDm,
      }),
      question({ title: "act.k.due", isDue: true }),
      question({ title: "act.k.archived", conversationId: archived }),
      question({
        title: "act.k.peer.gone",
        asker: gone,
        conversationId: goneDm,
      }),
      request({
        title: "act.r.peer.gone",
        status: "requested",
        asker: gone,
        conversationId: goneDm,
      }),
    ]);
    expect(await titles(alice, "act.")).toEqual([
      "act.a.archived",
      "act.r.lease.runs",
      "act.r.peer.gone",
      "act.r.review.due",
    ]);
  });

  test("[control:b05-answered-question] an Approval comes back to its approver when the requester answers the question", async () => {
    const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
    const cases = {
      silent: async () => {},
      "other.thread": async () => {
        const root = await message({ conversationId: general, sender: alice });
        await message({ conversationId: general, sender: codex, root });
      },
      "in.thread": async (origin: string) => {
        await message({ conversationId: general, sender: codex, root: origin });
      },
      "to.the.question": async (_origin: string, asked: string) => {
        await message({
          conversationId: general,
          sender: codex,
          causation: asked,
        });
      },
      "to.the.request": async (origin: string) => {
        await message({
          conversationId: general,
          sender: codex,
          causation: origin,
        });
      },
      "in.the.question.thread": async (_origin: string, asked: string) => {
        await message({ conversationId: general, sender: codex, root: asked });
      },
      deleted: async (origin: string) => {
        await message({
          conversationId: general,
          sender: codex,
          root: origin,
          isDeleted: true,
        });
      },
      "by.somebody": async (origin: string) => {
        await message({ conversationId: general, sender: bob, root: origin });
      },
    } as const;
    for (const [title, answer] of Object.entries(cases)) {
      const id = await approval({
        title: `answer.${title}`,
        status: "clarification_requested",
        asker: codex,
      });
      const origin = await message({
        conversationId: general,
        sender: codex,
        kind: "approval_request",
        approvalId: id,
        at: minutesAgo(60),
      });
      await message({
        conversationId: general,
        sender: codex,
        root: origin,
        at: minutesAgo(45),
      });
      const asked = await message({
        conversationId: general,
        sender: alice,
        kind: "approval_response",
        approvalId: id,
        causation: origin,
        at: minutesAgo(30),
      });
      await answer(origin, asked);
    }
    expect(await titles(alice, "answer.")).toEqual([
      "answer.in.the.question.thread",
      "answer.in.thread",
      "answer.to.the.question",
      "answer.to.the.request",
    ]);
  });

  test("[control:b05-no-answer-possible-read] a question that nobody can answer gives the Approval back to its approver", async () => {
    const asked = { status: "clarification_requested" } as const;
    await approval({
      title: "stuck.archived",
      ...asked,
      conversationId: archived,
    });
    await approval({
      title: "stuck.gone",
      ...asked,
      asker: gone,
      conversationId: goneDm,
    });
    expect(await titles(alice, "stuck.")).toEqual([
      "stuck.archived",
      "stuck.gone",
    ]);
    expect(await titles(bob, "stuck.")).toEqual([]);
  });

  test("[control:b05-blocked-guest] a guest that an admin blocked counts as gone, as the server decides it", async () => {
    const guest = person();
    const contact = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle) values
      (${guest}, ${ws}, 'external_contact', 'contact', 'Guest', null)`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes, status, created_by_participant_id, hard_expires_at)
      values (${contact}, ${ws}, ${guest}, 'guest@example.test', array['messages:read']::text[], 'active', ${dave}, '2099-01-01')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${ws}, ${general}, ${guest}, 'member', 'authorised', 0)`;
    await approval({
      title: "guest.approval",
      status: "clarification_requested",
      asker: guest,
    });
    await request({
      title: "guest.answer",
      status: "needs_input",
      awaiting: "requester",
      asker: alice,
      asked: guest,
    });
    await request({
      title: "guest.question",
      status: "needs_input",
      awaiting: "requester",
      asker: guest,
    });
    const read = async () => {
      const principal = principals.get(alice);
      if (principal === undefined) throw new Error("no principal");
      const { facts } = must(await listWaitingItemFacts(db, principal));
      return facts
        .filter(({ title }) => title.startsWith("guest."))
        .map(({ title, goneSide }) => `${title} ${goneSide}`)
        .toSorted();
    };
    expect(await titles(alice, "guest.")).toEqual(["guest.answer"]);
    expect(await read()).toEqual([
      "guest.answer null",
      "guest.approval null",
      "guest.question null",
    ]);
    await admin`update public.contacts set status = 'blocked', blocked_at = now(), blocked_by_participant_id = ${dave} where id = ${contact}`;
    expect(await titles(alice, "guest.")).toEqual([
      "guest.answer",
      "guest.approval",
      "guest.question",
    ]);
    expect(await read()).toEqual([
      "guest.answer asked",
      "guest.approval asker",
      "guest.question asker",
    ]);
  });

  test("[control:b05-question-comes-back] a question to a side that left gives a Request and a Handoff back to the person who asked", async () => {
    await request({
      title: "back.request",
      status: "needs_input",
      awaiting: "requester",
      asker: gone,
    });
    await request({
      title: "back.claimed",
      status: "needs_input",
      awaiting: "requester",
      asker: gone,
      isPool: true,
    });
    await handoff({
      title: "back.handoff",
      status: "needs_clarification",
      asker: gone,
    });
    await handoff({
      title: "back.waits",
      status: "needs_clarification",
      asker: bob,
    });
    expect(await titles(alice, "back.")).toEqual([
      "back.handoff",
      "back.request",
    ]);
    expect(await titles(bob, "back.")).toEqual(["back.waits"]);
  });

  test("[control:b05-whole-answer] the answer is each Message of the requester after the question, and a cut answer says so", async () => {
    const ask = async (title: string, replies: readonly string[]) => {
      const id = await approval({
        title,
        status: "clarification_requested",
        asker: codex,
      });
      const common = { conversationId: general, approvalId: id } as const;
      const origin = await message({
        ...common,
        sender: codex,
        kind: "approval_request",
      });
      const asked = await message({
        ...common,
        sender: alice,
        kind: "approval_response",
        text: "Is the backup ready?",
      });
      for (const [index, text] of replies.entries())
        await message({
          conversationId: general,
          sender: codex,
          text,
          ...(index % 2 === 0
            ? { root: origin }
            : { root: origin, causation: asked }),
        });
    };
    await ask("whole.two", ["No, do not approve.", "[CI] The checks passed."]);
    await ask("whole.long", [`${"y".repeat(2_500)} the backup failed`]);
    await ask(
      "whole.many",
      ["1", "2", "3", "4", "5", "6"].map((n) => `Part ${n}`),
    );
    const principal = principals.get(alice);
    if (principal === undefined) throw new Error("no principal");
    const { facts } = must(await listWaitingItemFacts(db, principal));
    const talk = (title: string) => {
      const item = facts.find((fact) => fact.title === title);
      return [item?.answer, item?.isAnswerCut];
    };
    expect(talk("whole.two")).toEqual([
      "No, do not approve.\n\n[CI] The checks passed.",
      false,
    ]);
    expect(talk("whole.long")).toEqual(["y".repeat(2_000), true]);
    expect(talk("whole.many")).toEqual([
      ["1", "2", "3", "4", "5"].map((n) => `Part ${n}`).join("\n\n"),
      true,
    ]);
  });

  test("[control:b05-read-only] the read says that the Workspace is read-only exactly when the database refuses a write", async () => {
    const principal = principals.get(alice);
    if (principal === undefined) throw new Error("no principal");
    const isRefused = async () => {
      const [row] = await admin<{ readonly writable: boolean }[]>`
        select private.is_workspace_writable(w.id) and w.deletion_scheduled_at is null as writable
        from public.workspaces w where w.id = ${ws}`;
      return row?.writable === false;
    };
    const read = async () =>
      must(await listWaitingItemFacts(db, principal)).isReadOnly;
    const stored =
      await admin`select plan from public.billing_subscriptions where workspace_id = ${ws}`;
    expect(stored).toHaveLength(1);
    const seen: (readonly [string, boolean])[] = [];
    const past = new Date(Date.now() - 1_000);
    const future = new Date(Date.now() + 86_400_000);
    for (const [label, status, trialEndsAt, graceEndsAt] of [
      ["trial", "trialing", future, null],
      ["trial over", "trialing", past, null],
      ["late", "past_due", null, future],
      ["late, grace over", "past_due", null, past],
      ["ended", "canceled", null, null],
      ["active", "active", null, null],
    ] as const) {
      await admin`alter table public.billing_subscriptions disable trigger user`;
      await admin`update public.billing_subscriptions set plan = 'team', status = ${status}, trial_ends_at = ${trialEndsAt}, grace_ends_at = ${graceEndsAt}, canceled_at = ${status === "canceled" ? past : null}, expired_at = null where workspace_id = ${ws}`;
      await admin`alter table public.billing_subscriptions enable trigger user`;
      const isReadOnly = await read();
      expect(isReadOnly).toBe(await isRefused());
      seen.push([label, isReadOnly]);
    }
    expect(seen).toEqual([
      ["trial", false],
      ["trial over", true],
      ["late", false],
      ["late, grace over", true],
      ["ended", true],
      ["active", false],
    ]);
  });

  test("[control:b05-item-talk] the question, the answer and the counterpart that left come with the item, and the newest event gives its time", async () => {
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const id = await approval({
      title: "talk.approval",
      status: "clarification_requested",
      asker: codex,
    });
    const common = { conversationId: general, approvalId: id } as const;
    const origin = await message({
      ...common,
      sender: codex,
      kind: "approval_request",
      at: at(60),
    });
    await message({
      ...common,
      sender: alice,
      kind: "approval_response",
      text: "Is the backup ready?",
      at: at(30),
    });
    const answeredAt = at(10);
    await message({
      conversationId: general,
      sender: codex,
      root: origin,
      text: "Yes, from 09:00",
      at: answeredAt,
    });
    await request({
      title: "talk.request",
      status: "needs_input",
      awaiting: "requester",
      asker: alice,
      asked: gone,
    });
    const submittedAt = at(5);
    await request({
      title: "talk.submitted",
      status: "submitted",
      asker: alice,
      asked: bob,
    });
    await admin`update public.requests set updated_at = ${submittedAt} where workspace_id = ${ws} and title = 'talk.submitted'`;
    const principal = principals.get(alice);
    if (principal === undefined) throw new Error("no principal");
    const { facts } = must(await listWaitingItemFacts(db, principal));
    const talk = (title: string) => {
      const item = facts.find((fact) => fact.title === title);
      return [
        item?.question,
        item?.answer,
        item?.goneSide,
        item?.waitsSince.getTime(),
      ];
    };
    expect(talk("talk.approval")).toEqual([
      "Is the backup ready?",
      "Yes, from 09:00",
      null,
      answeredAt.getTime(),
    ]);
    expect(talk("talk.request").slice(0, 3)).toEqual([null, null, "asked"]);
    const { updated_at: storedAt } = (
      await admin`select updated_at from public.requests where workspace_id = ${ws} and title = 'talk.submitted'`
    )[0] ?? { updated_at: null };
    expect(talk("talk.submitted")).toEqual([
      null,
      null,
      null,
      storedAt instanceof Date ? storedAt.getTime() : null,
    ]);
  });

  test("[control:b05-item-limit] one read has at most 500 items of a kind, the newest ones, and says that there are more", async () => {
    await admin`insert into public.knowledge_requests
      (workspace_id, conversation_id, requester_participant_id, recipient_participant_id, question, purpose, domains, correlation_id, expires_at, created_at, create_idempotency_key, create_payload_hash)
      select ${ws}, ${general}, ${alice}, ${carol}, 'limit.' || n, 'Purpose', '{}'::text[], gen_random_uuid(), now() + interval '1 day', now() - n * interval '1 second', 'limit' || n, ${HASH}
      from generate_series(1, 501) n`;
    const principal = principals.get(carol);
    if (principal === undefined) throw new Error("no principal");
    const { facts, hasMoreItems } = must(
      await listWaitingItemFacts(db, principal),
    );
    expect(hasMoreItems).toBe(true);
    expect(facts).toHaveLength(MAX_WAITING_ITEMS_PER_KIND);
    expect(facts[0]?.title).toBe("limit.1");
    expect(facts.at(-1)?.title).toBe("limit.500");
  }, 20_000);

  test("[control:b05-read-calls] the items add the same 7 statements to the read of Home, for a few items and for 500", async () => {
    const readHome = async (participantId: string, includeWaiting: boolean) => {
      const principal = principals.get(participantId);
      if (principal === undefined) throw new Error("no principal");
      let statements = 0;
      const { items } = must(
        await withRlsTransaction(db, principal, (tx) =>
          listHomeFactsInTx(
            new Proxy(tx, {
              get: (target, name) => {
                if (name === "execute") statements += 1;
                const value: unknown = Reflect.get(target, name);
                return typeof value === "function" ? value.bind(target) : value;
              },
            }),
            principal,
            { audience: "mine", includeWaiting, includeHeld: false },
          ),
        ),
      );
      return { statements, items: items.facts.length };
    };
    const few = await readHome(alice, true);
    const many = await readHome(carol, true);
    const none = await readHome(alice, false);
    expect(few.items).toBeGreaterThan(0);
    expect(few.items).toBeLessThan(100);
    expect(many.items).toBe(MAX_WAITING_ITEMS_PER_KIND);
    expect(many.statements).toBe(few.statements);
    expect(few.statements - none.statements).toBe(7);
  }, 20_000);

  test("[control:b05-item-access] a person who left the Conversation loses its items at once", async () => {
    await handoff({
      title: "left.h.before",
      status: "open",
      asked: bob,
      asker: alice,
    });
    expect(await titles(bob, "left.")).toEqual(["left.h.before"]);
    await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
      where conversation_id = ${general} and participant_id = ${bob}`;
    expect(await titles(bob, "left.")).toEqual([]);
    await admin`update public.conversation_members set revoked_at = null, removal_reason = null
      where conversation_id = ${general} and participant_id = ${bob}`;
  });

  test("[control:b05-item-facts] an item has the names, the Conversation and the first Message from stored rows", async () => {
    const id = await approval({
      title: "deploy.production",
      asker: codex,
      status: "clarification_requested",
    });
    const origin = await message({
      conversationId: general,
      sender: codex,
      kind: "approval_request",
      approvalId: id,
    });
    const principal = principals.get(alice);
    if (principal === undefined) throw new Error("no principal");
    const { facts, hasMoreItems } = must(
      await listWaitingItemFacts(db, principal),
    );
    expect(hasMoreItems).toBe(false);
    expect(
      facts.filter(({ title }) => title === "deploy.production"),
    ).toMatchObject([
      {
        itemId: id,
        kind: "approval",
        status: "clarification_requested",
        turn: "asker",
        title: "deploy.production",
        about: "Consequences",
        originMessageId: origin,
        goneSide: null,
        isClaimed: false,
        isAnswerCut: false,
        asker: {
          participantId: codex,
          displayName: "Codex",
          kind: "agent",
          ownerDisplayName: "carol",
        },
        asked: { participantId: alice, displayName: "alice", kind: "human" },
        conversation: { channelSlug: "general", archived: false },
      },
    ]);
  });

  test("a long question has a short title that ends at a word", async () => {
    await question({ title: `short ${"supplier ".repeat(30)}` });
    expect(await titles(alice, "short ")).toEqual([
      `short ${"supplier ".repeat(12).trim()}…`,
    ]);
  });
});
