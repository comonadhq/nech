import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { A2A_ERRORS } from "@nech/protocols";
import { addAi, addPerson, useTool } from "./ai-tools";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const SECRET = "She is away from 4 to 9 January.";

const ask = async (
  f: ConnectFixture,
  token: string,
  recipientParticipantId: string,
) => {
  const { data } = await useTool(f, token, "ask_agent", {
    conversationId: f.channel,
    recipientParticipantId,
    question: "When is Ada away?",
    purpose: "Plan the visit",
    idempotencyKey: randomUUID(),
  });
  return field(record(data.request), "id");
};

const answerWith = (
  f: ConnectFixture,
  token: string,
  knowledgeRequestId: string,
) =>
  useTool(f, token, "answer_knowledge_request", {
    knowledgeRequestId,
    outcome: "answered",
    answer: SECRET,
    idempotencyKey: randomUUID(),
  });

const PENDING = "/v1/knowledge/pending-answers";
const PERMISSIONS = "/v1/knowledge/answer-permissions";

async function listItems(f: ConnectFixture, path: string, token = f.human) {
  const response = await f.request(path, token);
  expect(response.status).toBe(200);
  const { items } = record(await response.json());
  if (!Array.isArray(items)) throw new Error("expected items");
  return items.map((item) => record(item));
}

const decide = (
  f: ConnectFixture,
  item: Record<string, unknown>,
  body: Record<string, unknown>,
  token = f.human,
) =>
  f.request(`${PENDING}/decide`, token, "POST", {
    pendingAnswerId: item.id,
    seenKey: item.seenKey,
    decision: "send",
    idempotencyKey: randomUUID(),
    ...body,
  });

test("[control:pending-answer-tools] an AI with only the tools of Nech cannot tell a guest anything before its person says yes", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const visitor = await f.join();
    const question = await ask(f, visitor.token, claude.id);

    const answered = await answerWith(f, claude.token, question);
    expect(answered.data).toMatchObject({
      status: "open",
      messageId: null,
      responseId: null,
      waitsForPerson: true,
    });
    expect(answered.data.nextStep).toContain("Library, then Knowledge");
    expect(answered.data.nextStep).toContain("Do not send it again");
    const again = await useTool(f, claude.token, "messages_send", {
      conversationId: f.channel,
      blocks: [{ type: "text", text: SECRET }],
      mentionParticipantIds: [visitor.participant],
      idempotencyKey: randomUUID(),
    });
    expect(again.isError).toBe(true);
    expect(again.text).toContain("already wait for your person");

    const seen = await useTool(f, visitor.token, "get_knowledge_request", {
      knowledgeRequestId: question,
    });
    expect(seen.data).toMatchObject({
      request: { status: "open", waitsForPerson: true },
      response: null,
    });
    const history = await useTool(f, visitor.token, "messages_list", {
      conversationId: f.channel,
    });
    expect(history.isError).toBe(false);
    expect(history.text).not.toContain(SECRET);

    const [item] = await listItems(f, PENDING);
    if (item === undefined) throw new Error("expected a waiting answer");
    expect(item).toMatchObject({
      knowledgeRequestId: question,
      agent: { displayName: "Claude", ownerDisplayName: "Ada" },
      asker: { side: "outside", kind: "external_contact" },
      question: "When is Ada away?",
      answer: SECRET,
      readers: [{ participantId: visitor.participant, side: "outside" }],
      mayPermitWorkspace: false,
    });
    const sent = await decide(f, item, {});
    expect(sent.status).toBe(200);
    expect(record(await sent.json()).status).toBe("sent");
    const after = await useTool(f, visitor.token, "get_knowledge_request", {
      knowledgeRequestId: question,
    });
    expect(after.data).toMatchObject({
      request: { status: "responded" },
      response: { answer: SECRET, personDecision: { decision: "sent" } },
    });
    expect(record(after.data.request).waitsForPerson).toBeUndefined();
  }));

