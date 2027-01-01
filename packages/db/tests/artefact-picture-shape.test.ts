import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  generateArtefactId,
  generateArtefactVersionId,
  hashBearerToken,
  parseIdempotencyKey,
  parseMessageId,
  type ArtefactVersionId,
  type ConversationId,
  type ParticipantPrincipal,
  type Result,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  listConversationMessages,
  listThreadMessages,
  publishArtefactVersionInTx,
  recordArtefactPictureShapeInTx,
  withRlsTransaction,
  type ArtefactDbFailure,
  type ArtefactRefBlock,
  type ArtefactScanStatus,
  type RlsDb,
} from "../src";
import { first, fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  RUNTIME_URL,
  signHumanTestJwt,
} from "./test-env";
import { watchWire } from "./wire";

const PHOTO = { width: 3024, height: 4032 };
const NO_SHAPE = { width: null, height: null };
const UNAVAILABLE: Result<true, ArtefactDbFailure> = {
  ok: false,
  error: { _tag: "ArtefactUnavailable", reason: "artefact is unavailable" },
};

function withFiles(run: (f: Fixture) => Promise<void>) {
  return fixture(async (f) => {
    try {
      await run(f);
    } finally {
      await f.admin`update public.artefact_versions
        set scan_status = 'clean', scanned_at = now(), scan_lease_token = null, scan_lease_expires_at = null
        where workspace_id = ${f.ws} and scan_status in ('pending', 'scanning')`;
      await f.admin`update public.artefact_versions set storage_deleted_at = now()
        where workspace_id = ${f.ws} and scan_status = 'quarantined'`;
    }
  });
}

async function join(f: Fixture, participantId: string) {
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${f.ws}, ${f.conv}, ${participantId}, 'member')`;
}

async function member(f: Fixture) {
  const id = randomUUID();
  const user = randomUUID();
  await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
    values (${id}, ${f.ws}, 'human', 'member', ${user}, 'Bea')`;
  await join(f, id);
  return must(
    await authenticateHumanJwt(
      createTestHumanJwtVerifier(),
      createPgCredentialLookupStore(f.db),
      signHumanTestJwt(user),
      f.ws,
    ),
  );
}

