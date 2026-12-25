import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseConversationId,
  parseParticipantId,
  parseWorkspaceId,
  type ConversationId,
  type ParticipantId,
  type ParticipantPrincipal,
} from "@nech/auth";
import { createPgCredentialLookupStore, type RlsDb } from "@nech/db";
import type { Sql } from "postgres";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

export function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const HASH = "0".repeat(64);
export const MINUTE = 60_000;
export const LEASE_TOKEN = 1;
const ENDED: readonly string[] = [
  "completed",
  "declined",
  "failed",
  "cancelled",
  "expired",
];

export interface NewItem {
  readonly title: string;
  readonly status: string;
  readonly chat: string;
  readonly starter: string;
  readonly holder: string | null;
  readonly awaiting?: "requester" | "assignee" | null;
  readonly changedAt?: Date;
  readonly expiresAt?: Date;
  readonly isPool?: boolean;
  readonly leaseExpiresAt?: Date | undefined;
  readonly needs?: readonly string[];
  readonly requiresReview?: boolean;
  readonly origin?: string;
  readonly lastStep?: { readonly action: string; readonly text: string | null };
}

export async function buildWorkWorld(
  admin: Sql,
  db: RlsDb,
  plan: {
    readonly people: readonly (readonly [string, "member" | "owner"])[];
    readonly ais: readonly (readonly [string, owner: string])[];
    readonly chats: readonly (readonly [
      string,
      "public_channel" | "private_channel" | "dm",
      readonly string[],
    ])[];
  },
) {
  const ws = must(parseWorkspaceId(randomUUID()));
  const participants = new Map<string, ParticipantId>();
  const conversations = new Map<string, ConversationId>();
  const principals = new Map<ParticipantId, ParticipantPrincipal>();
  const sequences = new Map<string, number>();
  const find = <T>(known: ReadonlyMap<string, T>, name: string): T => {
    const found = known.get(name);
    if (found === undefined) throw new Error(`no ${name}`);
    return found;
  };
  const person = (name: string) => find(participants, name);
  const chat = (name: string) => find(conversations, name);

  await admin`insert into public.workspaces ${admin({ id: ws, slug: `work-${ws.slice(0, 8)}`, name: "Work" })}`;
  const users = new Map<string, string>();
  for (const [name, role] of plan.people) {
    const id = must(parseParticipantId(randomUUID()));
    participants.set(name, id);
    const userId = randomUUID();
    users.set(name, userId);
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind: "human", role, user_id: userId, display_name: name, handle: name, capabilities: ["sql"] })}`;
  }
  for (const [name, owner] of plan.ais) {
    const id = must(parseParticipantId(randomUUID()));
    participants.set(name, id);
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind: "agent", role: "member", display_name: name, handle: name, owner_participant_id: person(owner), capabilities: ["sql"] })}`;
  }
  const addMember = (chatName: string, name: string) =>
    admin`insert into public.conversation_members ${admin({ workspace_id: ws, conversation_id: chat(chatName), participant_id: person(name), role: "member", history_mode: "authorised", history_floor_sequence: 0 })}`;
  for (const [name, kind, members] of plan.chats) {
    const id = must(parseConversationId(randomUUID()));
    conversations.set(name, id);
    const pair =
      kind === "dm" ? members.map(person).toSorted().join(":") : null;
    await admin`insert into public.conversations ${admin({ id, workspace_id: ws, kind, dm_pair_key: pair })}`;
    if (kind !== "dm")
      await admin`insert into public.channels ${admin({ conversation_id: id, workspace_id: ws, slug: name, name })}`;
    for (const member of members) await addMember(name, member);
  }
  const lookup = createPgCredentialLookupStore(db);
  for (const [name, userId] of users)
    principals.set(
      person(name),
      must(
        await authenticateHumanJwt(
          createTestHumanJwtVerifier(),
          lookup,
          await signHumanTestJwt(userId),
          ws,
        ),
      ),
    );

  async function say(
    chatName: string,
    root: string | null = null,
  ): Promise<string> {
    const id = randomUUID();
    const sequence = (sequences.get(chatName) ?? 0) + 1;
    sequences.set(chatName, sequence);
    await admin`insert into public.messages ${admin({
      id,
      workspace_id: ws,
      conversation_id: chat(chatName),
      sender_participant_id: person(plan.people[0]?.[0] ?? ""),
      sequence,
      idempotency_key: id,
      payload_hash: HASH,
      blocks: admin.json([{ type: "text", text: "About work" }]),
      thread_root_message_id: root,
    })}`;
    await admin`update public.conversations set last_sequence = greatest(last_sequence, ${sequence}) where id = ${chat(chatName)}`;
    return id;
  }

  async function addTransition(
    requestId: string,
    item: Pick<NewItem, "chat" | "starter" | "origin">,
    change: {
      readonly seq: number;
      readonly action: string;
      readonly from: string | null;
      readonly to: string;
      readonly at: Date;
      readonly awaitingAfter?: string | null;
      readonly note?: string | null;
      readonly responseId?: string | null;
    },
  ): Promise<void> {
    await admin`insert into public.request_transitions ${admin({
      workspace_id: ws,
      conversation_id: chat(item.chat),
      request_id: requestId,
      seq: change.seq,
      action: change.action,
      from_status: change.from,
      to_status: change.to,
      actor_kind: "participant",
      actor_participant_id: person(item.starter),
      message_id: item.origin ?? (await say(item.chat)),
      occurred_at: change.at,
      awaiting_after: change.awaitingAfter ?? null,
      note: change.note ?? null,
      response_id: change.responseId ?? null,
    })}`;
  }

  async function addResponse(
    requestId: string,
    item: Pick<NewItem, "chat" | "starter" | "holder">,
    attempt: number,
    text: string,
  ): Promise<string> {
    const id = randomUUID();
    await admin`insert into public.request_responses ${admin({
      id,
      workspace_id: ws,
      conversation_id: chat(item.chat),
      request_id: requestId,
      responder_participant_id: person(item.holder ?? item.starter),
      attempt,
      text,
    })}`;
    return id;
  }

  async function addRequest(item: NewItem): Promise<string> {
    const id = randomUUID();
    const changedAt = item.changedAt ?? new Date();
    const createdAt = new Date(changedAt.getTime() - 600 * MINUTE);
    await admin`insert into public.requests ${admin({
      id,
      workspace_id: ws,
      conversation_id: chat(item.chat),
      requester_participant_id: person(item.starter),
      assignee_participant_id:
        item.holder === null ? null : person(item.holder),
      title: item.title,
      body: "Body",
      requires_review: item.requiresReview ?? true,
      status: item.status,
      awaiting: item.awaiting ?? null,
      correlation_id: id,
      expires_at: item.expiresAt ?? new Date(Date.now() + 60 * MINUTE),
      transition_count: 1,
      create_idempotency_key: id,
      create_payload_hash: HASH,
      created_at: createdAt,
      updated_at: changedAt,
      terminal_at: ENDED.includes(item.status) ? changedAt : null,
      claimable: item.isPool === true,
      required_capabilities: [...(item.needs ?? [])],
      claim_lease_token:
        item.isPool === true && item.holder !== null ? LEASE_TOKEN : 0,
      claim_lease_expires_at: item.leaseExpiresAt ?? null,
    })}`;
    const origin = item.origin ?? (await say(item.chat));
    await addTransition(
      id,
      { ...item, origin },
      {
        seq: 0,
        action: "create",
        from: null,
        to: "requested",
        at: createdAt,
      },
    );
    const { action, text } = item.lastStep ?? { action: "accept", text: null };
    const responseId =
      action === "respond" && text !== null
        ? await addResponse(id, item, 1, text)
        : null;
    await addTransition(
      id,
      { chat: item.chat, starter: item.starter },
      {
        seq: 1,
        action,
        from: action === "accept" ? "requested" : "accepted",
        to: action === "accept" ? "accepted" : item.status,
        at: changedAt,
        awaitingAfter: action === "accept" ? null : (item.awaiting ?? null),
        note: action === "respond" ? null : text,
        responseId,
      },
    );
    return id;
  }

  async function addHandoff(
    item: NewItem & { readonly holder: string },
  ): Promise<string> {
    const id = randomUUID();
    const changedAt = item.changedAt ?? new Date();
    const origin = item.origin ?? (await say(item.chat));
    await admin`insert into public.handoffs ${admin({
      id,
      workspace_id: ws,
      conversation_id: chat(item.chat),
      sender_participant_id: person(item.starter),
      recipient_participant_id: person(item.holder),
      status: item.status,
      title: item.title,
      objective: "Objective",
      summary: "Summary",
      expected_result: "Result",
      idempotency_key: id,
      payload_hash: HASH,
      origin_message_id: origin,
      latest_message_id: origin,
      created_at: new Date(changedAt.getTime() - 600 * MINUTE),
      updated_at: changedAt,
      closed_at: ENDED.includes(item.status) ? changedAt : null,
      result_summary:
        item.lastStep?.action === "return_result" ? item.lastStep.text : null,
    })}`;
    if (item.lastStep !== undefined)
      await admin`insert into public.handoff_transitions ${admin({
        workspace_id: ws,
        conversation_id: chat(item.chat),
        handoff_id: id,
        actor_participant_id: person(item.holder),
        action: item.lastStep.action,
        from_status: "accepted",
        to_status: item.status,
        note:
          item.lastStep.action === "return_result" ? null : item.lastStep.text,
        message_id: origin,
        idempotency_key: randomUUID(),
        payload_hash: HASH,
      })}`;
    return id;
  }

  return {
    ws,
    person,
    chat,
    principalOf: (name: string) => {
      const principal = principals.get(person(name));
      if (principal === undefined) throw new Error(`no principal of ${name}`);
      return principal;
    },
    userOf: (name: string) => find(users, name),
    say,
    addMember,
    addTransition,
    addResponse,
    addRequest,
    addHandoff,
    endEachItem: async () => {
      await admin`update public.requests set status = 'cancelled', awaiting = null, claim_lease_expires_at = null, terminal_at = now()
        where workspace_id = ${ws} and terminal_at is null`;
    },
  };
}
export type WorkWorld = Awaited<ReturnType<typeof buildWorkWorld>>;