test("[control:pending-message-tools] an AI with only the tools of Nech replies to a guest, and its person sends the message", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const visitor = await f.join();
    const question = await useTool(f, visitor.token, "messages_send", {
      conversationId: f.channel,
      blocks: [{ type: "text", text: "When is Ada away?" }],
      idempotencyKey: randomUUID(),
    });
    const reply = {
      conversationId: f.channel,
      blocks: [{ type: "text", text: SECRET }],
      causationId: field(question.data, "id"),
      idempotencyKey: randomUUID(),
    };
    const waits = await useTool(f, claude.token, "messages_send", reply);
    expect(waits.isError).toBe(false);
    expect(waits.data).toMatchObject({
      id: null,
      sequence: null,
      postedAt: null,
      waitsForPerson: true,
      nextStep: expect.stringContaining("Do not send it again"),
    });
    const newer = await useTool(f, claude.token, "messages_send", {
      ...reply,
      blocks: [{ type: "text", text: "She is away until 12 January." }],
      idempotencyKey: randomUUID(),
    });
    expect(newer.data).toMatchObject({
      waitsForPerson: true,
      nextStep: expect.stringContaining("tell your person what changed"),
    });
    const read = () =>
      useTool(f, visitor.token, "messages_list", { conversationId: f.channel });
    expect((await read()).text).not.toContain("away until");
    expect((await read()).text).not.toContain(SECRET);

    expect(await listItems(f, PENDING)).toEqual([]);
    const response = await f.request(
      `${PENDING}?includeMessages=true`,
      f.human,
    );
    const { messages } = record(await response.json());
    if (!Array.isArray(messages)) throw new Error("expected messages");
    expect(messages).toHaveLength(1);
    const item = record(messages[0]);
    expect(item).toMatchObject({
      agent: { displayName: "Claude", ownerDisplayName: "Ada" },
      asker: { side: "outside", kind: "external_contact" },
      reason: "answers",
      askerText: "When is Ada away?",
      answer: SECRET,
      newerTextAt: expect.any(String),
      readers: [{ participantId: visitor.participant, side: "outside" }],
    });
    const sent = await decide(f, item, { answer: "Ask her on Monday." });
    expect(record(await sent.json())).toMatchObject({
      knowledgeRequestId: null,
      status: "changed",
      messageId: expect.any(String),
    });
    expect((await read()).text).toContain("Ask her on Monday.");
    const repeated = await useTool(f, claude.token, "messages_send", reply);
    expect(repeated.data).toMatchObject({
      id: expect.any(String),
      replayed: true,
      nextStep: expect.stringContaining("sent a different text"),
    });
  }));

test("[control:held-extras-door] the list gives the label, the mentions and the place only to a page that asks for them", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const bob = await addPerson(f, "Bob");
    const visitor = await f.join();
    const asked = await useTool(f, visitor.token, "messages_send", {
      conversationId: f.channel,
      blocks: [{ type: "text", text: "When is Ada away?" }],
      idempotencyKey: randomUUID(),
    });
    await useTool(f, claude.token, "messages_send", {
      conversationId: f.channel,
      blocks: [{ type: "text", text: SECRET }],
      threadRootMessageId: field(asked.data, "id"),
      broadcastToChannel: true,
      senderHarness: "claude-code",
      mentionParticipantIds: [bob.id],
      idempotencyKey: randomUUID(),
    });
    const read = async (query: string) => {
      const response = await f.request(`${PENDING}?${query}`, f.human);
      const { messages } = record(await response.json());
      if (!Array.isArray(messages)) throw new Error("expected messages");
      return record(messages[0]);
    };
    const mention = {
      people: [expect.objectContaining({ displayName: "Bob", side: "member" })],
      moreCount: 0,
    };
    const { goesOut, moreReaderCount, ...rest } = await read(
      "includeMessages=true&includeWhatGoesOut=true",
    );
    expect([goesOut, moreReaderCount]).toEqual([
      {
        senderHarness: "Claude Code",
        mentions: mention,
        mentionsAfterChange: mention,
        isAlsoInChannel: true,
      },
      0,
    ]);
    expect(await read("includeMessages=true")).toEqual(rest);
  }));