async function agent(f: Fixture) {
  const id = randomUUID();
  const connection = randomUUID();
  await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id)
    values (${id}, ${f.ws}, 'agent', 'member', 'Codex', ${f.owner})`;
  await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
    values (${connection}, ${f.ws}, ${id}, 'mcp', 'codex')`;
  await join(f, id);
  return async (scopes: readonly string[]) => {
    const token = `nech_pat_${randomUUID()}`;
    await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
      values (${f.ws}, ${id}, ${connection}, 'machine', ${hashBearerToken(token)}, ${[...scopes]})`;
    return must(
      await authenticateBearerToken(
        createPgCredentialLookupStore(f.db),
        token,
        f.ws,
      ),
    );
  };
}

function record(
  f: Fixture,
  actor: ParticipantPrincipal,
  versionId: ArtefactVersionId,
  shape = PHOTO,
) {
  return withRlsTransaction(f.db, actor, (tx) =>
    recordArtefactPictureShapeInTx(tx, { versionId, ...shape }),
  );
}

async function upload(
  f: Fixture,
  actor: ParticipantPrincipal,
  shape: typeof PHOTO | null = null,
) {
  const versionId = generateArtefactVersionId();
  must(
    await withRlsTransaction(
      f.db,
      actor,
      async (tx): Promise<Result<unknown, ArtefactDbFailure>> => {
        const published = await publishArtefactVersionInTx(tx, {
          conversationId: f.conv,
          artefactId: generateArtefactId(),
          isNewArtefact: true,
          versionId,
          requestId: null,
          sourceMessageId: null,
          title: "Photo",
          description: null,
          filename: "photo.jpg",
          declaredMimeType: "image/jpeg",
          detectedMimeType: "image/jpeg",
          sizeBytes: 128,
          sha256: "a".repeat(64),
          idempotencyKey: must(parseIdempotencyKey(randomUUID())),
        });
        return published.ok && shape !== null
          ? recordArtefactPictureShapeInTx(tx, { versionId, ...shape })
          : published;
      },
    ),
  );
  return versionId;
}

async function shapeOf(f: Fixture, versionId: string) {
  return first(
    await f.admin`select picture_width as width, picture_height as height
      from public.artefact_versions where id = ${versionId}`,
  );
}

async function storeFile(
  f: Fixture,
  file: {
    readonly status: ArtefactScanStatus;
    readonly verdict?: string;
    readonly shape?: typeof PHOTO;
    readonly revoked?: "artefact" | "version";
  },
  conversationId: ConversationId = f.conv,
) {
  const artefactId = generateArtefactId();
  const versionId = generateArtefactVersionId();
  const ended = (part: "artefact" | "version") =>
    file.revoked === part
      ? { revoked_at: new Date(), revoked_by_participant_id: f.owner }
      : {};
  await f.admin`insert into public.artefacts ${f.admin({
    id: artefactId,
    workspace_id: f.ws,
    conversation_id: conversationId,
    created_by_participant_id: f.owner,
    title: "Photo",
    latest_version_number: 1,
    ...ended("artefact"),
  })}`;
  await f.admin`insert into public.artefact_versions ${f.admin({
    id: versionId,
    workspace_id: f.ws,
    conversation_id: conversationId,
    artefact_id: artefactId,
    version_number: 1,
    uploaded_by_participant_id: f.owner,
    filename: "photo.jpg",
    declared_mime_type: "image/jpeg",
    detected_mime_type: "image/jpeg",
    size_bytes: 128,
    sha256: "a".repeat(64),
    storage_bucket: "artefacts",
    storage_object_key: [f.ws, artefactId, versionId].join("/"),
    scan_status: file.status,
    scan_verdict: file.verdict ?? null,
    scanned_at: ["pending", "scanning"].includes(file.status)
      ? null
      : new Date(),
    scan_lease_token: file.status === "scanning" ? randomUUID() : null,
    scan_lease_expires_at:
      file.status === "scanning" ? new Date(Date.now() + 60_000) : null,
    picture_width: file.shape?.width ?? null,
    picture_height: file.shape?.height ?? null,
    idempotency_key: randomUUID(),
    payload_hash: "b".repeat(64),
    ...ended("version"),
  })}`;
  return {
    type: "artefact_ref",
    artefactId,
    versionId,
    versionNumber: 1,
    filename: "photo.jpg",
    detectedMimeType: "image/jpeg",
    sizeBytes: 128,
    sha256: "a".repeat(64),
  } satisfies ArtefactRefBlock;
}

async function say(
  f: Fixture,
  sequence: number,
  files: readonly ArtefactRefBlock[],
  conversationId: ConversationId = f.conv,
) {
  const id = must(parseMessageId(randomUUID()));
  const blocks = [
    { type: "text", text: "Look" },
    ...files.map((file) => ({ ...file })),
  ];
  await f.admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values (${id}, ${f.ws}, ${conversationId}, ${f.owner}, ${sequence}, ${id}, ${"0".repeat(64)}, ${f.admin.json(blocks)})`;
  return id;
}

async function filesOf(
  db: RlsDb,
  actor: ParticipantPrincipal,
  conversationId: ConversationId,
) {
  const feed = must(
    await listConversationMessages(db, actor, { conversationId, limit: 50 }),
  );
  return feed.messages.map((message) =>
    message.blocks.filter((block) => block.type === "artefact_ref"),
  );
}

test("each kind of uploader writes the shape in the transaction of the upload", () =>
  withFiles(async (f) => {
    const signIn = await agent(f);
    const uploaders = [
      f.human,
      await member(f),
      await signIn(["artefacts:write"]),
      (await f.joinContact()).principal,
    ];
    for (const uploader of uploaders) {
      const versionId = await upload(f, uploader, PHOTO);
      expect([uploader.kind, await shapeOf(f, versionId)]).toEqual([
        uploader.kind,
        PHOTO,
      ]);
    }
  }));

