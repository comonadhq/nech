import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  createUploadAddressTokens,
  generateArtefactVersionId,
  hashBearerToken,
  openUploadAddress,
  parseConversationId,
  parseIdempotencyKey,
  type ArtefactVersionId,
  type IdempotencyKey,
  type OpenedUploadAddress,
  type ParticipantPrincipal,
  type Result,
} from "@nech/auth";
import type { UploadLimit, UploadLimits } from "@nech/domain";
import {
  beginUploadTryInTx,
  closeAppUploadInTx,
  closeUploadAddressInTx,
  createComplianceWorkerTransaction,
  createPgCredentialLookupStore,
  createRlsDb,
  createUploadAddressInTx,
  listEndedUploadAddressesInTx,
  lookupUploadAddress,
  startAppUploadInTx,
  storeUploadInTx,
  takeUploadTryInTx,
  withRlsTransaction,
  type ArtefactDbFailure,
  type RlsTx,
  type StartAppUploadRecord,
  type StartedAppUpload,
} from "../src";
import { sql } from "drizzle-orm";
import { first, fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
  WORKER_RUNTIME_URL,
} from "./test-env";

const TOKENS = createUploadAddressTokens();
const MIB = 1_048_576;
const FILM = 25 * MIB;
const LIMITS: UploadLimits = {
  openForOneCaller: 10,
  filesInOneDay: 200,
  bytesInOneDay: 300 * MIB,
  bytesInOneDayOfOneGuest: 50 * MIB,
  bytesInOneWorkspace: 200 * MIB,
  bytesOfGuestsInOneWorkspace: 100 * MIB,
  bytesInAllWorkspaces: 1_000_000_000_000,
};
const GONE = {
  ok: false,
  error: {
    _tag: "ArtefactUnavailable",
    reason: "upload address is unavailable",
  },
} as const;
const NOT_FOUND = {
  ok: false,
  error: { _tag: "Unauthenticated", reason: "upload address not found" },
} as const;
const reached = (limit: UploadLimit) =>
  ({
    ok: false,
    error: {
      _tag: "QuotaExceeded",
      reason: `upload limit reached: ${limit}`,
      refusal: { kind: "uploads", limit },
    },
  }) as const;
const newKey = (): IdempotencyKey => must(parseIdempotencyKey(randomUUID()));

function withUploads(run: (f: Fixture) => Promise<void>) {
  return fixture(async (f) => {
    try {
      await run(f);
    } finally {
      await f.admin`delete from private.upload_addresses where workspace_id = ${f.ws}`;
      await f.admin`update public.usage_storage set used_bytes = 0 where workspace_id = ${f.ws}`;
      await f.admin`update public.artefact_versions
        set scan_status = 'clean', scanned_at = now(), scan_lease_token = null, scan_lease_expires_at = null
        where workspace_id = ${f.ws} and scan_status in ('pending', 'scanning')`;
    }
  });
}

type Started = StartedAppUpload & { readonly rawToken: string };

const uploadOf = (
  f: Fixture,
  overrides: Partial<StartAppUploadRecord>,
): StartAppUploadRecord => ({
  tokenHash: TOKENS.make().tokenHash,
  requestKey: newKey(),
  conversationId: f.conv,
  title: "Film of the trip",
  description: null,
  filename: "trip.mp4",
  declaredMimeType: "video/mp4",
  sizeBytes: FILM,
  lifeSeconds: 900,
  limits: LIMITS,
  ...overrides,
});

async function start(
  f: Fixture,
  overrides: Partial<StartAppUploadRecord> = {},
  owner: ParticipantPrincipal = f.human,
): Promise<Result<Started, unknown>> {
  const token = TOKENS.make();
  const started = await withRlsTransaction(f.db, owner, (tx) =>
    startAppUploadInTx(
      tx,
      uploadOf(f, { ...overrides, tokenHash: token.tokenHash }),
    ),
  );
  return started.ok
    ? { ok: true, value: { ...started.value, rawToken: token.rawToken } }
    : started;
}

