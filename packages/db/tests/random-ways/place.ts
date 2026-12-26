import { randomUUID } from "node:crypto";
import type { Fixture } from "../b17-schema-counts.test";
import { storeFile } from "../message-files-fixture";
import { office } from "../pending-messages-fixture";
import type { Place } from "./scene";

export async function furnish(f: Fixture): Promise<Place> {
  const { alice, person, ai, chat, guest } = await office(f);
  const bob = await person();
  const claude = await ai(alice);
  const codex = await ai(alice);
  const cursor = await ai(bob);
  const room = await chat(alice, bob, claude, codex, cursor);
  const dana = await guest(room);
  const eli = await guest(await chat(alice));
  const directChat = randomUUID();
  await f.admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key)
    values (${directChat}, ${f.ws}, 'dm', ${[bob.id, claude.id].sort().join(":")})`;
  for (const { id } of [bob, claude])
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${f.ws}, ${directChat}, ${id}, 'member')`;
  await f.admin`update private.credentials set scopes = scopes || '{artefacts:write}'
    where participant_id = ${claude.id}`;
  for (const somebody of [claude, dana]) await storeFile(f, somebody, room);
  return {
    workspaceId: f.ws,
    room,
    directChat,
    alice,
    bob,
    claude,
    codex,
    cursor,
    dana,
    eli,
  };
}
