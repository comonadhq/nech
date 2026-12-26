import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  createUploadAddressTokens,
  generateArtefactVersionId,
  hashBearerToken,
  openUploadAddress,
  parseIdempotencyKey,
  type ArtefactVersionId,
  type ConversationId,
  type OpenedUploadAddress,
  type ParticipantPrincipal,
  type Result,
} from "@nech/auth";
import {
  beginUploadTryInTx,
  checkStorageLimitInTx,
  closeUploadAddressInTx,
  createComplianceWorkerTransaction,
  createPgCredentialLookupStore,
  createRlsDb,
  createUploadAddressInTx,
  hasStorageForInTx,
  getArtefactInTx,
  listArtefactsInTx,
  listEndedUploadAddressesInTx,
  lookupUploadAddress,
  prepareUploadInTx,
  resolveArtefactDownloadInTx,
  storeUploadInTx,
  takeUploadTryInTx,
  withRlsTransaction,
  type ArtefactDbFailure,
} from "../src";
import {
  UPLOAD_ADDRESS_TRIES,
  type UploadLimit,
  type UploadLimits,
} from "@nech/domain";
import { first, fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
  WORKER_RUNTIME_URL,
} from "./test-env";

const TOKENS = createUploadAddressTokens();
const MIB = 1_048_576;
const DAY_AND_AN_HOUR = 90_000;
const LIMITS: UploadLimits = {
  openForOneCaller: 10,
  filesInOneDay: 100,
  bytesInOneDay: 200 * MIB,
  bytesInOneDayOfOneGuest: 200 * MIB,
  bytesInOneWorkspace: 200 * MIB,
  bytesOfGuestsInOneWorkspace: 200 * MIB,
  bytesInAllWorkspaces: 900_000_000,
};
const ANOTHER_FILE = {
  ok: false,
  error: {
    _tag: "Conflict",
    reason: "the upload address already has a file",
  },
} as const;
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

function withAddresses(run: (f: Fixture) => Promise<void>) {
  return fixture(async (f) => {
    try {
      await run(f);
    } finally {
      await f.admin`delete from private.upload_addresses where workspace_id = ${f.ws}`;
      await f.admin`update public.artefact_versions
        set scan_status = 'clean', scanned_at = now(), scan_lease_token = null, scan_lease_expires_at = null
        where workspace_id = ${f.ws} and scan_status in ('pending', 'scanning')`;
    }
  });
}

function make(
  f: Fixture,
  owner: ParticipantPrincipal = f.human,
  overrides: Partial<{
    conversationId: ConversationId;
    lifeSeconds: number;
    limits: UploadLimits;
    title: string;
  }> = {},
) {
  const token = TOKENS.make();
  return withRlsTransaction(f.db, owner, (tx) =>
    createUploadAddressInTx(tx, {
      tokenHash: token.tokenHash,
      conversationId: f.conv,
      title: "Plan",
      filename: "plan.png",
      declaredMimeType: "image/png",
      lifeSeconds: 900,
      limits: LIMITS,
      ...overrides,
    }),
  ).then(
    (
      made,
    ): Result<
      { rawToken: string; expiresAt: Date; certainUntil: Date; id: string },
      unknown
    > =>
      made.ok
        ? {
            ok: true,
            value: {
              rawToken: token.rawToken,
              expiresAt: made.value.expiresAt,
              certainUntil: made.value.certainUntil,
              id: made.value.addressId,
            },
          }
        : made,
  );
}

function open(f: Fixture, rawToken: string, graceSeconds = 0) {
  return openUploadAddress(
    (hash, grace) => lookupUploadAddress(f.db, hash, grace),
    rawToken,
    graceSeconds,
  );
}

function begin(
  f: Fixture,
  address: OpenedUploadAddress,
  versionId: ArtefactVersionId,
  sizeBytes = 128,
  limits = LIMITS,
) {
  return withRlsTransaction(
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
}

function store(
  f: Fixture,
  address: OpenedUploadAddress,
  versionId: ArtefactVersionId,
  file: { filename?: string; sizeBytes?: number; letter?: string } = {},
  limits = LIMITS,
  beforeCommit: () => Promise<unknown> = async () => {},
  isNormalUpload = false,
) {
  return withRlsTransaction(
    f.db,
    address.principal,
    async (
      tx,
    ): Promise<
      Result<{ replayed: boolean; versionId: string }, ArtefactDbFailure>
    > => {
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
          description: null,
          filename: file.filename ?? address.filename,
          declaredMimeType: address.declaredMimeType,
          detectedMimeType: "image/png",
          sizeBytes: file.sizeBytes ?? 128,
          sha256: (file.letter ?? "a").repeat(64),
          idempotencyKey: must(
            parseIdempotencyKey(`upload-address:${address.addressId}`),
          ),
          picture: { width: 10, height: 10 },
          uploadAddressId: isNormalUpload ? null : address.addressId,
        },
        limits,
      );
      if (!stored.ok) return stored;
      if (!stored.value.published.replayed) await beforeCommit();
      return {
        ok: true,
        value: {
          replayed: stored.value.published.replayed,
          versionId: stored.value.published.version.id,
        },
      };
    },
  );
}

