import { randomUUID } from "node:crypto";
import { formatWithOptions } from "node:util";
import { expect, spyOn, test } from "bun:test";
import { hashBearerToken } from "@nech/auth";
import {
  APP_UPLOAD_LIMITS,
  MAX_ARTEFACT_UPLOAD_BYTES,
  UPLOAD_ADDRESS_TRIES,
  UPLOAD_LIMITS,
  isDeclaredMimeCompatible,
} from "@nech/domain";
import { answerOfStart } from "../../app/src/lib/large-upload-client";
import type { Fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import {
  phonePhoto,
  PLACE as PLACE_OF_PHONE,
} from "../../../packages/domain/tests/support/phone-photo";
import {
  createFileReceiver,
  RECEIVER_LIMITS,
  type FileReceiver,
} from "../src/file-receiver";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { field } from "./b17-connect-routes.test";
import {
  agentToken,
  answer,
  heldLine,
  PATH,
  photoWithPlace,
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

test("[control:app-upload-size-photo] a photo arrives with its own size, and Nech keeps it smaller without its place", () =>
  withApi(async (api, f) => {
    const photo = photoWithPlace();
    const file = fileOf(f, {
      filename: "trip.jpg",
      mimeType: "image/jpeg",
      sizeBytes: photo.length,
    });
    const stored = await answer(await api.put(await start(api, file), photo));
    expect(stored.status).toBe(201);
    expect(Number(stored.body.sizeBytes)).toBeLessThan(photo.length);
    const { replayed, ...known } = stored.body;
    expect(replayed).toBe(false);
    expect(await api.send(START, file)).toEqual({
      status: 201,
      body: { state: "stored", ...known },
    });
    await f.admin`update public.artefact_versions
      set scan_status = 'quarantined', scan_verdict = 'infected', scanned_at = now()
      where id = ${field(stored.body, "versionId")}`;
    expect((await api.send(START, file)).body.scanStatus).toBe("quarantined");
  }));

test("[control:large-page-archived] the page has its own words for an archived channel, from the real answer of the API", () =>
  withApi(async (api, f) => {
    await f.admin`update public.conversations set archived_at = now() where id = ${f.conv}`;
    const { status, body } = await api.send(START, fileOf(f));
    expect(answerOfStart(status, body)).toEqual({
      kind: "refused",
      reason: "This channel is archived, so nobody can send a file there",
    });
  }));

test("[control:large-page-took-back] the page knows a file that somebody took back, from the real answer of the API", () =>
  withApi(async (api, f) => {
    const file = fileOf(f);
    const stored = await answer(await api.put(await start(api, file), TEXT));
    await f.tenant(
      (tx) =>
        tx`select outcome from private.revoke_artefact_in_tx(${field(stored.body, "artefactId")}, null, 'wrong file')`,
    );
    const { status, body } = await api.send(START, file);
    expect(answerOfStart(status, body)).toEqual({ kind: "gone" });
  }));

test("[control:large-page-places] a large photo that a browser cannot open arrives without its place and with each pixel", () =>
  withApi(async (api, f) => {
    const pixels = Buffer.alloc(5_000_000, "pixels of the trip ");
    for (const [filename, mimeType, brands] of [
      ["trip.heic", "image/heic", "heic\0\0\0\0mif1heic"],
      ["trip.heif", "image/heif", "mif1\0\0\0\0mif1heic"],
      ["trip-2.heic", undefined, "heix\0\0\0\0mif1heix"],
      ["trip.avif", "image/avif", "avif\0\0\0\0avifmif1"],
    ] as const) {
      const { bytes } = phonePhoto({ brands, pixels });
      expect(bytes.includes(PLACE_OF_PHONE)).toBe(true);
      const secret = await start(
        api,
        fileOf(f, { filename, mimeType, sizeBytes: bytes.length }),
      );
      const before = new Set(api.objects());
      const stored = await answer(await api.put(secret, new Uint8Array(bytes)));
      expect([filename, stored.status]).toEqual([filename, 201]);
      const key = api.objects().find((known) => !before.has(known)) ?? "";
      const kept = Buffer.from(await api.objectBytes(key));
      expect(kept.length).toBe(bytes.length);
      expect(kept.includes(PLACE_OF_PHONE)).toBe(false);
      expect(kept.subarray(-pixels.length).equals(pixels)).toBe(true);
      const [row] = await f.admin`
        select declared_mime_type as declared, detected_mime_type as detected
        from public.artefact_versions where id = ${field(stored.body, "versionId")}`;
      expect(
        isDeclaredMimeCompatible(
          field(row, "declared"),
          field(row, "detected"),
        ),
      ).toBe(true);
    }
  }));

test("[control:app-upload-no-page] the page of a link shows nothing for the secret of the app", () =>
  withApi(async (api, f) => {
    const secret = await start(api, fileOf(f));
    const wrong = api.runtime.uploadAddressTokens.make().rawToken;
    expect(await answer(await api.look(wrong))).toEqual(ENDED);
    for (let turn = 0; turn <= UPLOAD_ADDRESS_TRIES; turn += 1)
      expect(await answer(await api.look(secret))).toEqual(ENDED);
    const [row] = await f.admin`select try_count from private.upload_addresses
      where workspace_id = ${f.ws}`;
    expect(row).toEqual({ try_count: 0 });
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
        body: { storedArtefactId: null, isMember: true },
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
        body: {
          storedArtefactId: field(stored.body, "artefactId"),
          isMember: true,
        },
      });
    },
    { fileReceiver },
  );
});