const close = (
  f: Fixture,
  requestKey: IdempotencyKey,
  owner: ParticipantPrincipal = f.human,
  conversationId = f.conv,
) =>
  withRlsTransaction(f.db, owner, (tx) =>
    closeAppUploadInTx(tx, { conversationId, requestKey }),
  );

const open = (f: Fixture, rawToken: string) =>
  openUploadAddress(
    (hash, grace) => lookupUploadAddress(f.db, hash, grace),
    rawToken,
    0,
  );

async function begin(
  f: Fixture,
  address: OpenedUploadAddress,
  sizeBytes = FILM,
  limits = LIMITS,
): Promise<Result<ArtefactVersionId, ArtefactDbFailure>> {
  const versionId = generateArtefactVersionId();
  const begun = await withRlsTransaction(
    f.db,
    address.principal,
    async (tx): Promise<Result<true, ArtefactDbFailure>> => {
      const taken = await takeUploadTryInTx(tx, address.addressId);
      return taken.ok
        ? beginUploadTryInTx(tx, {
            addressId: address.addressId,
            versionId,
            sizeBytes,
            limits,
          })
        : taken;
    },
  );
  return begun.ok ? { ok: true, value: versionId } : begun;
}

function store(
  f: Fixture,
  address: OpenedUploadAddress,
  versionId: ArtefactVersionId,
  file: {
    readonly sizeBytes?: number;
    readonly key?: IdempotencyKey;
    readonly limits?: UploadLimits;
    readonly beforeCommit?: () => Promise<unknown>;
  } = {},
) {
  return withRlsTransaction(
    f.db,
    address.principal,
    async (tx): Promise<Result<{ versionId: string }, ArtefactDbFailure>> => {
      const stored = await storeUploadInTx(
        tx,
        {
          conversationId: address.conversationId,
          artefactId: address.artefactId,
          isNewArtefact: true,
          versionId,
          requestId: null,
          sourceMessageId: null,
          title: address.title,
          description: address.appUpload?.description ?? null,
          filename: address.filename,
          declaredMimeType: address.declaredMimeType,
          detectedMimeType: "video/mp4",
          sizeBytes: file.sizeBytes ?? FILM,
          sha256: "a".repeat(64),
          idempotencyKey:
            file.key ??
            must(
              parseIdempotencyKey(
                address.appUpload?.requestKey ??
                  `upload-address:${address.addressId}`,
              ),
            ),
          picture: null,
          uploadAddressId: address.addressId,
        },
        file.limits ?? LIMITS,
      );
      if (!stored.ok) return stored;
      await file.beforeCommit?.();
      return {
        ok: true,
        value: { versionId: stored.value.published.version.id },
      };
    },
  );
}

async function send(
  f: Fixture,
  overrides: Partial<StartAppUploadRecord> = {},
  owner: ParticipantPrincipal = f.human,
) {
  const started = must(await start(f, overrides, owner));
  const address = must(await open(f, started.rawToken));
  const sizeBytes = overrides.sizeBytes ?? FILM;
  const versionId = must(await begin(f, address, sizeBytes));
  must(await store(f, address, versionId, { sizeBytes }));
  return { address, versionId };
}

async function makeLink(
  f: Fixture,
  owner: ParticipantPrincipal,
  limits: UploadLimits = LIMITS,
) {
  const token = TOKENS.make();
  const made = await withRlsTransaction(f.db, owner, (tx) =>
    createUploadAddressInTx(tx, {
      tokenHash: token.tokenHash,
      conversationId: f.conv,
      title: "Plan",
      filename: "plan.pdf",
      declaredMimeType: "application/pdf",
      lifeSeconds: 900,
      limits,
    }),
  );
  return made.ok ? { ok: true as const, value: token.rawToken } : made;
}

async function agent(f: Fixture) {
  const id = randomUUID();
  const connection = randomUUID();
  await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id)
    values (${id}, ${f.ws}, 'agent', 'member', 'Codex', ${f.owner})`;
  await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
    values (${connection}, ${f.ws}, ${id}, 'mcp', 'codex')`;
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${f.ws}, ${f.conv}, ${id}, 'member')`;
  const token = `nech_pat_${randomUUID()}`;
  await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
    values (${f.ws}, ${id}, ${connection}, 'machine', ${hashBearerToken(token)}, array['artefacts:write'])`;
  return must(
    await authenticateBearerToken(
      createPgCredentialLookupStore(f.db),
      token,
      f.ws,
    ),
  );
}