async function agent(
  f: Fixture,
  scopes: readonly string[] = ["artefacts:write"],
) {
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
    values (${f.ws}, ${id}, ${connection}, 'machine', ${hashBearerToken(token)}, ${[...scopes]})`;
  const principal = must(
    await authenticateBearerToken(
      createPgCredentialLookupStore(f.db),
      token,
      f.ws,
    ),
  );
  if (principal.kind !== "machine") throw new Error("expected an AI");
  return principal;
}

async function until(isReady: () => Promise<boolean>) {
  const deadline = performance.now() + 5_000;
  while (performance.now() < deadline) if (await isReady()) return;
  throw new Error("the second upload does not wait for the first");
}

async function waitingFor(f: Fixture, name: string) {
  return first(
    await f.admin<{ waiting: number }[]>`select count(*)::int as waiting
      from pg_stat_activity
     where query like ${`%private.${name}(%`}
       and pid <> pg_backend_pid()
       and cardinality(pg_blocking_pids(pid)) > 0`,
  ).waiting;
}

async function rowsOf(f: Fixture) {
  return first(
    await f.admin<{ files: number; versions: number }[]>`select
      (select count(*)::int from public.artefacts where workspace_id = ${f.ws}) as files,
      (select count(*)::int from public.artefact_versions where workspace_id = ${f.ws}) as versions`,
  );
}

test("[control:upload-address-owner] a person, an AI and a guest each make an address that acts only as its owner and only for uploads", () =>
  withAddresses(async (f) => {
    const guest = await f.joinContact();
    const owners = [
      { principal: f.human, name: "Ada", kind: "human" },
      {
        principal: await agent(f, ["artefacts:write", "messages:read"]),
        name: "Codex",
        kind: "agent",
      },
      {
        principal: guest.principal,
        name: "Support Bot",
        kind: "external_contact",
      },
    ];
    for (const owner of owners) {
      const made = must(await make(f, owner.principal));
      const address = must(await open(f, made.rawToken));
      expect(address).toMatchObject({
        conversationId: f.conv,
        conversationKind: "private_channel",
        conversationName: "Partners",
        ownerName: owner.name,
        ownerKind: owner.kind,
        workspaceName: "Acme",
        title: "Plan",
        filename: "plan.png",
        state: "open",
        principal: {
          kind: owner.principal.kind,
          participantId: owner.principal.participantId,
          scopes: ["artefacts:write"],
        },
      });
      const versionId = generateArtefactVersionId();
      expect(await begin(f, address, versionId)).toEqual({
        ok: true,
        value: true,
      });
      expect(await store(f, address, versionId)).toEqual({
        ok: true,
        value: { replayed: false, versionId },
      });
    }
  }));

test("[control:upload-address-refused] who may not send a file here gets no address", () =>
  withAddresses(async (f) => {
    const reader = await agent(f, ["artefacts:read"]);
    expect(await make(f, reader)).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "missing artefacts:write scope" },
    });
    const admin = randomUUID();
    const user = randomUUID();
    await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${admin}, ${f.ws}, 'human', 'admin', ${user}, 'Bea')`;
    const outside = must(
      await authenticateHumanJwt(
        createTestHumanJwtVerifier(),
        createPgCredentialLookupStore(f.db),
        signHumanTestJwt(user),
        f.ws,
      ),
    );
    const elsewhere = {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation is unavailable",
      },
    } as const;
    expect(await make(f, outside)).toEqual(elsewhere);
    const guest = await f.joinContact();
    expect(
      await make(f, guest.principal, { conversationId: await f.channel() }),
    ).toEqual(elsewhere);
    await f.admin`update public.conversations set archived_at = now() where id = ${f.conv}`;
    expect(await make(f)).toMatchObject({
      ok: false,
      error: { _tag: "Conflict" },
    });
    await f.admin`update public.conversations set archived_at = null where id = ${f.conv}`;
    await f.admin`update public.workspaces set deletion_scheduled_at = now(), deletion_due_at = now() + interval '7 days', deletion_requested_by_participant_id = ${f.owner} where id = ${f.ws}`;
    expect(await make(f)).toMatchObject({
      ok: false,
      error: { _tag: "QuotaExceeded" },
    });
    expect(
      first(
        await f.admin`select count(*)::int as made from private.upload_addresses where workspace_id = ${f.ws}`,
      ),
    ).toEqual({ made: 0 });
  }));

test("the same bytes get the same answer again, other bytes are refused, and one address holds one file", () =>
  withAddresses(async (f) => {
    const made = must(await make(f));
    const address = must(await open(f, made.rawToken));
    const [one, two, three] = [
      generateArtefactVersionId(),
      generateArtefactVersionId(),
      generateArtefactVersionId(),
    ];
    must(await begin(f, address, one));
    must(await begin(f, address, two));
    must(await store(f, address, one));
    expect(await store(f, address, two)).toEqual({
      ok: true,
      value: { replayed: true, versionId: one },
    });
    expect(await store(f, address, two, { letter: "b" })).toMatchObject({
      ok: false,
      error: { _tag: "IdempotencyConflict" },
    });
    expect(await begin(f, address, three)).toEqual(ANOTHER_FILE);
    expect(await rowsOf(f)).toEqual({ files: 1, versions: 1 });
  }));

test("[control:upload-address-once] two uploads at the same moment give one file and the same answer", () =>
  withAddresses(async (f) => {
    const made = must(await make(f));
    const address = must(await open(f, made.rawToken));
    const versions = Array.from({ length: 5 }, () =>
      generateArtefactVersionId(),
    );
    for (const version of versions) must(await begin(f, address, version));
    const answers = await Promise.all(
      versions.map((version) => store(f, address, version)),
    );
    const stored = answers.map((answer) => must(answer));
    expect(stored.filter((answer) => !answer.replayed)).toHaveLength(1);
    expect(new Set(stored.map((answer) => answer.versionId)).size).toBe(1);
    expect(await rowsOf(f)).toEqual({ files: 1, versions: 1 });
  }));