test("nobody writes the shape of a file that somebody else sent", () =>
  withFiles(async (f) => {
    const uploader = await member(f);
    const signIn = await agent(f);
    const versionId = await upload(f, uploader);
    const others = [
      f.human,
      await member(f),
      await signIn(["artefacts:read", "artefacts:write"]),
      (await f.joinContact()).principal,
    ];
    for (const other of others)
      expect([other.kind, await record(f, other, versionId)]).toEqual([
        other.kind,
        UNAVAILABLE,
      ]);
    await fixture(async (elsewhere) => {
      expect(await record(f, elsewhere.human, versionId)).toEqual(UNAVAILABLE);
    });
    expect(await shapeOf(f, versionId)).toEqual(NO_SHAPE);
    expect(await record(f, uploader, versionId)).toEqual({
      ok: true,
      value: true,
    });
  }));

test("a token that cannot send files writes no shape for its own Participant", () =>
  withFiles(async (f) => {
    const signIn = await agent(f);
    const versionId = await upload(f, await signIn(["artefacts:write"]));
    const reader = await signIn(["artefacts:read"]);
    expect(await record(f, reader, versionId)).toEqual(UNAVAILABLE);
    expect(await shapeOf(f, versionId)).toEqual(NO_SHAPE);
  }));

test("the first shape stays, and a file after the check takes none", () =>
  withFiles(async (f) => {
    const once = await upload(f, f.human, PHOTO);
    expect(await record(f, f.human, once, { width: 1, height: 1 })).toEqual(
      UNAVAILABLE,
    );
    expect(await shapeOf(f, once)).toEqual(PHOTO);
    for (const status of [
      "scanning",
      "clean",
      "quarantined",
      "scan_failed",
    ] as const) {
      const { versionId } = await storeFile(f, { status, verdict: "verdict" });
      expect([status, await record(f, f.human, versionId)]).toEqual([
        status,
        UNAVAILABLE,
      ]);
      expect(await shapeOf(f, versionId)).toEqual(NO_SHAPE);
    }
  }));

test("a side has 1 to 50,000,000 points", () =>
  withFiles(async (f) => {
    const versionId = await upload(f, f.human);
    for (const [width, height] of [
      [0, 1],
      [1, 0],
      [-1, 1],
      [50_000_001, 1],
      [1, 50_000_001],
    ] as const)
      expect(await record(f, f.human, versionId, { width, height })).toEqual({
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid artefact publish input",
        },
      });
    const missing = await f.tenant(
      async (tx) =>
        await tx`select
          (select outcome from private.record_artefact_picture_shape_in_tx(${versionId}, null, 1)) as width,
          (select outcome from private.record_artefact_picture_shape_in_tx(${versionId}, 1, null)) as height,
          (select outcome from private.record_artefact_picture_shape_in_tx(null, 1, 1)) as version`,
    );
    expect(first(missing)).toEqual({
      width: "invalid_input",
      height: "invalid_input",
      version: "invalid_input",
    });
    expect(await shapeOf(f, versionId)).toEqual(NO_SHAPE);
    const longest = { width: 1, height: 50_000_000 };
    expect((await record(f, f.human, versionId, longest)).ok).toBe(true);
    expect(await shapeOf(f, versionId)).toEqual(longest);
  }));

test("the table freezes the shape, also for a direct write", () =>
  withFiles(async (f) => {
    const change = async (
      versionId: string,
      width: number | null,
      height: number | null,
    ) => {
      await f.admin`update public.artefact_versions set picture_width = ${width}, picture_height = ${height} where id = ${versionId}`;
    };
    const { versionId } = await storeFile(f, { status: "pending" });
    for (const [width, height] of [
      [5, null],
      [null, 5],
      [0, 5],
      [5, 50_000_001],
    ] as const)
      await expect(change(versionId, width, height)).rejects.toThrow(
        "artefact_versions_picture_shape_check",
      );
    await change(versionId, 5, 5);
    for (const [width, height] of [
      [6, 5],
      [5, 6],
      [null, null],
    ] as const)
      await expect(change(versionId, width, height)).rejects.toThrow(
        "artefact picture shape is immutable",
      );
    for (const status of [
      "scanning",
      "clean",
      "quarantined",
      "scan_failed",
    ] as const) {
      const checked = await storeFile(f, { status, verdict: "verdict" });
      await expect(change(checked.versionId, 5, 5)).rejects.toThrow(
        "artefact picture shape is immutable",
      );
    }
  }));

