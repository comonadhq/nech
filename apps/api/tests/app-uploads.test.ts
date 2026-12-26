import { randomUUID } from "node:crypto";
import { formatWithOptions } from "node:util";
import { expect, spyOn, test } from "bun:test";
import {
  APP_UPLOAD_LIMITS,
  MAX_ARTEFACT_UPLOAD_BYTES,
  UPLOAD_LIMITS,
} from "@nech/domain";
import type { Fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import { createFileReceiver, RECEIVER_LIMITS } from "../src/file-receiver";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { field } from "./b17-connect-routes.test";
import {
  agentToken,
  answer,
  heldLine,
  PATH,
  untilTrue,
  WEB_ORIGIN,
  withApi,
} from "./support/upload-api";

const START = "/v1/artefacts/uploads";
const CLOSE = "/v1/artefacts/uploads/close";
const TEXT = "The trip starts on Monday.";
const ENDED = {
  status: 404,
  body: {
    error: {
      code: "ARTEFACT_UNAVAILABLE",
      message:
        "This upload link does not exist, or it ended. Ask for a new one.",
    },
  },
};
const OTHER_SIZE = {
  status: 400,
  body: {
    error: {
      code: "INVALID_INPUT",
      message:
        "The file has a different size than at the start. Nothing was saved. Choose it again.",
    },
  },
};

type Api = Parameters<Parameters<typeof withApi>[0]>[0];

const fileOf = (f: Fixture, more: Record<string, unknown> = {}) => ({
  conversationId: f.conv,
  idempotencyKey: `${randomUUID()}:0`,
  title: "Plan of the trip",
  filename: "trip.txt",
  mimeType: "text/plain",
  sizeBytes: TEXT.length,
  ...more,
});

async function start(api: Api, file: ReturnType<typeof fileOf>) {
  const started = await api.send(START, file);
  expect([started.status, started.body.state]).toEqual([201, "open"]);
  return field(started.body, "secret");
}

const closeOf = (file: ReturnType<typeof fileOf>) => ({
  conversationId: file.conversationId,
  idempotencyKey: file.idempotencyKey,
});

test("[control:app-upload-door] a person starts an upload, sends the bytes with its secret, and reads the file in the chat", () =>
  withApi(async (api, f) => {
    const file = fileOf(f, { description: "Three days in Wales" });
    const started = await api.send(START, file);
    expect(started).toEqual({
      status: 201,
      body: {
        state: "open",
        secret: expect.any(String),
        uploadUrl: `https://api.acme-agent.dev${PATH}`,
        expiresAt: expect.any(String),
      },
    });
    const secret = field(started.body, "secret");
    const response = await api.put(secret, TEXT, {
      origin: WEB_ORIGIN,
      "x-nech-filename": "different-name.txt",
    });
    expect(response.headers.get("access-control-allow-origin")).toBe(
      WEB_ORIGIN,
    );
    const stored = await answer(response);
    expect(stored).toEqual({
      status: 201,
      body: {
        artefactId: expect.any(String),
        versionId: expect.any(String),
        filename: "trip.txt",
        sizeBytes: TEXT.length,
        scanStatus: "pending",
        replayed: false,
      },
    });
    const read = await api.app.request(
      `/v1/artefacts/detail?artefactId=${field(stored.body, "artefactId")}`,
      {
        headers: {
          authorization: `Bearer ${api.human}`,
          "x-nech-workspace-id": f.ws,
        },
      },
    );
    const { artefact } = (await answer(read)).body;
    expect(artefact).toMatchObject({
      title: "Plan of the trip",
      description: "Three days in Wales",
    });
    expect(artefact).not.toHaveProperty("uploadAddressOwner");
  }));

test("[control:app-upload-door-again] after a lost answer, no byte goes out two times and one file is there", () =>
  withApi(async (api, f) => {
    const file = fileOf(f);
    const secret = await start(api, file);
    const stored = await answer(await api.put(secret, TEXT));
    expect(stored.status).toBe(201);
    expect(await answer(await api.put(secret, TEXT))).toEqual({
      status: 200,
      body: { ...stored.body, replayed: true },
    });
    const { replayed, ...known } = stored.body;
    expect(replayed).toBe(false);
    expect(await api.send(START, file)).toEqual({
      status: 201,
      body: { state: "stored", ...known },
    });
    expect(api.objects()).toHaveLength(1);
    await f.tenant(
      (tx) =>
        tx`select outcome from private.revoke_artefact_in_tx(${field(stored.body, "artefactId")}, null, 'wrong file')`,
    );
    expect((await api.send(START, file)).status).toBe(409);
  }));

test("[control:app-upload-people] only a person starts and closes an upload, and the tools of an AI do not name it", () =>
  withApi(async (api, f) => {
    const ai = await agentToken(f);
    const { token: guest } = await f.joinContact();
    const file = fileOf(f);
    for (const token of [ai.token, guest])
      for (const [path, body] of [
        [START, file],
        [CLOSE, closeOf(file)],
      ] as const)
        expect((await api.send(path, body, token)).status).toBe(403);
    const doors = listProjectedDoors(createAppRouter()).filter(
      ({ procedurePath }) =>
        ["artefacts.startUpload", "artefacts.closeUpload"].includes(
          procedurePath,
        ),
    );
    expect(doors.map(({ meta }) => ["mcp" in meta, meta.access])).toEqual([
      [false, "human"],
      [false, "human"],
    ]);
  }));

test("[control:app-upload-size] the door takes the exact size, and a refused file can come again", () =>
  withApi(async (api, f) => {
    for (const sizeBytes of [0, MAX_ARTEFACT_UPLOAD_BYTES + 1, 1.5])
      expect((await api.send(START, fileOf(f, { sizeBytes }))).status).toBe(
        400,
      );
    const secret = await start(api, fileOf(f));
    for (const body of [`${TEXT} `, TEXT.slice(1), ""])
      expect(await answer(await api.put(secret, body))).toEqual(OTHER_SIZE);
    const { body, line } = heldLine();
    const sending = Promise.resolve(api.put(secret, body));
    (await line).enqueue(Buffer.from(`${TEXT} `));
    expect(await answer(await sending)).toEqual(OTHER_SIZE);
    expect(api.objects()).toEqual([]);
    expect((await api.put(secret, TEXT)).status).toBe(201);
  }));

test("[control:app-upload-no-page] the page of a link shows nothing for the secret of the app", () =>
  withApi(async (api, f) => {
    const secret = await start(api, fileOf(f));
    expect(await answer(await api.look(secret))).toEqual(ENDED);
    expect((await api.put(secret, TEXT)).status).toBe(201);
    expect(await answer(await api.look(secret))).toEqual(ENDED);
  }));

test("[control:app-upload-stop] a closed upload saves nothing, also when its bytes are on the way, and the close names a stored file", async () => {
  const fileReceiver = createFileReceiver();
  await withApi(
    async (api, f) => {
      const file = fileOf(f);
      const secret = await start(api, file);
      const { body, line } = heldLine();
      const sending = Promise.resolve(api.put(secret, body));
      await untilTrue(() => fileReceiver.senders() === 1);
      expect(await api.send(CLOSE, closeOf(file))).toEqual({
        status: 200,
        body: { storedArtefactId: null },
      });
      const controller = await line;
      controller.enqueue(Buffer.from(TEXT.slice(1)));
      controller.close();
      expect(await answer(await sending)).toEqual(ENDED);
      expect(await answer(await api.put(secret, TEXT))).toEqual(ENDED);
      expect(api.objects()).toEqual([]);

      const stored = await answer(await api.put(await start(api, file), TEXT));
      expect(await api.send(CLOSE, closeOf(file))).toEqual({
        status: 200,
        body: { storedArtefactId: field(stored.body, "artefactId") },
      });
    },
    { fileReceiver },
  );
});

test("[control:app-upload-door-apart] a file of the app arrives while links have no slot and no space", async () => {
  const fileReceiver = createFileReceiver({
    limits: { ...RECEIVER_LIMITS, slotsOfLinks: 1, longestWaitMs: 20 },
  });
  await withApi(
    async (api, f) => {
      const ai = await agentToken(f);
      const links = [await api.secret(ai.token), await api.secret()] as const;
      const { body, line } = heldLine();
      const held = Promise.resolve(api.put(links[0], body));
      await untilTrue(() => fileReceiver.senders() === 1);
      expect((await api.put(links[1], TEXT)).status).toBe(503);
      expect((await api.put(await start(api, fileOf(f)), TEXT)).status).toBe(
        201,
      );
      (await line).error(new Error("reset"));
      expect((await held).status).toBe(400);
      expect((await api.put(links[1], TEXT)).status).toBe(402);
    },
    {
      fileReceiver,
      limits: { ...UPLOAD_LIMITS, bytesInOneDay: 10, bytesInOneWorkspace: 10 },
    },
  );
});

test("[control:app-upload-words] a refusal comes before the first byte and says what a person can do", () =>
  withApi(
    async (api, f) => {
      const day = await api.send(START, fileOf(f, { sizeBytes: 101 }));
      expect(day).toEqual({
        status: 402,
        body: {
          error: {
            code: "QUOTA_EXCEEDED",
            message:
              "You reached the limit of 300 MB in one day for files above 4 MB. Send a smaller file, or try again tomorrow.",
          },
        },
      });
      await start(api, fileOf(f, { sizeBytes: 1 }));
      const open = await api.send(START, fileOf(f, { sizeBytes: 1 }));
      expect(open.body.error).toMatchObject({
        code: "QUOTA_EXCEEDED",
        message: "10 of your files are on their way. Wait until one is there.",
      });
      expect(
        (await api.send(START, fileOf(f, { conversationId: randomUUID() })))
          .status,
      ).toBe(404);
    },
    {
      appLimits: {
        ...APP_UPLOAD_LIMITS,
        bytesInOneDay: 100,
        openForOneCaller: 1,
      },
    },
  ));

test("[control:app-upload-secret] the secret of an upload stands in no log and in no row", async () => {
  const lines: unknown[] = [];
  const written: string[] = [];
  const consoles = (["log", "warn", "error", "info"] as const).map((name) =>
    spyOn(console, name).mockImplementation((...values: unknown[]) => {
      written.push(formatWithOptions({ depth: 9 }, ...values));
    }),
  );
  try {
    await withApi(
      async (api, f) => {
        const secret = await start(api, fileOf(f));
        expect((await api.put(secret, TEXT)).status).toBe(201);
        const rows = await f.admin`select to_jsonb(a)::text as row
          from private.upload_addresses a where a.workspace_id = ${f.ws}
          union all select to_jsonb(e)::text from public.audit_events e where e.workspace_id = ${f.ws}`;
        expect(rows.length).toBeGreaterThan(1);
        const all = JSON.stringify([rows, lines, written]);
        expect(all).toContain("trip.txt");
        expect(all).not.toContain(secret);
      },
      { log: (line) => lines.push(line) },
    );
    expect(lines.length).toBeGreaterThan(0);
  } finally {
    for (const spy of consoles) spy.mockRestore();
  }
});