test("a file goes only into the prepared place of its own address", () =>
  withAddresses(async (f) => {
    const address = must(await open(f, must(await make(f)).rawToken));
    const other = must(await open(f, must(await make(f)).rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    expect(await store(f, address, generateArtefactVersionId())).toEqual(GONE);
    expect(await store(f, other, version)).toEqual(GONE);
    const guest = await f.joinContact();
    expect(
      await begin(
        f,
        { ...address, principal: guest.principal },
        generateArtefactVersionId(),
      ),
    ).toEqual(GONE);
    expect(await rowsOf(f)).toEqual({ files: 0, versions: 0 });
  }));

test("[control:upload-address-rollback] each refusal inside the transaction of the store leaves no file, no counted bytes and an open address", () =>
  withAddresses(async (f) => {
    const { rawToken } = must(await make(f));
    const address = must(await open(f, rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    const refusals = [
      [{ ...LIMITS, bytesInOneDay: 127 }, "day"],
      [{ ...LIMITS, bytesInOneWorkspace: 127 }, "workspace"],
      [{ ...LIMITS, bytesInAllWorkspaces: 1 }, "all_workspaces"],
    ] as const;
    for (const [limits, limit] of refusals) {
      expect(await store(f, address, version, {}, limits)).toEqual(
        reached(limit),
      );
      expect(await rowsOf(f)).toEqual({ files: 0, versions: 0 });
      expect(
        await f.admin`select 1 from public.usage_storage where workspace_id = ${f.ws} and used_bytes > 0`,
      ).toHaveLength(0);
      expect(must(await open(f, rawToken)).state).toBe("open");
    }
    expect(
      await store(
        f,
        address,
        version,
        {},
        { ...LIMITS, bytesInAllWorkspaces: 1 },
        undefined,
        true,
      ),
    ).toEqual(reached("all_workspaces"));
    expect(await rowsOf(f)).toEqual({ files: 0, versions: 0 });
    must(await store(f, address, version));
    expect(must(await open(f, rawToken)).state).toBe("checking");
  }));

test("the name of the real file wins, and the row keeps it for the next repeat", () =>
  withAddresses(async (f) => {
    const { rawToken } = must(await make(f));
    const address = must(await open(f, rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    must(await store(f, address, version, { filename: "IMG_1204.png" }));
    expect(must(await open(f, rawToken))).toMatchObject({
      title: "Plan",
      filename: "IMG_1204.png",
      state: "checking",
    });
  }));

test("the page sees the state of the check and nothing else changes", () =>
  withAddresses(async (f) => {
    const { rawToken } = must(await make(f));
    const address = must(await open(f, rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    must(await store(f, address, version));
    for (const [scan, state] of [
      ["clean", "ready"],
      ["quarantined", "refused"],
      ["scan_failed", "refused"],
    ] as const) {
      await f.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update public.artefact_versions set scan_status = ${scan}, scan_verdict = 'test', scanned_at = now() where id = ${version}`;
      });
      expect(must(await open(f, rawToken)).state).toBe(state);
    }
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.artefact_versions set scan_status = 'pending', scan_verdict = null, scanned_at = null where id = ${version}`;
    });
  }));

test("[control:upload-address-time] an address ends with its time, and the bytes that were on the way get three minutes more", () =>
  withAddresses(async (f) => {
    const { rawToken, id, expiresAt } = must(await make(f));
    expect(Math.round((expiresAt.getTime() - Date.now()) / 60_000)).toBe(15);
    const address = must(await open(f, rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    const endedAgo = (minutes: number) =>
      f.admin`update private.upload_addresses set created_at = now() - make_interval(mins => ${minutes + 15}), expires_at = now() - make_interval(mins => ${minutes}) where id = ${id}`;
    await endedAgo(1);
    expect(await open(f, rawToken)).toEqual(NOT_FOUND);
    must(await open(f, rawToken, 180));
    must(await begin(f, address, generateArtefactVersionId()));
    await endedAgo(4);
    expect(await open(f, rawToken, 180)).toEqual(NOT_FOUND);
    expect(await begin(f, address, generateArtefactVersionId())).toEqual(GONE);
    await endedAgo(31);
    expect(await store(f, address, version)).toEqual(GONE);
  }));

test("[control:upload-address-access] an address ends at once with the access of its owner", () =>
  withAddresses(async (f) => {
    const ai = await agent(f);
    const guest = await f.joinContact();
    const byPerson = must(await make(f)).rawToken;
    const byAi = must(await make(f, ai)).rawToken;
    const byGuest = must(await make(f, guest.principal)).rawToken;
    const ends = async (
      token: string,
      stop: () => Promise<unknown>,
      back: () => Promise<unknown>,
    ) => {
      must(await open(f, token));
      await stop();
      expect(await open(f, token)).toEqual(NOT_FOUND);
      await back();
      must(await open(f, token));
    };
    const member = (id: string, at: string | null) =>
      f.admin`update public.conversation_members set revoked_at = ${at}::timestamptz where workspace_id = ${f.ws} and participant_id = ${id}`;
    const now = new Date().toISOString();
    await ends(
      byPerson,
      () => member(f.owner, now),
      () => member(f.owner, null),
    );
    await ends(
      byAi,
      () => member(ai.participantId, now),
      () => member(ai.participantId, null),
    );
    const participant = (id: string, at: string | null) =>
      f.admin`update public.participants set revoked_at = ${at}::timestamptz where id = ${id}`;
    await ends(
      byPerson,
      () => participant(f.owner, now),
      () => participant(f.owner, null),
    );
    const archived = (at: string | null) =>
      f.admin`update public.conversations set archived_at = ${at}::timestamptz where id = ${f.conv}`;
    await ends(
      byPerson,
      () => archived(now),
      () => archived(null),
    );
    const contact = (status: string) =>
      f.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update public.contacts set status = ${status}, blocked_at = case when ${status} = 'blocked' then now() end where id = ${guest.id}`;
      });
    await ends(
      byGuest,
      () => contact("blocked"),
      () => contact("active"),
    );
    const connection = (status: string, at: string | null) =>
      f.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update public.connections set status = ${status}, revoked_at = ${at}::timestamptz where id = ${ai.connectionId}`;
      });
    await ends(
      byAi,
      () => connection("revoked", now),
      () => connection("active", null),
    );
    await f.admin`update private.credentials set revoked_at = now() where id = ${ai.credentialId}`;
    expect(await open(f, byAi)).toEqual(NOT_FOUND);
    await f.admin`update public.workspaces set deletion_scheduled_at = now(), deletion_due_at = now() + interval '7 days', deletion_requested_by_participant_id = ${f.owner} where id = ${f.ws}`;
    expect(await open(f, byPerson)).toEqual(NOT_FOUND);
  }));

test("an address ends when its owner loses the right to send files", () =>
  withAddresses(async (f) => {
    const ai = await agent(f);
    const guest = await f.joinContact();
    const byAi = must(await make(f, ai)).rawToken;
    const byGuest = must(await make(f, guest.principal)).rawToken;
    must(await open(f, byAi));
    must(await open(f, byGuest));
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update private.credentials set scopes = '{messages:read}' where id = ${ai.credentialId}`;
      await tx`update public.contacts set scopes = '{messages:read}' where id = ${guest.id}`;
    });
    expect(await open(f, byAi)).toEqual(NOT_FOUND);
    expect(await open(f, byGuest)).toEqual(NOT_FOUND);
  }));

test("a new sign-in token of the same AI keeps its address, and the end of that sign-in ends it", () =>
  withAddresses(async (f) => {
    const ai = await agent(f);
    const { rawToken } = must(await make(f, ai));
    const client = randomUUID();
    const family = randomUUID();
    const second = randomUUID();
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes, expires_at)
        values (${second}, ${f.ws}, ${ai.participantId}, ${ai.connectionId}, 'machine', ${hashBearerToken(randomUUID())}, '{artefacts:write}', now() + interval '1 hour')`;
      const [old, fresh] = [randomUUID(), randomUUID()];
      for (const [id, credential, consumed, next] of [
        [fresh, second, null, null],
        [old, ai.credentialId, new Date().toISOString(), fresh],
      ] as const)
        await tx`insert into private.oauth_refresh_tokens (id, token_hash, family_id, client_id, workspace_id, connection_id, access_credential_id, resource, scopes, expires_at, consumed_at, replaced_by_id)
          values (${id}, ${hashBearerToken(randomUUID())}, ${family}, ${client}, ${f.ws}, ${ai.connectionId}, ${credential}, 'https://api.nech.ai/mcp', '{messages:read}', now() + interval '30 days', ${consumed}::timestamptz, ${next}::uuid)`;
      await tx`update private.credentials set expires_at = now() - interval '1 second' where id = ${ai.credentialId}`;
    });
    try {
      const address = must(await open(f, rawToken));
      expect(address.principal).toMatchObject({
        kind: "machine",
        credentialId: second,
      });
      const version = generateArtefactVersionId();
      must(await begin(f, address, version));
      must(await store(f, address, version));
      await f.admin`update private.oauth_refresh_tokens set revoked_at = now() where family_id = ${family}`;
      expect(await open(f, rawToken)).toEqual(NOT_FOUND);
    } finally {
      await f.admin`delete from private.oauth_refresh_tokens where family_id = ${family}`;
    }
  }));

test("the answer tells the earlier end when the sign-in of the AI ends first", () =>
  withAddresses(async (f) => {
    const ai = await agent(f);
    await f.admin`update private.credentials set expires_at = now() + interval '5 minutes' where id = ${ai.credentialId}`;
    const made = must(await make(f, ai));
    expect(Math.round((made.expiresAt.getTime() - Date.now()) / 60_000)).toBe(
      15,
    );
    expect(
      Math.round((made.certainUntil.getTime() - Date.now()) / 60_000),
    ).toBe(5);
    expect(must(await open(f, made.rawToken)).expiresAt).toEqual(
      made.certainUntil,
    );
    const byPerson = must(await make(f));
    expect(byPerson.certainUntil).toEqual(byPerson.expiresAt);
  }));

test("[control:upload-address-limits] ten open addresses are the most for one caller, also when all calls come at the same moment", () =>
  withAddresses(async (f) => {
    const answers = await Promise.all(
      Array.from({ length: 14 }, () => make(f)),
    );
    expect(answers.filter((answer) => answer.ok)).toHaveLength(10);
    expect(answers.filter((answer) => !answer.ok)).toEqual(
      Array.from({ length: 4 }, () => reached("open_addresses")),
    );
    must(await make(f, await agent(f)));
  }));

test("the files and the bytes of one day end, for the caller and for the Workspace", () =>
  withAddresses(async (f) => {
    const three = { ...LIMITS, filesInOneDay: 3, bytesInOneDay: 300 };
    const address = must(await open(f, must(await make(f)).rawToken));
    const later = must(await open(f, must(await make(f)).rawToken));
    must(await make(f));
    expect(await make(f, f.human, { limits: three })).toEqual(reached("day"));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version, 200, three));
    must(await store(f, address, version, { sizeBytes: 200 }, three));
    const next = generateArtefactVersionId();
    expect(await begin(f, later, next, 101, three)).toEqual(reached("day"));
    must(await begin(f, later, next, 100, three));
    expect(await store(f, later, next, { sizeBytes: 101 }, three)).toEqual(
      reached("day"),
    );
    const small = { ...LIMITS, bytesInOneWorkspace: 300 };
    expect(
      await begin(f, later, generateArtefactVersionId(), 101, small),
    ).toEqual(reached("workspace"));
    expect(await store(f, later, next, { sizeBytes: 101 }, small)).toEqual(
      reached("workspace"),
    );
    expect(
      await make(f, await agent(f), {
        limits: { ...LIMITS, bytesInOneWorkspace: 200 },
      }),
    ).toEqual(reached("workspace"));
    expect(await rowsOf(f)).toEqual({ files: 1, versions: 1 });
  }));

test("an address with a try counts for the day after its end, and an address that nobody used does not", () =>
  withAddresses(async (f) => {
    const limits = { ...LIMITS, filesInOneDay: 1 };
    const { rawToken, id } = must(await make(f));
    const end = () =>
      f.admin`update private.upload_addresses set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute' where id = ${id}`;
    const address = must(await open(f, rawToken));
    await end();
    const free = must(await make(f, f.human, { limits }));
    await f.admin`delete from private.upload_addresses where id = ${free.id}`;
    must(await begin(f, address, generateArtefactVersionId()));
    expect(await make(f, f.human, { limits })).toEqual(reached("day"));
  }));

for (const race of [
  {
    name: "two callers with the last bytes of the Workspace",
    limits: { ...LIMITS, bytesInOneWorkspace: 200 },
    refused: "workspace",
    second: agent,
  },
  {
    name: "one caller with the last bytes of the day",
    limits: { ...LIMITS, bytesInOneDay: 200 },
    refused: "day",
    second: async (f: Fixture) => f.human,
  },
] as const)
  test(`[control:upload-address-race] only one of two files at the same moment gets in: ${race.name}`, () =>
    withAddresses(async (f) => {
      const second = await race.second(f);
      const elsewhere = await f.channel();
      if (second.participantId !== f.owner)
        await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
          values (${f.ws}, ${elsewhere}, ${second.participantId}, 'member')`;
      const one = must(await open(f, must(await make(f)).rawToken));
      const two = must(
        await open(
          f,
          must(await make(f, second, { conversationId: elsewhere })).rawToken,
        ),
      );
      const [first, last] = [
        generateArtefactVersionId(),
        generateArtefactVersionId(),
      ];
      must(await begin(f, one, first));
      must(await begin(f, two, last));
      const inside = Promise.withResolvers<void>();
      const held = store(f, one, first, {}, race.limits, async () => {
        inside.resolve();
        await until(
          async () =>
            (await waitingFor(f, "publish_artefact_version_in_tx")) > 0,
        );
      });
      await inside.promise;
      const waiting = store(f, two, last, {}, race.limits);
      expect(must(await held)).toEqual({ replayed: false, versionId: first });
      expect(await waiting).toEqual(reached(race.refused));
      expect(await rowsOf(f)).toEqual({ files: 1, versions: 1 });
    }));

test("[control:upload-address-guests] guests share a part of the space, and the members keep the rest", () =>
  withAddresses(async (f) => {
    const limits = { ...LIMITS, bytesOfGuestsInOneWorkspace: 200 };
    const guest = (await f.joinContact()).principal;
    const other = (await f.joinContact()).principal;
    const send = async (owner: ParticipantPrincipal, sizeBytes: number) => {
      const address = must(
        await open(f, must(await make(f, owner, { limits })).rawToken),
      );
      const version = generateArtefactVersionId();
      const begun = await begin(f, address, version, sizeBytes, limits);
      return begun.ok
        ? store(f, address, version, { sizeBytes }, limits)
        : begun;
    };
    must(await send(f.human, 500));
    must(await send(guest, 150));
    expect(await send(other, 51)).toEqual(reached("guests"));
    must(await send(other, 50));
    for (const owner of [guest, other])
      expect(await make(f, owner, { limits })).toEqual(reached("guests"));
    must(await send(f.human, 500));
  }));

test("[control:upload-address-removed] a file that somebody took back is not ready any more, and its space comes back with its bytes", () =>
  withAddresses(async (f) => {
    const { rawToken } = must(await make(f));
    const address = must(await open(f, rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    must(await store(f, address, version));
    await f.admin`update public.artefact_versions set scan_status = 'clean', scanned_at = now() where id = ${version}`;
    expect(must(await open(f, rawToken)).state).toBe("ready");
    await f.tenant(
      (tx) =>
        tx`select outcome from private.revoke_artefact_in_tx(${address.artefactId}, null, 'wrong file')`,
    );
    expect(must(await open(f, rawToken)).state).toBe("removed");
    expect(
      await make(f, f.human, {
        limits: { ...LIMITS, bytesInOneWorkspace: 128 },
      }),
    ).toEqual(reached("workspace"));
  }));

test("[control:upload-address-repeat] the same bytes get the same answer also when the first file is stored at this moment", () =>
  withAddresses(async (f) => {
    const address = must(await open(f, must(await make(f)).rawToken));
    const [first, second] = [
      generateArtefactVersionId(),
      generateArtefactVersionId(),
    ];
    must(await begin(f, address, first));
    const prepare = (letter: string) =>
      withRlsTransaction(f.db, address.principal, (tx) =>
        prepareUploadInTx(
          tx,
          {
            conversationId: address.conversationId,
            artefactId: null,
            isNewArtefact: true,
            requestId: null,
            sourceMessageId: null,
            title: address.title,
            description: null,
            filename: address.filename,
            declaredMimeType: address.declaredMimeType,
            detectedMimeType: "image/png",
            sizeBytes: 128,
            sha256: letter.repeat(64),
            idempotencyKey: must(
              parseIdempotencyKey(`upload-address:${address.addressId}`),
            ),
          },
          { addressId: address.addressId, versionId: second },
          LIMITS,
        ),
      );
    const inside = Promise.withResolvers<void>();
    const held = store(f, address, first, {}, LIMITS, async () => {
      inside.resolve();
      await until(
        async () => (await waitingFor(f, "begin_upload_try_in_tx")) > 1,
      );
    });
    await inside.promise;
    const [same, different] = [prepare("a"), prepare("b")];
    must(await held);
    expect(must(await same)).toMatchObject({
      _tag: "Replayed",
      value: { version: { id: first } },
    });
    expect(await different).toMatchObject({
      ok: false,
      error: { _tag: "IdempotencyConflict" },
    });
  }));

test("[control:upload-address-origin-mark] a reader of the file sees whose link it came through, and a stranger sees nothing", () =>
  withAddresses(async (f) => {
    const ai = await agent(f);
    const address = must(await open(f, must(await make(f, ai)).rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    must(await store(f, address, version));
    const read = (principal: ParticipantPrincipal) =>
      withRlsTransaction(f.db, principal, (tx) =>
        getArtefactInTx(tx, address.artefactId),
      );
    expect(must(await read(f.human)).artefact.uploadAddressOwner).toEqual({
      name: "Codex",
      kind: "ai",
    });
    const second = generateArtefactVersionId();
    must(
      await withRlsTransaction(f.db, f.human, (tx) =>
        storeUploadInTx(
          tx,
          {
            conversationId: f.conv,
            artefactId: address.artefactId,
            isNewArtefact: false,
            versionId: second,
            requestId: null,
            sourceMessageId: null,
            title: null,
            description: null,
            filename: "plan.png",
            declaredMimeType: "image/png",
            detectedMimeType: "image/png",
            sizeBytes: 128,
            sha256: "c".repeat(64),
            idempotencyKey: must(parseIdempotencyKey(randomUUID())),
            picture: null,
            uploadAddressId: null,
          },
          LIMITS,
        ),
      ),
    );
    expect(must(await read(f.human)).artefact).not.toHaveProperty(
      "uploadAddressOwner",
    );
    await f.admin`update public.artefact_versions set scan_status = 'clean', scanned_at = now() where workspace_id = ${f.ws}`;
    const ownerOf = async (versionNumber: number) =>
      must(
        await withRlsTransaction(f.db, f.human, (tx) =>
          resolveArtefactDownloadInTx(tx, {
            artefactId: address.artefactId,
            versionNumber,
            recordAudit: true,
          }),
        ),
      ).uploadAddressOwner;
    expect([await ownerOf(1), await ownerOf(2)]).toEqual([
      { name: "Codex", kind: "ai" },
      undefined,
    ]);

    const guest = await f.joinContact();
    const [hidden] = await f.tenant(
      (tx) =>
        tx`select (select o.owner_name from private.upload_address_owners(array[${address.artefactId}::uuid]) o) as name`,
      guest.principal,
    );
    expect(hidden).toEqual({ name: null });

    await f.post(null, f.conv, [version]);
    const nameForGuest = async () => {
      const [row] = await f.tenant(
        (tx) =>
          tx`select (select o.owner_name from private.upload_address_owners(array[${address.artefactId}::uuid]) o) as name`,
        guest.principal,
      );
      return row?.name;
    };
    expect(await nameForGuest()).toBe("Codex");
    await f.admin`update public.conversation_members set revoked_at = now() where workspace_id = ${f.ws} and participant_id = ${ai.participantId}`;
    expect(await nameForGuest()).toBe("Former Member");
  }));

test("[control:upload-address-ten-tries] ten tries end an address, and no place in the store opens without a try", () =>
  withAddresses(async (f) => {
    const { rawToken } = must(await make(f));
    const address = must(await open(f, rawToken));
    const prepare = () =>
      withRlsTransaction(f.db, address.principal, (tx) =>
        beginUploadTryInTx(tx, {
          addressId: address.addressId,
          versionId: generateArtefactVersionId(),
          sizeBytes: 128,
          limits: LIMITS,
        }),
      );
    expect(await prepare()).toEqual(reached("tries"));
    const all = await Promise.all(
      Array.from({ length: UPLOAD_ADDRESS_TRIES + 2 }, () =>
        begin(f, address, generateArtefactVersionId()),
      ),
    );
    expect(all.filter((one) => one.ok)).toHaveLength(UPLOAD_ADDRESS_TRIES);
    expect(all.filter((one) => !one.ok)).toEqual([
      reached("tries"),
      reached("tries"),
    ]);
    expect(await prepare()).toEqual(reached("tries"));
    expect(must(await open(f, rawToken)).hasTriesLeft).toBe(false);
  }));

test("[control:upload-address-space] all Workspaces together keep one limit, and only the last place decides", () =>
  withAddresses(async (f) => {
    const { stored } = first(
      await f.admin<
        { stored: string }[]
      >`select private.stored_bytes_of_all_workspaces()::text as stored`,
    );
    const total = Number(stored);
    const check = (limit: number) =>
      withRlsTransaction(f.db, f.human, (tx) =>
        checkStorageLimitInTx(tx, limit),
      );
    const has = (bytes: number, limit: number) =>
      withRlsTransaction(f.db, f.human, (tx) =>
        hasStorageForInTx(tx, bytes, limit),
      );
    expect(total).toBeGreaterThan(0);
    expect(await check(total)).toEqual({
      ok: true,
      value: { nearlyFull: true },
    });
    expect(await check(total * 2)).toEqual({
      ok: true,
      value: { nearlyFull: false },
    });
    expect(await check(total - 1)).toEqual(reached("all_workspaces"));
    expect(await has(1, total + 1)).toEqual({ ok: true, value: true });
    expect(await has(2, total + 1)).toEqual(reached("all_workspaces"));
    await f.admin`insert into public.workspace_exports (workspace_id, requested_by_participant_id, idempotency_key, status, storage_bucket, storage_object_key, size_bytes, sha256, manifest_sha256, completed_at, expires_at, id)
      select ${f.ws}, ${f.owner}, 'one', 'ready', 'workspace-exports', ${f.ws} || '/exports/' || id || '/0.zip', 1000, repeat('a', 64), repeat('b', 64), now(), now() + interval '7 days', id
        from (select gen_random_uuid() as id) made`;
    expect(await check(total + 999)).toEqual(reached("all_workspaces"));
    await f.admin`update public.workspace_exports set blob_deleted_at = now(), status = 'expired' where workspace_id = ${f.ws}`;
    must(await check(total));
  }));

test("the audit names the address and the sign-in, and never the secret", () =>
  withAddresses(async (f) => {
    const ai = await agent(f);
    const made = must(await make(f, ai));
    const address = must(await open(f, made.rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    must(await store(f, address, version));
    const event = first(
      await f.admin`select actor_participant_id, metadata from public.audit_events where workspace_id = ${f.ws} and entity_id = ${version} and event_type = 'artefact.version_published'`,
    );
    expect(event).toMatchObject({
      actor_participant_id: ai.participantId,
      metadata: {
        upload_address_id: made.id,
        upload_address_credential_id: ai.credentialId,
      },
    });
    const everything = JSON.stringify([
      await f.admin`select * from public.audit_events where workspace_id = ${f.ws}`,
      await f.admin`select * from private.upload_addresses where workspace_id = ${f.ws}`,
    ]);
    expect(everything).not.toContain(made.rawToken);
    expect(
      JSON.stringify(
        await f.admin`select * from public.audit_events where workspace_id = ${f.ws}`,
      ),
    ).not.toContain(hashBearerToken(made.rawToken));
  }));

test("the worker finds the bytes that no file owns, and a row stays as long as its file has content", () =>
  withAddresses(async (f) => {
    const workerDb = createRlsDb({
      connectionString: WORKER_RUNTIME_URL,
      max: 1,
    });
    try {
      const transaction = createComplianceWorkerTransaction(workerDb);
      const ended = async () =>
        (
          await transaction((tx) =>
            listEndedUploadAddressesInTx(tx, {
              ageSeconds: DAY_AND_AN_HOUR,
              after: null,
              limit: 500,
            }),
          )
        ).filter((row) => mine.has(row.addressId));
      const close = (id: OpenedUploadAddress["addressId"]) =>
        transaction((tx) => closeUploadAddressInTx(tx, id, DAY_AND_AN_HOUR));
      const unused = must(await open(f, must(await make(f)).rawToken));
      const used = must(await open(f, must(await make(f)).rawToken));
      const mine = new Set<string>([unused.addressId, used.addressId]);
      const [lost, broken, kept] = [
        generateArtefactVersionId(),
        generateArtefactVersionId(),
        generateArtefactVersionId(),
      ];
      must(await begin(f, unused, lost));
      must(await begin(f, used, broken));
      must(await begin(f, used, kept));
      must(await store(f, used, kept));
      expect(await ended()).toEqual([]);
      expect(await close(unused.addressId)).toBe("not_due");
      await f.admin`update private.upload_addresses set created_at = now() - interval '27 hours', expires_at = now() - interval '26 hours' where workspace_id = ${f.ws}`;
      const place = (address: OpenedUploadAddress, version: string) =>
        `${f.ws}/${address.artefactId}/${version}`;
      expect(
        new Map(
          (await ended()).map((row) => [
            String(row.addressId),
            row.storageObjectKeys,
          ]),
        ),
      ).toEqual(
        new Map([
          [String(unused.addressId), [place(unused, lost)]],
          [String(used.addressId), [place(used, broken)]],
        ]),
      );
      expect(await close(unused.addressId)).toBe("deleted");
      expect(await close(used.addressId)).toBe("kept");
      expect(await ended()).toEqual([]);
      expect(await close(unused.addressId)).toBe("busy_or_gone");
      const full = { ...LIMITS, bytesInOneWorkspace: 128 };
      expect(await make(f, f.human, { limits: full })).toEqual(
        reached("workspace"),
      );
      await f.admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update public.artefact_versions set scan_status = 'clean', scanned_at = now(), revoked_at = now(), revoked_by_participant_id = ${f.owner}, purge_claimed_at = now(), storage_deleted_at = now() where id = ${kept}`;
      });
      expect((await ended()).map((row) => row.storageObjectKeys)).toEqual([[]]);
      expect(await close(used.addressId)).toBe("deleted");
      must(await make(f, f.human, { limits: full }));
    } finally {
      await workerDb.close();
    }
  }));

