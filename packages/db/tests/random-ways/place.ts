import { randomUUID } from "node:crypto";
import type { Fixture } from "../b17-schema-counts.test";
import { storeFile } from "../message-files-fixture";
import { office } from "../pending-messages-fixture";
import type { Place } from "./scene";

const idInPlace = (place: number): string =>
  `${String(place).padStart(8, "0")}${randomUUID().slice(8)}`;

export async function furnish(f: Fixture): Promise<Place> {
  const { alice, person, ai, chat, guest } = await office(f);
  const bob = await person(idInPlace(1));
  const claude = await ai(alice, idInPlace(2));
  const codex = await ai(alice, idInPlace(3));
  const cursor = await ai(bob, idInPlace(4));
  const [first, second] = [await chat(alice), await chat(alice)];
  const [one, other] = [await guest(first), await guest(second)];
  const [room, dana, eli] =
    one.id < other.id ? [first, one, other] : [second, other, one];
  await f.admin`update public.participants set created_at = clock_timestamp() where id = ${eli.id}`;
  for (const { id } of [bob, claude, codex, cursor])
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${f.ws}, ${room}, ${id}, 'member')`;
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