async function person(f: Fixture, isMember: boolean) {
  const id = randomUUID();
  const user = randomUUID();
  await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
    values (${id}, ${f.ws}, 'human', 'admin', ${user}, 'Bea')`;
  if (isMember)
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${f.ws}, ${f.conv}, ${id}, 'member')`;
  return must(
    await authenticateHumanJwt(
      createTestHumanJwtVerifier(),
      createPgCredentialLookupStore(f.db),
      signHumanTestJwt(user),
      f.ws,
    ),
  );
}

const countRows = async (f: Fixture) =>
  first(
    await f.admin<{ files: number; open: number; all: number }[]>`select
      (select count(*)::int from public.artefact_versions where workspace_id = ${f.ws}) as files,
      (select count(*)::int from private.upload_addresses
        where workspace_id = ${f.ws} and used_at is null and closed_at is null) as open,
      (select count(*)::int from private.upload_addresses where workspace_id = ${f.ws}) as all`,
  );

async function untilOneWaits(f: Fixture, name: string) {
  const deadline = performance.now() + 4_000;
  while (performance.now() < deadline) {
    const { waiting } = first(
      await f.admin<{ waiting: number }[]>`select count(*)::int as waiting
        from pg_stat_activity
       where query like ${`%private.${name}(%`}
         and pid <> pg_backend_pid()
         and cardinality(pg_blocking_pids(pid)) > 0`,
    );
    if (waiting > 0) return;
  }
  throw new Error(`nobody waits in ${name}`);
}

test("[control:app-upload-start] a person starts an upload, and its secret opens one place for one file of this size", () =>
  withUploads(async (f) => {
    const requestKey = newKey();
    const started = must(
      await start(f, { requestKey, description: " Three days in Wales " }),
    );
    if (started._tag !== "Started") throw new Error(started._tag);
    expect(must(await open(f, started.rawToken))).toMatchObject({
      addressId: started.addressId,
      artefactId: started.artefactId,
      conversationId: f.conv,
      title: "Film of the trip",
      filename: "trip.mp4",
      state: "open",
      appUpload: {
        requestKey,
        sizeBytes: FILM,
        description: "Three days in Wales",
      },
      principal: { kind: "human", scopes: ["artefacts:write"] },
    });
    const link = must(await makeLink(f, f.human));
    expect(must(await open(f, link)).appUpload).toBeNull();
  }));

test("[control:app-upload-old-api] the lookup of the last release finds a link and no upload of the app", () =>
  withUploads(async (f) => {
    const app = must(await start(f)).rawToken;
    const link = must(await makeLink(f, f.human));
    const found = async (rawToken: string) =>
      (
        await f.runtime`select state from private.read_upload_address(${hashBearerToken(rawToken)}::text, 0)`
      ).map(({ state }) => state);
    expect([await found(link), await found(app)]).toEqual([["open"], []]);
  }));

test("[control:app-upload-refused] an AI, a stranger to the chat and a wrong size get no address", () =>
  withUploads(async (f) => {
    const ai = await agent(f);
    expect(await start(f, {}, ai)).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
    expect(await close(f, newKey(), ai)).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
    expect(await start(f, {}, await person(f, false))).toMatchObject({
      ok: false,
      error: { _tag: "ConversationUnavailable" },
    });
    for (const sizeBytes of [0, FILM + 1])
      expect(await start(f, { sizeBytes })).toMatchObject({
        ok: false,
        error: { _tag: "InvalidInput" },
      });
    await f.admin`update public.conversations set archived_at = now() where id = ${f.conv}`;
    expect(await start(f)).toMatchObject({
      ok: false,
      error: { _tag: "Conflict" },
    });
    expect(await countRows(f)).toEqual({ files: 0, open: 0, all: 0 });
  }));

test("[control:app-upload-day] a person has one amount for a day, and an open upload keeps its part of it", () =>
  withUploads(async (f) => {
    const limits = { ...LIMITS, bytesInOneDay: 3 * FILM };
    const keys = [newKey(), newKey(), newKey()];
    const answers = await Promise.all(
      [...keys, newKey()].map((requestKey) => start(f, { requestKey, limits })),
    );
    expect(answers.filter(({ ok }) => ok)).toHaveLength(3);
    expect(answers.filter(({ ok }) => !ok)).toEqual([reached("day")]);
    const [won] = answers.flatMap((answer, index) =>
      answer.ok ? [keys[index]] : [],
    );
    if (won === undefined) throw new Error("no upload started");
    must(await close(f, won));
    must(await start(f, { limits }));
    expect(await start(f, { limits, sizeBytes: 1 })).toEqual(reached("day"));
    await f.admin`update private.upload_addresses
      set created_at = now() - interval '20 minutes', expires_at = now() - interval '4 minutes'
      where workspace_id = ${f.ws}`;
    must(await start(f, { limits }));
  }));

test("[control:app-upload-day-last] an upload with the last bytes of the day can store its file", () =>
  withUploads(async (f) => {
    const limits = { ...LIMITS, bytesInOneDay: FILM };
    const started = must(await start(f, { limits }));
    const address = must(await open(f, started.rawToken));
    const versionId = must(await begin(f, address, FILM, limits));
    must(await store(f, address, versionId, { limits }));
    expect(await start(f, { limits, sizeBytes: 1 })).toEqual(reached("day"));
  }));

test("[control:app-upload-day-stored] a stored file counts with its own size for the day, also when somebody took it back", () =>
  withUploads(async (f) => {
    const limits = { ...LIMITS, bytesInOneDay: FILM };
    const { address } = await send(f, { sizeBytes: 10 * MIB, limits });
    await f.tenant(
      (tx) =>
        tx`select outcome from private.revoke_artefact_in_tx(${address.artefactId}, null, 'wrong file')`,
    );
    expect(await start(f, { limits, sizeBytes: 15 * MIB + 1 })).toEqual(
      reached("day"),
    );
    must(await start(f, { limits, sizeBytes: 15 * MIB }));
  }));

test("[control:app-upload-person] the amount of one day is for the person in all Workspaces, and a different person has their own", () =>
  withUploads((f) =>
    withUploads(async (second) => {
      const limits = { ...LIMITS, bytesInOneDay: FILM };
      const token = signHumanTestJwt(f.user);
      const participant = randomUUID();
      await second.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
        values (${participant}, ${second.ws}, 'human', 'member', ${f.user}, 'Ada')`;
      await second.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values (${second.ws}, ${second.conv}, ${participant}, 'member')`;
      const samePerson = must(
        await authenticateHumanJwt(
          createTestHumanJwtVerifier(),
          createPgCredentialLookupStore(second.db),
          token,
          second.ws,
        ),
      );
      await send(f, { limits, sizeBytes: 10 * MIB });
      must(await start(second, { limits, sizeBytes: 15 * MIB }, samePerson));
      expect(await start(f, { limits, sizeBytes: 1 })).toEqual(reached("day"));
      expect(await start(second, { limits, sizeBytes: 1 }, samePerson)).toEqual(
        reached("day"),
      );
      must(await start(second, { limits }));

      for (const place of [f, second])
        await place.admin`delete from private.upload_addresses where workspace_id = ${place.ws}`;
      const last = { limits: { ...LIMITS, bytesInOneDay: FILM } };
      const inside = Promise.withResolvers<void>();
      const held = withRlsTransaction(f.db, f.human, async (tx) => {
        const started = await startAppUploadInTx(tx, uploadOf(f, last));
        inside.resolve();
        await untilOneWaits(second, "start_app_upload_in_tx");
        return started;
      });
      await inside.promise;
      expect(
        await start(second, { ...last, sizeBytes: 1 }, samePerson),
      ).toEqual(reached("day"));
      must(await held);
    }),
  ));

test("[control:app-upload-limits] open uploads, starts and the space of all have a limit", () =>
  withUploads(async (f) => {
    const two = { ...LIMITS, openForOneCaller: 2 };
    const key = newKey();
    must(await start(f, { requestKey: key, limits: two, sizeBytes: 1 }));
    must(await start(f, { limits: two, sizeBytes: 1 }));
    expect(await start(f, { limits: two, sizeBytes: 1 })).toEqual(
      reached("open_addresses"),
    );
    must(await start(f, { requestKey: key, limits: two, sizeBytes: 1 }));
    expect(
      await start(f, {
        limits: { ...LIMITS, filesInOneDay: 3 },
        sizeBytes: 1,
      }),
    ).toEqual(reached("day"));
    expect(
      await start(f, { limits: { ...LIMITS, bytesInAllWorkspaces: 1 } }),
    ).toEqual(reached("all_workspaces"));
  }));

test("[control:app-upload-apart] files of the app and files through a link have their own limits", () =>
  withUploads(async (f) => {
    const limits = {
      ...LIMITS,
      bytesInOneDay: FILM,
      bytesInOneWorkspace: FILM,
      openForOneCaller: 1,
      filesInOneDay: 1,
    };
    await send(f, { limits });
    const link = must(await makeLink(f, f.human, limits));
    const address = must(await open(f, link));
    const versionId = must(await begin(f, address, FILM, limits));
    must(await store(f, address, versionId, { limits }));
    expect(await makeLink(f, f.human, limits)).toEqual(reached("day"));
    must(
      await start(f, {
        limits: { ...limits, bytesInOneDay: 2 * FILM, filesInOneDay: 2 },
      }),
    );
  }));

test("[control:app-upload-guest] the bytes of a guest count together with the links of this guest", () =>
  withUploads(async (f) => {
    const guest = (await f.joinContact()).principal;
    const limits = { ...LIMITS, bytesInOneDay: 10 * MIB };
    const link = must(await open(f, must(await makeLink(f, guest, limits))));
    const versionId = must(await begin(f, link, 6 * MIB, limits));
    must(await store(f, link, versionId, { sizeBytes: 6 * MIB, limits }));
    const more = { limits, sizeBytes: 4 * MIB + 1 };
    expect(await start(f, more, guest)).toEqual(reached("day"));
    must(await start(f, { limits, sizeBytes: 4 * MIB }, guest));
    expect(
      await start(
        f,
        {
          limits: { ...LIMITS, bytesOfGuestsInOneWorkspace: 6 * MIB },
          sizeBytes: 1,
        },
        guest,
      ),
    ).toEqual(reached("guests"));
  }));

test("[control:app-upload-again] a new start with the same key ends the old secret, and a stored file comes back without a new address", () =>
  withUploads(async (f) => {
    const requestKey = newKey();
    const old = must(await start(f, { requestKey }));
    const oldAddress = must(await open(f, old.rawToken));
    const versionOfOld = must(await begin(f, oldAddress));
    const next = must(await start(f, { requestKey }));
    expect(await open(f, old.rawToken)).toEqual(NOT_FOUND);
    expect(await begin(f, oldAddress)).toEqual(GONE);
    expect(await store(f, oldAddress, versionOfOld)).toEqual(GONE);

    const address = must(await open(f, next.rawToken));
    const versionId = must(await begin(f, address));
    must(await store(f, address, versionId));
    const again = must(await start(f, { requestKey }));
    expect(again).toMatchObject({
      _tag: "Stored",
      artefactId: address.artefactId,
      versionId,
    });
    expect(await open(f, again.rawToken)).toEqual(NOT_FOUND);
    expect(await start(f, { requestKey, filename: "b.mp4" })).toMatchObject({
      ok: false,
      error: { _tag: "IdempotencyConflict" },
    });
    must(
      await start(f, {
        requestKey,
        limits: { ...LIMITS, bytesInAllWorkspaces: 1 },
      }),
    );
    expect(await countRows(f)).toEqual({ files: 1, open: 0, all: 2 });
    await f.admin`update public.conversation_members set revoked_at = now()
      where conversation_id = ${f.conv} and participant_id = ${f.owner}`;
    expect(await start(f, { requestKey })).toMatchObject({
      ok: false,
      error: { _tag: "ConversationUnavailable" },
    });
  }));

test("[control:app-upload-again-at-once] five starts with one key at the same moment leave one open address", () =>
  withUploads(async (f) => {
    const requestKey = newKey();
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => start(f, { requestKey })),
    );
    const opened = await Promise.all(
      answers.map((answer) => open(f, must(answer).rawToken)),
    );
    expect(opened.filter(({ ok }) => ok)).toHaveLength(1);
    expect(await countRows(f)).toEqual({ files: 0, open: 1, all: 5 });
  }));

