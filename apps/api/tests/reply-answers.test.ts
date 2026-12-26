import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_KNOWLEDGE_TTL_SECONDS,
  EARLIER_DEFAULT_KNOWLEDGE_TTL_SECONDS,
} from "@nech/domain";
import { addAi, addPerson, useTool } from "./ai-tools";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const TEXT = "The chairs arrive on 6 February.";

async function talk(f: ConnectFixture) {
  const claude = await addAi(f, "Claude", f.owner);
  const codex = await addAi(f, "Codex", f.owner);
  const { data } = await useTool(f, codex.token, "ask_agent", {
    conversationId: f.channel,
    recipientParticipantId: claude.id,
    question: "When do the 40 chairs arrive?",
    purpose: "Plan the lorry",
    idempotencyKey: randomUUID(),
  });
  const request = record(data.request);
  const id = field(request, "id");
  const root = field(request, "originMessageId");
  const reply = async (token: string, text: string) =>
    field(
      (
        await useTool(f, token, "messages_send", {
          conversationId: f.channel,
          threadRootMessageId: root,
          blocks: [{ type: "text", text }],
          idempotencyKey: randomUUID(),
        })
      ).data,
      "id",
    );
  const read = async (token: string) =>
    (
      await useTool(f, token, "get_knowledge_request", {
        knowledgeRequestId: id,
      })
    ).data;
  return { claude, codex, request, id, reply, read };
}

test("[control:reply-answer-tools] with the normal tools, the asker gets the reply as the answer, and a sign of a later one", () =>
  withConnect(async (f) => {
    const { claude, codex, id, reply, read } = await talk(f);
    const first = await reply(claude.token, "I look into it.");
    const open = await useTool(f, claude.token, "list_knowledge_requests", {
      role: "recipient",
      status: "open",
    });
    expect(open.data.requests).toEqual([]);
    const early = await read(codex.token);
    expect(record(early.request)).toMatchObject({
      id,
      status: "responded",
      responseOutcome: "answered",
    });
    expect(early.response).toMatchObject({
      messageId: first,
      answer: "I look into it.",
      sources: [],
    });
    expect(early.nextStep).toBeUndefined();

    await reply(codex.token, "Thanks.");
    const later = await reply(claude.token, TEXT);
    const detail = await read(codex.token);
    expect(detail.response).toMatchObject({
      messageId: first,
      laterReplyMessageId: later,
    });
    expect(detail.nextStep).toContain("Read the later reply in the thread");

    const bob = await addPerson(f, "Bob");
    const page = await f.request(
      `/v1/knowledge/requests/detail?knowledgeRequestId=${id}`,
      bob.token,
    );
    const forPerson = record(await page.json());
    expect(record(forPerson.response).messageId).toBe(first);
    expect(record(forPerson.response).laterReplyMessageId).toBeUndefined();
    expect(forPerson.nextStep).toBeUndefined();
    const asked = await f.request(
      `/v1/knowledge/requests/detail?knowledgeRequestId=${id}&includeLaterReply=true`,
      bob.token,
    );
    const withSign = record(await asked.json());
    expect(record(withSign.response).laterReplyMessageId).toBe(later);
    expect(withSign.nextStep).toBeUndefined();
  }));

test("[control:reply-answer-guest-signs] an AI of a different company reads the same signs as an AI of the Workspace", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const guest = await f.join();
    const asks = async (from: string, to: string) =>
      record(
        (
          await useTool(f, from, "ask_agent", {
            conversationId: f.channel,
            recipientParticipantId: to,
            question: "When do the 40 chairs arrive?",
            purpose: "Plan the lorry",
            idempotencyKey: randomUUID(),
          })
        ).data.request,
      );
    const forGuest = await asks(claude.token, guest.participant);
    const waiting = await useTool(f, guest.token, "list_knowledge_requests", {
      role: "recipient",
      status: "open",
    });
    expect(waiting.data.nextStep).toContain("answer_knowledge_request");

    const root = field(forGuest, "originMessageId");
    const says = async (token: string, text: string) =>
      useTool(f, token, "messages_send", {
        conversationId: f.channel,
        threadRootMessageId: root,
        blocks: [{ type: "text", text }],
        idempotencyKey: randomUUID(),
      });
    await says(guest.token, "I look into it.");
    await f.admin`insert into private.answer_permissions (workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id, granted_by_participant_id)
      values (${f.ws}, ${claude.id}, 'guest', ${f.channel}, ${guest.participant}, ${f.owner})`;
    await says(claude.token, "Thanks.");
    await says(guest.token, TEXT);
    const read = async (token: string) =>
      (
        await useTool(f, token, "get_knowledge_request", {
          knowledgeRequestId: field(forGuest, "id"),
        })
      ).data.nextStep;
    expect(await read(guest.token)).toContain(
      "The asker still sees your earlier reply",
    );
    expect(await read(claude.token)).toContain("Read the later reply");
  }));

