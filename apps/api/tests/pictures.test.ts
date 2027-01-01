import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { Hono } from "hono";
import {
  fixture,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { createBunApiFetchHandler } from "../src/main";
import { record } from "./b17-connect-routes.test";
import { rpc } from "./b18-mcp-sessions.test";
import { complianceApi } from "./b23-doors.test";

const PLACE = "51.5074N 0.1278W";

async function photoWithAPlace(width: number, height: number) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const bmp = Buffer.alloc(54 + row * height, 0x60);
  bmp.fill(0, 0, 54);
  bmp.write("BM", 0, "latin1");
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  const jpeg = Buffer.from(
    await new Bun.Image(new Uint8Array(bmp)).jpeg().bytes(),
  );
  const note = Buffer.from(`Exif\0\0${PLACE}`, "latin1");
  const head = Buffer.from([0xff, 0xe1, 0, note.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), head, note, jpeg.subarray(2)]);
}

async function sharePhoto(f: Fixture, api: ReturnType<typeof complianceApi>) {
  const form = new FormData();
  const photo = await photoWithAPlace(3000, 2000);
  form.append("file", new Blob([new Uint8Array(photo)]), "window.jpg");
  for (const [name, value] of Object.entries({
    conversationId: f.conv,
    idempotencyKey: randomUUID(),
    title: "The window from the street",
    mimeType: "image/jpeg",
  })) {
    form.append(name, value);
  }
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
  return { artefactId: String(artefact.id), versionId: String(version.id) };
}

const endScan = (f: Fixture, versionId: string) =>
  f.admin`update public.artefact_versions
    set scan_status = 'clean', scan_verdict = 'clean', scan_engine = 'test', scan_attempt = 1, scanned_at = now()
    where id = ${versionId}`;

