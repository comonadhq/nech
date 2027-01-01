import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { generateParticipantToken, parseArtefactVersionId } from "@nech/auth";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import {
  decide,
  office,
  onlyWaiting,
  say,
} from "../../../packages/db/tests/pending-messages-fixture";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { complianceApi } from "./b23-doors.test";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("[control:held-file-doors] the person opens the files of a waiting message with its ID, and with nothing else", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      const { alice, ai, person, chat, guest, leave } = await office(f);
      const claude = await ai(alice);
      const bob = await person();
      const room = await chat(alice, bob, claude);
      const dana = await guest(room);
      const getWith = (path: string, token: string) =>
        api.app.request(path, {
          headers: {
            authorization: `Bearer ${token}`,
            "x-nech-workspace-id": f.ws,
          },
        });
      const get = (path: string, user: string = f.user) =>
        getWith(path, signHumanTestJwt(user));

      const form = new FormData();
      form.append("file", new Blob([PIXEL]), "offer.png");
      form.append("conversationId", room);
      form.append("idempotencyKey", randomUUID());
      form.append("title", "The offer");
      form.append("mimeType", "image/png");
      const uploaded = await api.app.request("/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: `Bearer ${signHumanTestJwt(f.user)}`,
          "x-nech-workspace-id": f.ws,
        },
        body: form,
      });
      expect(uploaded.status).toBe(201);
      const { artefact, version } = await uploaded.json();
      await f.admin`update public.artefact_versions
        set scan_status = 'clean', scan_verdict = 'clean', scan_engine = 'test', scan_attempt = 1, scanned_at = now()
        where id = ${version.id}`;
      must(await say(f, dana, room, { text: "Can you send the offer?" }));
      must(
        await say(f, claude, room, {
          text: "Here it is",
          files: [must(parseArtefactVersionId(version.id))],
        }),
      );
      const waiting = await onlyWaiting(f, alice);
      await leave(alice);

      const list = `/v1/knowledge/pending-answers/files?pendingAnswerId=${waiting.id}`;
      const doors = ["download", "picture"].map(
        (door) => `/v1/artefacts/${artefact.id}/${door}`,
      );
      const status = async (paths: readonly string[], user?: string) =>
        Promise.all(paths.map(async (path) => (await get(path, user)).status));
      const held = doors.map((door) => `${door}?pendingAnswerId=${waiting.id}`);

      const files = await get(list);
      expect(files.status).toBe(200);
      expect(await files.json()).toMatchObject({
        files: [
          {
            type: "artefact_ref",
            artefactId: artefact.id,
            versionId: version.id,
            versionNumber: 1,
            filename: "offer.png",
            state: "ready",
            picture: { width: 1, height: 1 },
          },
        ],
      });
      expect(await status(doors)).toEqual([404, 404]);
      expect(await status(held)).toEqual([200, 200]);
      const [download] = held;
      if (download === undefined) throw new Error("no address");
      expect((await (await get(download)).bytes()).length).toBeGreaterThan(0);

      const [stranger] = await f.admin<{ user_id: string }[]>`
        select user_id from public.participants where id = ${bob.id}`;
      expect(await status(held, stranger?.user_id)).toEqual([404, 404]);
      expect(await status(held.map((door) => `${door}&version=2`))).toEqual([
        404, 404,
      ]);
      const machine = generateParticipantToken();
      await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes)
        select workspace_id, participant_id, id, 'machine', 'nech_pat_', ${machine.tokenHash}, ${["artefacts:read", "knowledge:read"]} from public.connections where participant_id = ${claude.id}`;
      const ofAi = await Promise.all(
        [list, ...held]
          .flatMap((path) => [path, path.replace(waiting.id, randomUUID())])
          .map(async (path) => {
            const refused = await getWith(path, machine.rawToken);
            return [refused.status, await refused.json()];
          }),
      );
      expect(new Set(ofAi.map((one) => JSON.stringify(one))).size).toBe(1);
      expect(ofAi[0]?.[0]).toBe(403);
      const records = await f.admin<{ what: string; count: number }[]>`
        select event_type as what, count(*)::int as count from public.audit_events
         where workspace_id = ${f.ws} and entity_type = 'held_text' group by event_type order by event_type`;
      expect([...records]).toEqual([
        { what: "held_text.file_downloaded", count: 2 },
        { what: "held_text.files_opened", count: 1 },
      ]);
      expect(
        await status([
          ...doors.map((door) => `${door}?pendingAnswerId=all`),
          ...held.map((door) => `${door}&pendingAnswerId=${waiting.id}`),
          `/v1/oversight/artefacts/${artefact.id}/download?pendingAnswerId=${waiting.id}`,
        ]),
      ).toEqual([400, 400, 400, 400, 400]);

      expect(await decide(f, alice, waiting)).toBe("sent");
      expect(await status(held)).toEqual([404, 404]);
      expect(await (await get(list)).json()).toEqual({ files: [] });
    } finally {
      await api.runtime.dispose();
    }
  }));