test("a Message says the state and the shape of each file that it shows", () =>
  withFiles(async (f) => {
    const cases = [
      [{ status: "pending", shape: PHOTO }, "checking"],
      [{ status: "scanning" }, "checking"],
      [{ status: "clean", shape: PHOTO }, "ready"],
      [{ status: "clean" }, "ready"],
      [
        {
          status: "quarantined",
          verdict: "MIME_SPOOFING_DETECTED:image/jpeg!=text/html",
        },
        "wrong_type",
      ],
      [{ status: "quarantined", verdict: "MALWARE_EXECUTABLE_PE" }, "program"],
      [
        { status: "quarantined", verdict: "MALWARE_EICAR_TEST_SIGNATURE" },
        "virus",
      ],
      [
        { status: "scan_failed", verdict: "scanner_unavailable" },
        "check_failed",
      ],
      [{ status: "clean", revoked: "version", shape: PHOTO }, "revoked"],
      [{ status: "clean", revoked: "artefact" }, "revoked"],
    ] as const;
    const stored: ArtefactRefBlock[] = [];
    const shown: ArtefactRefBlock[] = [];
    for (const [file, state] of cases) {
      const block = await storeFile(f, file);
      stored.push(block);
      shown.push({
        ...block,
        state,
        ...("shape" in file ? { picture: file.shape } : {}),
      });
    }
    const id = await say(f, 1000, stored);
    expect(await filesOf(f.db, f.human, f.conv)).toEqual([shown]);
    const thread = must(await listThreadMessages(f.db, f.human, f.conv, id));
    expect(thread.root.blocks.slice(1)).toEqual(shown);
    expect(
      first(
        await f.admin`select blocks from public.messages where id = ${id}`,
      ).blocks.slice(1),
    ).toEqual(stored);
  }));

test("a caller who cannot read a file gets the block with no state", () =>
  withFiles(async (f) => {
    const signIn = await agent(f);
    const guest = (await f.joinContact()).principal;
    const attached = await storeFile(f, { status: "clean", shape: PHOTO });
    const outside = await storeFile(f, { status: "clean", shape: PHOTO });
    await f.post(null, f.conv, [attached.versionId]);
    await say(f, 1000, [outside]);
    const state = {
      state: "ready",
      picture: PHOTO,
    } satisfies Partial<ArtefactRefBlock>;

    const reader = await signIn(["messages:read", "artefacts:read"]);
    expect(await filesOf(f.db, reader, f.conv)).toEqual([
      [{ ...attached, ...state }],
      [{ ...outside, ...state }],
    ]);
    expect(
      await filesOf(f.db, await signIn(["messages:read"]), f.conv),
    ).toEqual([[attached], [outside]]);
    expect(await filesOf(f.db, guest, f.conv)).toEqual([
      [{ ...attached, ...state }],
      [outside],
    ]);
  }));

test("a page asks one time for all its files, and a page with no file does not ask", () =>
  withFiles(async (f) => {
    const words = await f.channel();
    const pictures = await f.channel();
    for (const sequence of [1, 2, 3]) {
      await say(f, sequence, [], words);
      await say(
        f,
        sequence,
        [
          await storeFile(f, { status: "clean" }, pictures),
          await storeFile(f, { status: "clean" }, pictures),
        ],
        pictures,
      );
    }
    const wire = watchWire(RUNTIME_URL);
    const db = createRlsDb({ connectionString: wire.url, max: 1 });
    const tripsOf = async (conversationId: ConversationId) => {
      await filesOf(db, f.human, conversationId);
      await filesOf(db, f.human, conversationId);
      wire.reset();
      const files = await filesOf(db, f.human, conversationId);
      expect(wire.mostInFlight()).toBe(1);
      return { files: files.flat().length, trips: wire.trips() };
    };
    try {
      const before = await tripsOf(words);
      expect(before.files).toBe(0);
      expect(await tripsOf(pictures)).toEqual({
        files: 6,
        trips: before.trips + 1,
      });
    } finally {
      await db.close();
      wire.stop();
    }
  }));
