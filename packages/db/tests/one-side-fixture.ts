import { expect } from "bun:test";
import type { ConversationId } from "@nech/auth";
import type { Fixture } from "./b17-schema-counts.test";
import { ask, decide, office, type Somebody } from "./pending-messages-fixture";
import { waitingAnswersOf } from "./reply-answers-fixture";

export type Room = ConversationId;

export async function twoSides(f: Fixture) {
  const { alice, person, ai, chat, guest } = await office(f);
  const bob = await person();
  const claude = await ai(alice);
  const codex = await ai(alice);
  const cursor = await ai(bob);
  const room = await chat(alice, bob, claude, codex, cursor);
  const askedBy = async (asker: Somebody) => {
    const question = await ask(f, asker, claude, room);
    const thread = question.originMessageId;
    if (thread === null) throw new Error("expected the first message");
    return { question, thread };
  };
  const refuse = async () => {
    const [answer] = await waitingAnswersOf(f, alice);
    if (answer === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, answer, { decision: "refuse" })).toBe(
      "refused",
    );
  };
  return {
    alice,
    bob,
    claude,
    codex,
    cursor,
    room,
    askedBy,
    refuse,
    chat,
    guest,
    person,
    ai,
  };
}

export const endOpenQuestions = (f: Fixture) =>
  f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.knowledge_requests set status = 'cancelled', terminal_at = clock_timestamp()
      where workspace_id = ${f.ws} and status = 'open'`;
  });

export const goBack = (f: Fixture, hours: number) =>
  f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.knowledge_requests set created_at = created_at - make_interval(hours => ${hours}),
        expires_at = expires_at - make_interval(hours => ${hours}), terminal_at = terminal_at - make_interval(hours => ${hours})
      where workspace_id = ${f.ws}`;
    await tx`update public.messages set posted_at = posted_at - make_interval(hours => ${hours}) where workspace_id = ${f.ws}`;
    await tx`update private.pending_answers set created_at = created_at - make_interval(hours => ${hours}),
        decided_at = decided_at - make_interval(hours => ${hours}) where workspace_id = ${f.ws}`;
  });