test("[control:app-upload-race] a new start waits for a file that Nech stores at this moment, and then it finds this file", () =>
  withUploads(async (f) => {
    const requestKey = newKey();
    const address = must(
      await open(f, must(await start(f, { requestKey })).rawToken),
    );
    const versionId = must(await begin(f, address));
    const inside = Promise.withResolvers<void>();
    const stored = store(f, address, versionId, {
      beforeCommit: async () => {
        inside.resolve();
        await untilOneWaits(f, "start_app_upload_in_tx");
      },
    });
    await inside.promise;
    expect(must(await start(f, { requestKey }))).toMatchObject({
      _tag: "Stored",
      versionId,
    });
    must(await stored);
    expect(await countRows(f)).toEqual({ files: 1, open: 0, all: 1 });
  }));

test("[control:app-upload-close] a closed upload stores nothing, and the close names a file that is already there", () =>
  withUploads(async (f) => {
    const requestKey = newKey();
    const started = must(await start(f, { requestKey }));
    const address = must(await open(f, started.rawToken));
    const versionId = must(await begin(f, address));
    const other = await person(f, true);
    const nothing = {
      ok: true,
      value: { storedArtefactId: null, isMember: true },
    } as const;
    expect(await close(f, requestKey, other)).toEqual(nothing);
    must(await open(f, started.rawToken));
    expect(await close(f, requestKey)).toEqual(nothing);
    expect(await open(f, started.rawToken)).toEqual(NOT_FOUND);
    expect(await begin(f, address)).toEqual(GONE);
    expect(await store(f, address, versionId)).toEqual(GONE);
    expect((await countRows(f)).files).toBe(0);

    const kept = newKey();
    const sent = await send(f, { requestKey: kept });
    expect(await close(f, kept)).toEqual({
      ok: true,
      value: { storedArtefactId: sent.address.artefactId, isMember: true },
    });
    expect(await close(f, kept, other)).toEqual(nothing);
  }));