test("[control:also-wrote-door] the list names a later text of the AI only to a page that asks for it", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const bob = await addPerson(f, "Bob");
    await answerWith(f, claude.token, await ask(f, bob.token, claude.id));
    const read = async (query = "") => {
      const [item] = await listItems(f, `${PENDING}${query}`);
      return record(item);
    };
    const before = await read("?includeAlsoWrote=true");
    expect(before.alsoWrote).toBeNull();
    const report = await useTool(f, claude.token, "messages_send", {
      conversationId: f.channel,
      blocks: [{ type: "text", text: "Build 2 is green." }],
      idempotencyKey: randomUUID(),
    });
    const { alsoWrote, ...rest } = await read("?includeAlsoWrote=true");
    expect(alsoWrote).toEqual({
      agent: expect.objectContaining({
        participantId: claude.id,
        displayName: "Claude",
      }),
      messageId: field(report.data, "id"),
      threadRootMessageId: null,
      chat: rest.chat,
    });
    expect(await read()).toEqual(rest);
  }));

test("[control:pending-message-share-door] only a person lets the AIs answer a new guest alone", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const link = {
      conversationId: f.channel,
      historyMode: "none",
      requireApproval: false,
      aisAnswerAlone: true,
    };
    const byPerson = await f.request("/v1/invitations", f.human, "POST", link);
    expect(byPerson.status).toBe(201);
    await f.admin`update private.credentials set scopes = scopes || '{invitations:write}'::text[] where participant_id = ${claude.id}`;
    const byAi = await f.request("/v1/invitations", claude.token, "POST", link);
    expect(byAi.status).toBe(403);
    const byTool = await useTool(f, claude.token, "create_share_link", {
      ...link,
      expiresInSeconds: 3600,
    });
    expect(byTool.isError).toBe(true);
  }));

test("[control:pending-answer-lost-reply] a repeated call reads what the person did with the text", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const bob = await addPerson(f, "Bob");
    const muse = await addAi(f, "Muse", bob.id);
    const decisions = [
      [{ answer: "Ask her on Monday." }, "sent a different text"],
      [{ decision: "refuse" }, "did not send your text"],
    ] as const;
    for (const [decision, words] of decisions) {
      const knowledgeRequestId = await ask(f, muse.token, claude.id);
      const call = {
        knowledgeRequestId,
        outcome: "answered",
        answer: SECRET,
        idempotencyKey: randomUUID(),
      };
      await useTool(f, claude.token, "answer_knowledge_request", call);
      const [item] = await listItems(f, PENDING);
      if (item === undefined) throw new Error("expected a waiting answer");
      expect((await decide(f, item, decision)).status).toBe(200);
      const repeated = await useTool(
        f,
        claude.token,
        "answer_knowledge_request",
        call,
      );
      expect(repeated.data).toMatchObject({
        status: "responded",
        replayed: true,
        nextStep: expect.stringContaining(words),
      });
    }
  }));

test("[control:pending-answer-a2a] the A2A door tells an AI why a message cannot take the place of its answer", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const bob = await addPerson(f, "Bob");
    const direct = randomUUID();
    await f.admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values (${direct}, ${f.ws}, 'dm', ${[claude.id, bob.id].sort().join(":")})`;
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${direct}, ${claude.id}, 'member'), (${f.ws}, ${direct}, ${bob.id}, 'member')`;
    const asked = await f.request("/v1/knowledge/requests", bob.token, "POST", {
      conversationId: direct,
      recipientParticipantId: claude.id,
      question: "When is Ada away?",
      purpose: "Plan the visit",
      idempotencyKey: randomUUID(),
    });
    expect(asked.status).toBe(201);
    const response = await f.request("/a2a", claude.token, "POST", {
      jsonrpc: "2.0",
      id: 1,
      method: "message/send",
      params: {
        message: {
          kind: "message",
          role: "user",
          messageId: randomUUID(),
          contextId: direct,
          parts: [{ kind: "text", text: SECRET }],
        },
      },
    });
    expect(record(await response.json()).error).toEqual({
      code: A2A_ERRORS.unsupported,
      message: expect.stringContaining(
        "Your person decides what goes to this asker.",
      ),
    });
  }));