test("[control:workspace-deletion-tables] the deletion of a Workspace names each table that holds a Workspace", () =>
  fixture(async (f) => {
    const missing = await f.admin`
      with body as (
        select pg_get_functiondef('private.finalize_workspace_deletion_in_tx(uuid)'::regprocedure) as text
      )
      select n.nspname || '.' || c.relname as name
        from pg_attribute a
        join pg_class c on c.oid = a.attrelid and c.relkind = 'r'
        join pg_namespace n on n.oid = c.relnamespace and n.nspname in ('public', 'private')
        cross join body
       where a.attname = 'workspace_id' and not a.attisdropped
         and c.relname not in ('compliance_operations', 'workspace_deletion_receipts')
         and strpos(body.text, '''' || n.nspname || '.' || c.relname || '''') = 0
       order by 1`;
    expect(missing.map((row) => row.name)).toEqual([]);
  }));

test("the list says which file no message shows, and only a message that the reader can see counts", () =>
  withAddresses(async (f) => {
    const send = async () => {
      const address = must(await open(f, must(await make(f)).rawToken));
      const version = generateArtefactVersionId();
      must(await begin(f, address, version));
      must(await store(f, address, version));
      await f.admin`update public.artefact_versions set scan_status = 'clean', scanned_at = now() where id = ${version}`;
      return { id: address.artefactId, version };
    };
    const [alone, shared] = [await send(), await send()];
    const message = await f.post(null, f.conv, [shared.version]);
    const listed = async () => {
      const page = must(
        await withRlsTransaction(f.db, f.human, (tx) =>
          listArtefactsInTx(tx, {
            conversationId: f.conv,
            requestId: undefined,
            includeRevoked: false,
            cursor: undefined,
            limit: 50,
          }),
        ),
      );
      return new Map(
        page.artefacts.map((item) => [String(item.id), item.isInMessage]),
      );
    };
    expect(await listed()).toEqual(
      new Map([
        [String(shared.id), true],
        [String(alone.id), false],
      ]),
    );
    await f.tenant(
      (tx) =>
        tx`select outcome from private.delete_message_in_tx(${f.conv}, ${message.id})`,
    );
    expect((await listed()).get(String(shared.id))).toBe(false);
  }));