test("[control:library-picture-size] the file detail reserves the same space during and after the scan", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      const { artefactId, versionId } = await sharePhoto(f, api);
      const path = `/v1/artefacts/detail?artefactId=${artefactId}`;
      const read = async (includeContent: boolean) => {
        const reply = await api.request(
          `${path}&includeContent=${includeContent}`,
        );
        expect(reply.status).toBe(200);
        return reply.json();
      };
      const picture = { width: 3000, height: 2000 };
      expect(await read(false)).not.toHaveProperty("picture");
      expect(await read(true)).toMatchObject({
        contentVersionNumber: 1,
        previewUnavailableReason: "not_ready",
        picture,
      });
      await endScan(f, versionId);
      expect(await read(true)).toMatchObject({
        contentVersionNumber: 1,
        picture,
      });
      await f.admin`update public.artefact_versions set revoked_at = now(), revoked_by_participant_id = ${f.owner} where id = ${versionId}`;
      expect(await read(true)).not.toHaveProperty("picture");
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:files-picture-door] a member gets a small picture with no place, and each view asks for the access again", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      const { artefactId, versionId } = await sharePhoto(f, api);
      const path = `/v1/artefacts/${artefactId}/picture`;
      const [shape] =
        await f.admin`select picture_width, picture_height from public.artefact_versions where id = ${versionId}`;
      expect({ ...shape }).toEqual({
        picture_width: 3000,
        picture_height: 2000,
      });

      const early = await api.request(path);
      expect(early.status).toBe(409);
      expect(early.headers.get("cache-control")).toBe("no-store");
      expect(await early.json()).toMatchObject({
        error: { code: "ARTEFACT_NOT_READY" },
      });

      await endScan(f, versionId);
      const small = await api.request(path);
      expect(small.status).toBe(200);
      expect(Object.fromEntries(small.headers)).toMatchObject({
        "content-type": "image/webp",
        "content-disposition": "inline",
        "cache-control": "private, no-cache",
        "content-security-policy": "default-src 'none'; sandbox",
        "cross-origin-resource-policy": "same-origin",
        "x-content-type-options": "nosniff",
      });
      const bytes = await small.bytes();
      expect(Buffer.from(bytes).includes(PLACE)).toBe(false);
      expect(await new Bun.Image(bytes).metadata()).toEqual({
        width: 1024,
        height: 683,
        format: "webp",
      });

      const large = await api.request(`${path}?size=full&version=1`);
      expect(await new Bun.Image(await large.bytes()).metadata()).toMatchObject(
        { width: 2048, height: 1365 },
      );
      expect(large.headers.get("etag")).not.toBe(small.headers.get("etag"));

      const again = (user: string) =>
        api.app.request(path, {
          headers: {
            authorization: `Bearer ${signHumanTestJwt(user)}`,
            "x-nech-workspace-id": f.ws,
            "if-none-match": small.headers.get("etag") ?? "",
          },
        });
      const unchanged = await again(f.user);
      expect(unchanged.status).toBe(304);
      expect((await unchanged.bytes()).length).toBe(0);

      const [views] =
        await f.admin`select count(*)::integer as count from public.audit_events where workspace_id = ${f.ws} and event_type = 'artefact.downloaded'`;
      expect(views?.count).toBe(0);

      await f.admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave' where conversation_id = ${f.conv} and participant_id = ${f.owner}`;
      const afterwards = await again(f.user);
      expect(afterwards.status).toBe(404);
      expect(await afterwards.json()).toMatchObject({
        error: { code: "ARTEFACT_UNAVAILABLE" },
      });
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:files-picture-refusal] a revoked picture, a text, a guest outside the window and a wrong address show nothing", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      const { artefactId, versionId } = await sharePhoto(f, api);
      const path = `/v1/artefacts/${artefactId}/picture`;
      await endScan(f, versionId);
      for (const [query, status] of [
        ["?size=huge", 400],
        ["?size=chat&size=full", 400],
        ["?version=0", 400],
        ["?version=2", 404],
        ["?width=9", 400],
        ["?token=x", 401],
      ] as const) {
        expect((await api.request(path + query)).status).toBe(status);
      }
      expect((await api.app.request(path)).status).toBe(401);

      const text = await api.request("/v1/artefacts", "POST", {
        conversationId: f.conv,
        title: "Prices",
        filename: "prices.txt",
        encoding: "utf8",
        content: "chair 240",
        idempotencyKey: randomUUID(),
      });
      const published = await text.json();
      await endScan(f, published.version.id);
      expect(
        (await api.request(`/v1/artefacts/${published.artefact.id}/picture`))
          .status,
      ).toBe(415);

      for (const [scopes, status] of [
        [["messages:read"], 403],
        [["messages:read", "artefacts:read"], 404],
      ] as const) {
        const { id, token } = await f.joinContact({ scopes: [...scopes] });
        const refused = await api.app.request(path, {
          headers: {
            authorization: `Bearer ${token}`,
            "x-nech-workspace-id": f.ws,
          },
        });
        expect(refused.status).toBe(status);
        const buckets =
          await f.admin`select bucket from private.contact_rate_limits where contact_id = ${id}`;
        expect(buckets.map(({ bucket }) => bucket)).toEqual(["picture"]);
      }

      expect((await api.request(path)).status).toBe(200);
      await api.request("/v1/artefacts/revoke", "POST", { artefactId });
      const revoked = await api.request(path);
      expect(revoked.status).toBe(409);
      expect(await revoked.json()).toMatchObject({
        error: { code: "ARTEFACT_REVOKED" },
      });
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:files-ai-door] an AI sees the picture and reads the text over MCP, with no structured data", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    const mcp = async (method: string, params: Record<string, unknown>) => {
      const answer = await api.request("/mcp", "POST", rpc(method, params));
      expect(answer.status).toBe(200);
      return record(record(await answer.json()).result);
    };
    const look = (args: Record<string, unknown>) =>
      mcp("tools/call", { name: "view_artefact", arguments: args });
    try {
      const { tools } = await mcp("tools/list", {});
      if (!Array.isArray(tools)) throw new Error("expected a list of tools");
      const listed = tools.map(record);
      const tool = listed.find(({ name }) => name === "view_artefact");
      expect(tool).toMatchObject({
        title: "Look at a file",
        annotations: { readOnlyHint: true, destructiveHint: false },
      });
      expect(
        listed
          .filter(({ outputSchema }) => outputSchema === undefined)
          .map(({ name }) => name),
      ).toEqual(["view_artefact"]);

      const { artefactId, versionId } = await sharePhoto(f, api);
      const early = await look({ artefactId });
      expect(early.isError).toBe(true);
      expect(JSON.stringify(early.content)).toContain("ARTEFACT_NOT_READY");
      await endScan(f, versionId);

      const seen = await look({ artefactId });
      expect(Object.keys(seen)).toEqual(["content"]);
      const [words, picture] = Array.isArray(seen.content)
        ? seen.content.map(record)
        : [];
      expect(words).toEqual({
        type: "text",
        text: expect.stringContaining("Shown at 1024 x 683 points."),
      });
      expect(picture).toMatchObject({ type: "image", mimeType: "image/webp" });
      const bytes = Buffer.from(String(picture?.data), "base64");
      expect(bytes.length).toBeLessThanOrEqual(110_000);
      expect(bytes.includes(PLACE)).toBe(false);
      expect(await new Bun.Image(new Uint8Array(bytes)).metadata()).toEqual({
        width: 1024,
        height: 683,
        format: "webp",
      });
      const large = await look({ artefactId, detail: "high" });
      expect(JSON.stringify(large.content)).toContain("2048 x 1365");

      const rest = await api.request(
        `/v1/artefacts/view?artefactId=${artefactId}`,
      );
      expect(await rest.json()).toEqual(seen);

      const [reads] =
        await f.admin`select count(*)::integer as count from public.audit_events where workspace_id = ${f.ws} and event_type = 'artefact.downloaded'`;
      expect(reads?.count).toBe(3);

      const text = await api.request("/v1/artefacts", "POST", {
        conversationId: f.conv,
        title: "Prices",
        filename: "prices.csv",
        mimeType: "text/csv",
        encoding: "utf8",
        content: "chair;240",
        idempotencyKey: randomUUID(),
      });
      const published = await text.json();
      await endScan(f, published.version.id);
      const read = await look({ artefactId: published.artefact.id });
      expect(read.content).toMatchObject([
        { type: "text" },
        { type: "text", text: "chair;240" },
      ]);

      await f.admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave' where conversation_id = ${f.conv} and participant_id = ${f.owner}`;
      const afterwards = await look({ artefactId });
      expect(afterwards.isError).toBe(true);
      expect(JSON.stringify(afterwards.content)).toContain(
        "ARTEFACT_UNAVAILABLE",
      );
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:files-ai-refusal] an AI reads in plain words why it cannot see a file, and gets no picture", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    const { token } = await f.joinContact({
      scopes: ["messages:read", "artefacts:read"],
    });
    const look = async (artefactId: string, bearer?: string) => {
      const answer = await api.app.request("/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${bearer ?? signHumanTestJwt(f.user)}`,
          "content-type": "application/json",
          "x-nech-workspace-id": f.ws,
        },
        body: JSON.stringify(
          rpc("tools/call", {
            name: "view_artefact",
            arguments: { artefactId },
          }),
        ),
      });
      const result = record(record(await answer.json()).result);
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain('"image"');
      const [block] = Array.isArray(result.content) ? result.content : [];
      const { error } = record(JSON.parse(String(record(block).text)));
      return record(error);
    };
    const share = async (scan: "pending" | "quarantined" | "scan_failed") => {
      const { artefactId, versionId } = await sharePhoto(f, api);
      if (scan !== "pending") {
        await f.admin`update public.artefact_versions
          set scan_status = ${scan}, scan_verdict = 'test', scan_engine = 'test', scan_attempt = 1, scanned_at = now()
          where id = ${versionId}`;
      }
      return { artefactId, versionId };
    };
    try {
      const pending = await share("pending");
      expect(await look(pending.artefactId)).toEqual({
        code: "ARTEFACT_NOT_READY",
        message:
          "Nech still checks this file for viruses. Try again in some seconds.",
      });
      expect(await look((await share("quarantined")).artefactId)).toEqual({
        code: "ARTEFACT_QUARANTINED",
        message:
          "Nech refused this file after its check, so nobody can open it. Ask the person who shared it for a different file.",
      });
      expect(await look((await share("scan_failed")).artefactId)).toEqual({
        code: "ARTEFACT_SCAN_FAILED",
        message:
          "Nech could not check this file for viruses, so nobody can open it. Ask the person who shared it to upload it again.",
      });
      await endScan(f, pending.versionId);
      const hidden = {
        code: "ARTEFACT_UNAVAILABLE",
        message:
          "This file does not exist, or it is not in the part of the chat that you can read.",
      };
      expect(await look(pending.artefactId, token)).toEqual(hidden);
      expect(await look(randomUUID())).toEqual(hidden);
      await api.request("/v1/artefacts/revoke", "POST", {
        artefactId: pending.artefactId,
      });
      expect(await look(pending.artefactId)).toEqual({
        code: "ARTEFACT_REVOKED",
        message: "Somebody took this file back, so nobody can open it.",
      });
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:files-picture-wait] a picture and each view of an AI can wait one minute, and a download has its own time", () => {
  const waits: number[] = [];
  const handle = createBunApiFetchHandler(new Hono());
  const target = {
    timeout: (_request: Request, seconds: number) => void waits.push(seconds),
  };
  for (const path of [
    "a1/picture?size=chat",
    "view?artefactId=a1",
    "a1/download",
    "a1/picture/b",
  ]) {
    void handle(new Request(`http://api/v1/artefacts/${path}`), target);
  }
  void handle(new Request("http://api/mcp", { method: "POST" }), target);
  expect(waits).toEqual([60, 60, 180, 60]);
});