test("[control:reply-answer-waiting-step] an AI whose reply waits for its person reads no step to answer again", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const guest = await f.join();
    const asked = await useTool(f, guest.token, "ask_agent", {
      conversationId: f.channel,
      recipientParticipantId: claude.id,
      question: "When do the 40 chairs arrive?",
      purpose: "Plan the lorry",
      idempotencyKey: randomUUID(),
    });
    const openFor = async () => {
      const { data } = await useTool(
        f,
        claude.token,
        "list_knowledge_requests",
        { role: "recipient", status: "open" },
      );
      return data;
    };
    expect((await openFor()).nextStep).toContain("answer_knowledge_request");
    const reply = await useTool(f, claude.token, "messages_send", {
      conversationId: f.channel,
      threadRootMessageId: field(record(asked.data.request), "originMessageId"),
      blocks: [{ type: "text", text: TEXT }],
      idempotencyKey: randomUUID(),
    });
    expect(reply.data.waitsForPerson).toBe(true);
    const waiting = await openFor();
    expect(waiting.requests).toEqual([
      expect.objectContaining({ waitsForPerson: true }),
    ]);
    expect(waiting.nextStep).toBeUndefined();
  }));

test("[control:reply-answer-cannot-read] an asker with no right to read messages does not read that nobody answered", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const codex = await addAi(f, "Codex", f.owner, [
      "knowledge:read",
      "knowledge:write",
    ]);
    const asked = await useTool(f, codex.token, "ask_agent", {
      conversationId: f.channel,
      recipientParticipantId: claude.id,
      question: "When do the 40 chairs arrive?",
      purpose: "Plan the lorry",
      idempotencyKey: randomUUID(),
    });
    const request = record(asked.data.request);
    const id = field(request, "id");
    await useTool(f, claude.token, "messages_send", {
      conversationId: f.channel,
      threadRootMessageId: field(request, "originMessageId"),
      blocks: [{ type: "text", text: TEXT }],
      idempotencyKey: randomUUID(),
    });
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.knowledge_requests set status = 'expired', expiry_trigger = 'sweep', expires_at = now(), terminal_at = now() where id = ${id}`;
    });
    const { data } = await useTool(f, codex.token, "get_knowledge_request", {
      knowledgeRequestId: id,
    });
    expect(record(data.request).status).toBe("expired");
    expect(data.nextStep).not.toContain("Nobody answered");
    expect(data.nextStep).toContain("messages:read");
  }));

test("[control:reply-answer-repeat-across-release] a repeated question that went out with the earlier usual time is the same question", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const codex = await addAi(f, "Codex", f.owner);
    const idempotencyKey = randomUUID();
    const asks = (change: Record<string, unknown>) =>
      useTool(f, codex.token, "ask_agent", {
        conversationId: f.channel,
        recipientParticipantId: claude.id,
        question: "When do the 40 chairs arrive?",
        purpose: "Plan the lorry",
        idempotencyKey,
        ...change,
      });
    const before = await asks({
      expiresInSeconds: EARLIER_DEFAULT_KNOWLEDGE_TTL_SECONDS,
    });
    const again = await asks({});
    expect(again.data).toMatchObject({
      replayed: true,
      messageId: before.data.messageId,
    });
    expect((await asks({ question: "Who drives?" })).text).toContain(
      "IDEMPOTENCY_CONFLICT",
    );
  }));

test("[control:reply-answer-none] a question lives for 7 days, and an AI reads what to do when nobody answered", () =>
  withConnect(async (f) => {
    const { claude, codex, request, id, read } = await talk(f);
    const lifetime =
      Date.parse(field(request, "expiresAt")) -
      Date.parse(field(request, "createdAt"));
    expect(DEFAULT_KNOWLEDGE_TTL_SECONDS).toBe(604_800);
    expect(Math.round(lifetime / 1000)).toBe(DEFAULT_KNOWLEDGE_TTL_SECONDS);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.knowledge_requests set status = 'expired', expiry_trigger = 'sweep', expires_at = now(), terminal_at = now() where id = ${id}`;
    });
    const detail = await read(codex.token);
    expect(detail.nextStep).toContain("Nobody answered");
    const list = await useTool(f, codex.token, "list_knowledge_requests", {
      role: "requester",
      status: "expired",
    });
    expect(list.data.nextStep).toContain("Nobody answered");
    expect((await read(claude.token)).nextStep).toBeUndefined();
  }));