test("[control:app-upload-close-gone] a person without any access to the Workspace learns nothing about a stored file at the close", () =>
  withApi(async (api, f) => {
    const [kept, never] = [fileOf(f), fileOf(f)];
    expect((await api.put(await start(api, kept), TEXT)).status).toBe(201);
    await f.admin`update public.participants set revoked_at = now()
      where workspace_id = ${f.ws} and id = ${f.owner}`;
    const [ofKept, ofNever] = [
      await api.send(CLOSE, closeOf(kept)),
      await api.send(CLOSE, closeOf(never)),
    ];
    expect(ofKept).toEqual(ofNever);
    expect(ofKept.status).toBe(403);
    expect(ofKept.body).not.toHaveProperty("storedArtefactId");
  }));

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

test("[control:app-upload-early-start] a new start while Nech puts the old file into the storage ends the old file, and one file is there", async () => {
  const inStorage = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  await withApi(
    async (api, f) => {
      const file = fileOf(f);
      const sending = Promise.resolve(api.put(await start(api, file), TEXT));
      await inStorage.promise;
      const next = await start(api, file);
      goOn.resolve();
      expect((await sending).status).toBe(404);
      expect(api.objects()).toEqual([]);
      expect((await api.put(next, TEXT)).status).toBe(201);
      expect(api.objects()).toHaveLength(1);
    },
    {
      beforeStore: () => {
        inStorage.resolve();
        return goOn.promise;
      },
    },
  );
});

test("[control:app-upload-stop-line] a closed upload loses its slot while its line still sends", async () => {
  const inner = createFileReceiver();
  const nextQuestions: number[] = [];
  let beforeTheQuestion: () => Promise<unknown> = () => Promise.resolve();
  const fileReceiver: FileReceiver = {
    ...inner,
    receive: (request, options) => {
      nextQuestions.push(options.endsAt - Date.now());
      return inner.receive(request, {
        ...options,
        endsAt: Date.now(),
        askForMoreTime: async () => {
          await beforeTheQuestion();
          const moment = await options.askForMoreTime();
          nextQuestions.push((moment ?? 0) - Date.now());
          return moment === null ? null : Date.now() + 20;
        },
      });
    },
  };
  await withApi(
    async (api, f) => {
      const file = fileOf(f);
      const secret = await start(api, file);
      const { body } = heldLine();
      const sending = Promise.resolve(api.put(secret, body));
      await untilTrue(() => nextQuestions.length >= 3);
      expect(inner.senders()).toBe(1);
      for (const wait of nextQuestions) {
        expect(wait).toBeGreaterThan(0);
        expect(wait).toBeLessThanOrEqual(5_000);
      }
      beforeTheQuestion = () => api.send(CLOSE, closeOf(file));
      expect((await sending).status).toBe(404);
      expect(inner.senders()).toBe(0);
    },
    { fileReceiver },
  );
});