test("[control:app-upload-close-former] a person who left the chat can end an upload, and hears only that they are not in the chat", () =>
  withUploads(async (f) => {
    const [kept, open_, never] = [newKey(), newKey(), newKey()];
    await send(f, { requestKey: kept });
    must(await start(f, { requestKey: open_ }));
    const notInTheChat = {
      ok: true,
      value: { storedArtefactId: null, isMember: false },
    } as const;
    const noSuchChat = must(parseConversationId(randomUUID()));
    expect(await close(f, kept, f.human, noSuchChat)).toEqual(notInTheChat);
    await f.admin`update public.conversation_members set revoked_at = now()
      where conversation_id = ${f.conv} and participant_id = ${f.owner}`;
    for (const requestKey of [kept, open_, never])
      expect(await close(f, requestKey)).toEqual(notInTheChat);
    expect((await countRows(f)).open).toBe(0);
  }));

test("[control:app-upload-chats] the same key in two chats is two uploads", () =>
  withUploads(async (f) => {
    const requestKey = newKey();
    const elsewhere = await f.channel();
    const here = must(await start(f, { requestKey }));
    const there = must(
      await start(f, { requestKey, conversationId: elsewhere }),
    );
    must(await open(f, here.rawToken));
    must(await close(f, requestKey, f.human, elsewhere));
    must(await open(f, here.rawToken));
    expect(await open(f, there.rawToken)).toEqual(NOT_FOUND);
  }));