test("[control:upload-address-owner-kind] a guest with the name of the owner is a guest for each reader, and a person whom a guest cannot see has no kind", () =>
  withAddresses(async (f) => {
    const guest = await f.joinContact();
    await f.admin`update public.participants set display_name = (select o.display_name from public.participants o where o.id = ${f.owner})
      where id = ${guest.principal.participantId}`;
    const ownersFor = async (
      principal: ParticipantPrincipal,
      ids: readonly string[],
    ) =>
      new Map(
        (
          await f.tenant(
            (tx) =>
              tx`select artefact_id, owner_name, owner_kind from private.upload_address_owners(${`{${ids.join(",")}}`}::uuid[])`,
            principal,
          )
        ).map((row) => [
          String(row.artefact_id),
          [row.owner_name, row.owner_kind],
        ]),
      );
    const store1 = async (owner: ParticipantPrincipal) => {
      const address = must(await open(f, must(await make(f, owner)).rawToken));
      const version = generateArtefactVersionId();
      must(await begin(f, address, version));
      must(await store(f, address, version));
      await f.admin`update public.artefact_versions set scan_status = 'clean', scanned_at = now() where id = ${version}`;
      return { id: String(address.artefactId), version };
    };
    const [ofOwner, ofGuest] = [
      await store1(f.human),
      await store1(guest.principal),
    ];
    const [name] =
      await f.admin`select display_name from public.participants where id = ${f.owner}`;
    expect(await ownersFor(f.human, [ofOwner.id, ofGuest.id])).toEqual(
      new Map([
        [ofOwner.id, [name?.display_name, "human"]],
        [ofGuest.id, [name?.display_name, "external_contact"]],
      ]),
    );
    const ai = await agent(f);
    const ofAi = await store1(ai);
    await f.post(null, f.conv, [ofAi.version]);
    await f.admin`update public.conversation_members set revoked_at = now() where workspace_id = ${f.ws} and participant_id = ${ai.participantId}`;
    expect(await ownersFor(guest.principal, [ofAi.id])).toEqual(
      new Map([[ofAi.id, ["Former Member", null]]]),
    );
  }));

