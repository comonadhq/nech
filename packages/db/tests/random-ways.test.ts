import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { fixture } from "./b17-schema-counts.test";
import { storeFile } from "./message-files-fixture";
import { office } from "./pending-messages-fixture";
import type { Place } from "./random-ways/scene";
import { walk, type Breach } from "./random-ways/walk";

const LANES = 8;
const WALKS = Number(process.env.NECH_RANDOM_WALKS ?? 400);
const STEPS = 12;
const LIMIT_MS = 60_000 + WALKS * 400;
const FIRST_SEED = Number(process.env.NECH_RANDOM_SEED ?? 1);

class Undo extends Error {}

test(
  "[control:pending-message-law] [control:message-file-law] in random sequences, no text and no file of an AI reaches an outsider with no permission and no yes, and no deletion closes a file that something uses",
  async () => {
    const breaches: Breach[] = [];
    let written = 0;
    let onlyFiles = 0;
    let closedFiles = 0;
    const keptBy: string[] = [];
    await Promise.all(
      Array.from({ length: LANES }, (_, lane) =>
        fixture(async (f) => {
          const { alice, person, ai, chat, guest } = await office(f);
          const bob = await person();
          const claude = await ai(alice);
          const codex = await ai(alice);
          const room = await chat(alice, bob, claude, codex);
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
          const files = [
            { by: claude.id, ...(await storeFile(f, claude, room)) },
            { by: dana.id, ...(await storeFile(f, dana, room)) },
          ];
          const place: Place = {
            workspaceId: f.ws,
            room,
            directChat,
            alice,
            bob,
            claude,
            codex,
            dana,
            eli,
            files,
          };
          for (
            let seed = FIRST_SEED + lane;
            seed < FIRST_SEED + WALKS;
            seed += LANES
          )
            await f.admin
              .begin(async (tx) => {
                const result = await walk(tx, place, seed, STEPS);
                written += result.written;
                onlyFiles += result.onlyFiles;
                closedFiles += result.closedFiles;
                keptBy.push(...result.keptBy);
                if (result.breach !== null) breaches.push(result.breach);
                throw new Undo();
              })
              .catch((error: unknown) => {
                if (!(error instanceof Undo)) throw error;
              });
        }),
      ),
    );
    expect(written).toBeGreaterThan(WALKS);
    expect(onlyFiles).toBeGreaterThan(WALKS / 20);
    expect(closedFiles).toBeGreaterThan(WALKS / 20);
    if (WALKS >= 400)
      expect([...new Set(keptBy)].sort()).toEqual([
        "a fact",
        "a handoff",
        "a held text",
        "a message",
        "an answer",
        "an open approval",
      ]);
    expect(
      breaches.sort((a, b) => a.steps.length - b.steps.length).slice(0, 3),
    ).toEqual([]);
  },
  LIMIT_MS,
);