test("[control:app-upload-close-no-link] nobody closes a link with the key of an upload", () =>
  withUploads(async (f) => {
    const link = must(await makeLink(f, f.human));
    const { addressId } = must(await open(f, link));
    must(
      await close(f, must(parseIdempotencyKey(`upload-address:${addressId}`))),
    );
    must(await open(f, link));
  }));

test("[control:app-upload-waits] each step of an upload ends its wait, and a caller that disappears keeps no lock", () =>
  withUploads(async (f) => {
    const link = must(await open(f, must(await makeLink(f, f.human))));
    const versionId = generateArtefactVersionId();
    const steps: Record<
      string,
      (tx: RlsTx) => Promise<Result<unknown, ArtefactDbFailure>>
    > = {
      start: (tx) => startAppUploadInTx(tx, uploadOf(f, {})),
      close: (tx) =>
        closeAppUploadInTx(tx, {
          conversationId: f.conv,
          requestKey: newKey(),
        }),
      link: (tx) =>
        createUploadAddressInTx(tx, uploadOf(f, { limits: LIMITS })),
      try: (tx) => takeUploadTryInTx(tx, link.addressId),
      begin: (tx) =>
        beginUploadTryInTx(tx, {
          addressId: link.addressId,
          versionId,
          sizeBytes: 1,
          limits: LIMITS,
        }),
    };
    const found: Record<string, unknown> = {};
    for (const [name, step] of Object.entries(steps))
      found[name] = must(
        await withRlsTransaction(f.db, f.human, async (tx) => {
          const done = await step(tx);
          if (!done.ok) return done;
          const [row] = await tx.execute(
            sql`select concat_ws(' ', current_setting('lock_timeout'), current_setting('statement_timeout'), current_setting('idle_in_transaction_session_timeout')) as waits`,
          );
          return { ok: true, value: row?.waits };
        }),
      );
    expect(found).toEqual({
      start: "8s 10s 5s",
      close: "8s 10s 5s",
      link: "8s 10s 5s",
      try: "8s 10s 5s",
      begin: "8s 10s 5s",
    });
  }));