test("[control:upload-address-guest-mark] a guest reads the name only with the first version, and a version that waits changes nothing for the guest", () =>
  withAddresses(async (f) => {
    const ai = await agent(f);
    const guest = await f.joinContact();
    const address = must(await open(f, must(await make(f, ai)).rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    must(await store(f, address, version));
    const allClean = () =>
      f.admin`update public.artefact_versions set scan_status = 'clean', scanned_at = now() where workspace_id = ${f.ws} and scan_status = 'pending'`;
    await allClean();
    const seenBy = async (principal: ParticipantPrincipal) => ({
      file: await withRlsTransaction(f.db, principal, (tx) =>
        getArtefactInTx(tx, address.artefactId),
      ),
      list: must(
        await withRlsTransaction(f.db, principal, (tx) =>
          listArtefactsInTx(tx, {
            conversationId: f.conv,
            requestId: undefined,
            includeRevoked: false,
            cursor: undefined,
            limit: 50,
          }),
        ),
      ).artefacts,
    });
    const addVersion = async (letter: string) => {
      const versionId = generateArtefactVersionId();
      must(
        await withRlsTransaction(f.db, ai, (tx) =>
          storeUploadInTx(
            tx,
            {
              conversationId: f.conv,
              artefactId: address.artefactId,
              isNewArtefact: false,
              versionId,
              requestId: null,
              sourceMessageId: null,
              title: null,
              description: null,
              filename: "second.png",
              declaredMimeType: "image/png",
              detectedMimeType: "image/png",
              sizeBytes: 128,
              sha256: letter.repeat(64),
              idempotencyKey: must(parseIdempotencyKey(randomUUID())),
              picture: null,
              uploadAddressId: null,
            },
            LIMITS,
          ),
        ),
      );
      await allClean();
      return versionId;
    };
    expect((await seenBy(guest.principal)).list).toEqual([]);

    const message = await f.post(null, f.conv, [version]);
    const before = await seenBy(guest.principal);
    expect(must(before.file).artefact.uploadAddressOwner).toEqual({
      name: "Codex",
      kind: "ai",
    });
    expect(before.list.map((item) => item.uploadAddressOwner)).toEqual([
      { name: "Codex", kind: "ai" },
    ]);
    expect(before.list[0]).not.toHaveProperty("isInMessage");
    await addVersion("c");
    expect(await seenBy(guest.principal)).toEqual(before);
    const member = await seenBy(f.human);
    expect(must(member.file).artefact).not.toHaveProperty("uploadAddressOwner");
    expect(member.list[0]).not.toHaveProperty("uploadAddressOwner");

    const third = await addVersion("d");
    await f.post(null, f.conv, [third]);
    await f.tenant(
      (tx) =>
        tx`select outcome from private.delete_message_in_tx(${f.conv}, ${message.id})`,
    );
    const later = await seenBy(guest.principal);
    expect(must(later.file).versions.map((v) => v.versionNumber)).toEqual([3]);
    const [row] = await f.tenant(
      (tx) =>
        tx`select (select o.owner_name from private.upload_address_owners(array[${address.artefactId}::uuid]) o) as name`,
      guest.principal,
    );
    expect(row).toEqual({ name: null });
  }));

test("[control:upload-address-open-count] an address with no tries left is not open any more", () =>
  withAddresses(async (f) => {
    for (let turn = 0; turn < LIMITS.openForOneCaller; turn += 1)
      must(await make(f));
    expect(await make(f)).toEqual(reached("open_addresses"));
    await f.admin`update private.upload_addresses set try_count = ${UPLOAD_ADDRESS_TRIES} where workspace_id = ${f.ws}`;
    expect((await make(f)).ok).toBe(true);
  }));

test(
  "[control:upload-address-space-lock] a caller that stops while it holds the lock of the space loses it after five seconds",
  () =>
    fixture(async (f) => {
      const worker = createRlsDb({
        connectionString: WORKER_RUNTIME_URL,
        max: 1,
      });
      const isFree = async () =>
        first(
          await f.admin<{ free: boolean }[]>`
          select count(*) = 0 as free from pg_locks where locktype = 'advisory' and classid = 9251 and objid = 0`,
        ).free;
      const holds = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      const stopped = createComplianceWorkerTransaction(worker)(async (tx) => {
        const left = await checkStorageLimitInTx(tx, Number.MAX_SAFE_INTEGER);
        holds.resolve();
        await go.promise;
        return left.ok
          ? left
          : {
              ok: false,
              error: { _tag: "StorageUnavailable", reason: "no space" },
            };
      }).then(
        () => "saved",
        () => "ended",
      );
      try {
        await holds.promise;
        expect(await isFree()).toBe(false);
        const deadline = performance.now() + 9_000;
        while (performance.now() < deadline && !(await isFree()))
          await Bun.sleep(250);
        expect(await isFree()).toBe(true);
      } finally {
        go.resolve();
      }
      expect(await stopped).toBe("ended");
      await worker.close();
    }),
  30_000,
);

test("[control:upload-address-list-unknown] a reader with no right to messages gets no word about them", () =>
  withAddresses(async (f) => {
    const address = must(await open(f, must(await make(f)).rawToken));
    const version = generateArtefactVersionId();
    must(await begin(f, address, version));
    must(await store(f, address, version));
    const listFor = async (scopes: readonly string[]) => {
      const reader = await agent(f, scopes);
      const page = must(
        await withRlsTransaction(f.db, reader, (tx) =>
          listArtefactsInTx(tx, {
            conversationId: f.conv,
            requestId: undefined,
            includeRevoked: false,
            cursor: undefined,
            limit: 50,
          }),
        ),
      );
      return page.artefacts[0]?.isInMessage;
    };
    expect(await listFor(["artefacts:read", "messages:read"])).toBe(false);
    expect(await listFor(["artefacts:read"])).toBeUndefined();
  }));