test("[control:app-upload-words-at-the-end] the limit of the day has the same words when it comes after the last byte", () =>
  withApi(
    async (api, f) => {
      const secret = await start(api, fileOf(f));
      await start(api, fileOf(f));
      await f.admin`update private.upload_addresses set declared_size_bytes = 1_000
        where workspace_id = ${f.ws} and token_hash <> ${hashBearerToken(secret)}`;
      expect(await answer(await api.put(secret, TEXT))).toMatchObject({
        status: 402,
        body: {
          error: {
            message: expect.stringContaining(
              "the limit of one day for files above 4 MB",
            ),
          },
        },
      });
    },
    { appLimits: { ...APP_UPLOAD_LIMITS, bytesInOneDay: 100 } },
  ));

test("[control:app-upload-letters] a letter that the database cannot store is a wrong input and no failure of Nech, also for a link", () =>
  withApi(async (api, f) => {
    for (const more of [
      { title: "Plan\0" },
      { description: "\0" },
      { idempotencyKey: "a\0b" },
    ])
      expect((await api.send(START, fileOf(f, more))).status).toBe(400);
    expect(
      (await api.send(CLOSE, { conversationId: f.conv, idempotencyKey: "\0" }))
        .status,
    ).toBe(400);
    const ai = await agentToken(f);
    const small = {
      conversationId: f.conv,
      idempotencyKey: "a",
      title: "Plan",
      filename: "plan.txt",
      encoding: "utf8",
      content: TEXT,
    };
    for (const more of [
      { title: "Plan\0" },
      { description: "\0" },
      { idempotencyKey: "a\0b" },
    ])
      expect(
        (await api.send("/v1/artefacts", { ...small, ...more }, ai.token))
          .status,
      ).toBe(400);
    expect(await api.make(ai.token, { title: "Plan\0" })).toEqual({
      status: 400,
      body: {
        error: {
          code: "INVALID_INPUT",
          message:
            "the title or the description has a character that Nech cannot store",
        },
      },
    });
  }));

test("[control:app-upload-questions] a question that fails does not stop the upload, the questions end with the bytes, and a link is not asked about", async () => {
  const inner = createFileReceiver();
  const questions = { app: 0, link: 0 };
  const ends: number[] = [];
  const fileReceiver: FileReceiver = {
    ...inner,
    receive: (request, options) => {
      const kind = options.sender.isLink ? "link" : "app";
      ends.push(options.endsAt - Date.now());
      return inner.receive(request, {
        ...options,
        endsAt: kind === "app" ? Date.now() : options.endsAt,
        askForMoreTime: async () => {
          questions[kind] += 1;
          const moment = await options.askForMoreTime();
          return moment === null ? null : Date.now() + 5;
        },
      });
    },
  };
  await withApi(
    async (api, f) => {
      const secret = await start(api, fileOf(f));
      const { body, line } = heldLine();
      const sending = Promise.resolve(api.put(secret, body));
      await untilTrue(() => questions.app > 1);
      api.breakLookups(true);
      const before = questions.app;
      await untilTrue(() => questions.app > before + 2);
      api.breakLookups(false);
      const controller = await line;
      controller.enqueue(Buffer.from(TEXT.slice(1)));
      controller.close();
      expect((await sending).status).toBe(201);
      const last = questions.app;
      await Bun.sleep(60);
      expect(questions.app).toBe(last);

      const link = await api.secret();
      expect((await api.put(link, TEXT)).status).toBe(201);
      expect(questions.link).toBe(0);
      expect(ends[0]).toBeLessThanOrEqual(5_000);
      expect(ends[1]).toBeGreaterThan(14 * 60_000);
    },
    { fileReceiver },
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
              "You reached the limit of one day for files above 4 MB. Send a smaller file, or try again tomorrow.",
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