test("[control:app-upload-key] the address of an upload takes only the file with its own key", () =>
  withUploads(async (f) => {
    const address = must(await open(f, must(await start(f)).rawToken));
    const versionId = must(await begin(f, address));
    expect(await store(f, address, versionId, { key: newKey() })).toEqual(GONE);
    expect((await countRows(f)).files).toBe(0);
    must(await store(f, address, versionId));
  }));

test("[control:app-upload-no-link] a file of the app has no words about a link", () =>
  withUploads(async (f) => {
    const { address } = await send(f);
    const link = must(await open(f, must(await makeLink(f, f.human))));
    const versionId = must(await begin(f, link));
    must(await store(f, link, versionId));
    const owners = await f.tenant(
      (tx) =>
        tx`select artefact_id from private.upload_address_owners(array[${address.artefactId}, ${link.artefactId}]::uuid[])`,
    );
    expect(owners.map(({ artefact_id }) => artefact_id)).toEqual([
      link.artefactId,
    ]);
  }));

test("[control:app-upload-cleanup] the worker removes a closed upload with its bytes, and it keeps a stored one", () =>
  withUploads(async (f) => {
    const requestKey = newKey();
    const started = must(await start(f, { requestKey }));
    const address = must(await open(f, started.rawToken));
    const versionId = must(await begin(f, address));
    must(await close(f, requestKey));
    const stored = await send(f);
    await f.admin`update private.upload_addresses
      set created_at = now() - interval '27 hours', expires_at = now() - interval '26 hours'
      where workspace_id = ${f.ws}`;
    const db = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 1 });
    try {
      const transaction = createComplianceWorkerTransaction(db);
      const listed = await transaction((tx) =>
        listEndedUploadAddressesInTx(tx, {
          ageSeconds: 90_000,
          after: null,
          limit: 500,
        }),
      );
      const own = [address.addressId, stored.address.addressId];
      expect(listed.filter(({ addressId }) => own.includes(addressId))).toEqual(
        [
          {
            addressId: address.addressId,
            storageObjectKeys: [`${f.ws}/${address.artefactId}/${versionId}`],
          },
        ],
      );
      const outcomes: string[] = [];
      for (const addressId of own)
        outcomes.push(
          await transaction((tx) =>
            closeUploadAddressInTx(tx, addressId, 90_000),
          ),
        );
      expect(outcomes).toEqual(["deleted", "kept"]);
    } finally {
      await db.close();
    }
  }));