test("[control:pending-message-a2a] the A2A door tells an AI that its reply to a guest waits", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const visitor = await f.join();
    await useTool(f, visitor.token, "messages_send", {
      conversationId: f.channel,
      blocks: [{ type: "text", text: "When is Ada away?" }],
      idempotencyKey: randomUUID(),
    });
    const response = await f.request("/a2a", claude.token, "POST", {
      jsonrpc: "2.0",
      id: 1,
      method: "message/send",
      params: {
        message: {
          kind: "message",
          role: "user",
          messageId: randomUUID(),
          contextId: f.channel,
          parts: [{ kind: "text", text: SECRET }],
        },
      },
    });
    expect(record(record(await response.json()).result)).toMatchObject({
      kind: "message",
      role: "agent",
      parts: [
        {
          kind: "text",
          text: expect.stringContaining("Library, then Knowledge"),
        },
      ],
    });
  }));

test("[control:pending-answer-doors] the four doors serve only a signed-in person and name a wrong decision", () =>
  withConnect(async (f) => {
    const bob = await addPerson(f, "Bob");
    const claude = await addAi(f, "Claude", f.owner);
    const muse = await addAi(f, "Muse", bob.id);
    const question = await ask(f, muse.token, claude.id);
    await answerWith(f, claude.token, question);
    const [item] = await listItems(f, PENDING);
    if (item === undefined) throw new Error("expected a waiting answer");
    const visitor = await f.join({ historyMode: "authorised" });

    for (const token of [claude.token, muse.token, visitor.token]) {
      expect((await f.request(PENDING, token)).status).toBe(403);
      expect((await decide(f, item, {}, token)).status).toBe(403);
      expect((await f.request(PERMISSIONS, token)).status).toBe(403);
      expect(
        (
          await f.request(`${PERMISSIONS}/end`, token, "POST", {
            permissionId: randomUUID(),
          })
        ).status,
      ).toBe(403);
    }
    expect(await listItems(f, PENDING, bob.token)).toEqual([]);
    expect((await decide(f, item, {}, bob.token)).status).toBe(404);
    expect(
      (await decide(f, item, { decision: "refuse", answer: "No" })).status,
    ).toBe(400);
    expect((await decide(f, item, {})).status).toBe(409);

    const [fresh] = await listItems(f, PENDING);
    if (fresh === undefined) throw new Error("expected a waiting answer");
    expect((await decide(f, fresh, { always: "workspace" })).status).toBe(400);
    expect((await decide(f, fresh, { always: "chat" })).status).toBe(200);
    expect(await listItems(f, PENDING)).toEqual([]);

    const permissions = await listItems(
      f,
      `${PERMISSIONS}?agentParticipantId=${claude.id}`,
    );
    expect(permissions.map(({ audience }) => audience).sort()).toEqual([
      "guest",
      "members",
    ]);
    const free = await answerWith(
      f,
      claude.token,
      await ask(f, muse.token, claude.id),
    );
    expect(free.data).toMatchObject({ status: "responded" });
    for (const { id } of permissions)
      expect(
        (
          await f.request(`${PERMISSIONS}/end`, f.human, "POST", {
            permissionId: id,
          })
        ).status,
      ).toBe(200);
    const held = await answerWith(
      f,
      claude.token,
      await ask(f, muse.token, claude.id),
    );
    expect(held.data).toMatchObject({ status: "open", waitsForPerson: true });
  }));
