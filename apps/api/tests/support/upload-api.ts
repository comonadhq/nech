import { randomUUID } from "node:crypto";
import { generateParticipantToken } from "@nech/auth";
import { createPgCredentialLookupStore } from "@nech/db";
import { UPLOAD_LIMITS, type UploadLimits } from "@nech/domain";
import { createLogger } from "@nech/observability/logger";
import {
  createMemoryArtefactObjectStore,
  createProcessRuntime,
  createRlsProcessLayer,
} from "@nech/runtime";
import { expect } from "bun:test";
import {
  fixture,
  type Fixture,
} from "../../../../packages/db/tests/b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../../packages/db/tests/test-env";
import type { FilePlaces } from "../../src/file-places";
import type { FileReceiver } from "../../src/file-receiver";
import { createApiApp } from "../../src/main";
import type { UploadMetrics } from "../../src/upload-address";
import { field, record } from "../b17-connect-routes.test";

export const PATH = "/v1/artefacts/upload-address";
export const WEB_ORIGIN = "https://app.acme-agent.dev";
export const latin1 = (value: string): Buffer<ArrayBuffer> =>
  Buffer.from(value, "latin1");
export const PLACE = "51.5074N 0.1278W";

export function photoWithPlace(): Buffer<ArrayBuffer> {
  const segment = (marker: number, body: Buffer) => {
    const size = Buffer.alloc(2);
    size.writeUInt16BE(body.length + 2);
    return Buffer.concat([Buffer.from([0xff, marker]), size, body]);
  };
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, latin1("JFIF\0\x01\x02\0\0\x01\0\x01\0\0")),
    segment(
      0xe1,
      latin1(
        `Exif\0\0MM\0*\0\0\0\x08\0\x01\x88\x25\0\x04\0\0\0\x01\0\0\0\0\0\0\0\0${PLACE}`,
      ),
    ),
    segment(0xdb, Buffer.alloc(65)),
    segment(0xda, Buffer.alloc(8)),
    Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9]),
  ]);
}

interface Options {
  readonly limits?: UploadLimits;
  readonly appLimits?: UploadLimits;
  readonly beforeStore?: () => Promise<void>;
  readonly onStorageNearlyFull?: () => void;
  readonly log?: (line: unknown) => void;
  readonly fileReceiver?: FileReceiver;
  readonly uploadMetrics?: UploadMetrics;
  readonly filePlaces?: FilePlaces;
}

export async function withApi(
  run: (api: Awaited<ReturnType<typeof openApi>>, f: Fixture) => Promise<void>,
  options: Options = {},
) {
  await fixture(async (f) => {
    const api = await openApi(f, options);
    try {
      await run(api, f);
    } finally {
      await api.runtime.dispose();
      await f.admin`delete from private.upload_addresses where workspace_id = ${f.ws}`;
      await f.admin`update public.artefact_versions
        set scan_status = 'clean', scanned_at = now(), scan_lease_token = null, scan_lease_expires_at = null
        where workspace_id = ${f.ws} and scan_status in ('pending', 'scanning')`;
    }
  });
}

async function openApi(f: Fixture, options: Options) {
  const memory = createMemoryArtefactObjectStore();
  const store = {
    ...memory,
    putObject: (async (input) => {
      await options.beforeStore?.();
      return memory.putObject(input);
    }) satisfies typeof memory.putObject,
  };
  let lookups = 0;
  let charges = 0;
  let areGuestsDenied = false;
  let areLookupsBroken = false;
  const lookupStore = createPgCredentialLookupStore(f.db);
  const runtime = createProcessRuntime(
    createRlsProcessLayer(f.db, {
      artefactObjectStore: store,
      uploadRoom: {
        limits: options.limits ?? UPLOAD_LIMITS,
        ...(options.appLimits === undefined
          ? {}
          : { appLimits: options.appLimits }),
        onStorageNearlyFull: options.onStorageNearlyFull ?? (() => {}),
      },
    }),
    { publicApiOrigin: "https://api.acme-agent.dev", webOrigin: WEB_ORIGIN },
  );
  const app = createApiApp({
    runtime: {
      ...runtime,
      openUploadAddress: (...args) => {
        lookups += 1;
        return areLookupsBroken
          ? Promise.resolve({
              ok: false,
              error: { _tag: "AuthUnavailable", reason: "no database" },
            })
          : runtime.openUploadAddress(...args);
      },
    },
    lookupStore: {
      ...lookupStore,
      consumeContactBudget: (...args) => {
        charges += 1;
        return areGuestsDenied
          ? Promise.resolve({
              ok: true,
              value: { _tag: "Denied", retryAfterMs: 1_500 },
            })
          : lookupStore.consumeContactBudget(...args);
      },
    },
    jwtVerifier: createTestHumanJwtVerifier(),
    webOrigin: WEB_ORIGIN,
    trustProxy: true,
    fileReceiver: options.fileReceiver,
    uploadMetrics: options.uploadMetrics,
    filePlaces: options.filePlaces,
    ...(options.log
      ? {
          logger: createLogger({
            service: "nech-api",
            scrub: (value) => value,
            sink: options.log,
          }),
          onRequestSpan: options.log,
        }
      : {}),
  });
  const human = signHumanTestJwt(f.user);
  const make = async (
    token = human,
    body: Record<string, unknown> = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await app.request(PATH, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-nech-workspace-id": f.ws,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        conversationId: f.conv,
        filename: "plan.txt",
        ...body,
      }),
    });
    return { status: response.status, body: record(await response.json()) };
  };
  const send = async (
    path: string,
    body: Record<string, unknown>,
    token = human,
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await app.request(path, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-nech-workspace-id": f.ws,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: record(await response.json()) };
  };
  const secret = async (token = human, body: Record<string, unknown> = {}) => {
    const made = await make(token, body);
    expect(made.status).toBe(201);
    return field(made.body, "link").split("#")[1] ?? "";
  };
  const call = (
    method: "GET" | "PUT",
    token: string,
    body?: BodyInit,
    headers: Record<string, string> = {},
  ) =>
    app.request(PATH, {
      method,
      headers: { authorization: `Bearer ${token}`, ...headers },
      ...(body === undefined ? {} : { body }),
    });
  return {
    app,
    runtime,
    human,
    make,
    send,
    secret,
    look: (token: string, headers?: Record<string, string>) =>
      call("GET", token, undefined, headers),
    put: (token: string, body: BodyInit, headers?: Record<string, string>) =>
      call("PUT", token, body, headers),
    objects: () => memory.listKeys(),
    objectBytes: async (key: string) => {
      const [bucket = "", objectKey = ""] = key.includes(":")
        ? key.split(":")
        : ["artefacts", key];
      const read = await memory.getObject(bucket, objectKey);
      if (!read.ok) throw new Error("no object");
      return Buffer.from(read.value.bytes);
    },
    lookups: () => lookups,
    charges: () => charges,
    breakLookups: (isBroken: boolean) => {
      areLookupsBroken = isBroken;
    },
    denyGuests: () => {
      areGuestsDenied = true;
    },
  };
}

export const answer = async (response: Response) => ({
  status: response.status,
  body: record(await response.json()),
});

export async function agentToken(f: Fixture) {
  const participant = randomUUID();
  const connection = randomUUID();
  await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id)
    values (${participant}, ${f.ws}, 'agent', 'member', 'Codex', ${f.owner})`;
  await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
    values (${connection}, ${f.ws}, ${participant}, 'mcp', 'codex')`;
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${f.ws}, ${f.conv}, ${participant}, 'member')`;
  const { rawToken, tokenHash } = generateParticipantToken();
  await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
    values (${f.ws}, ${participant}, ${connection}, 'machine', ${tokenHash}, '{artefacts:write,artefacts:read}')`;
  return { token: rawToken, participant };
}

export function heldLine() {
  const line =
    Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      controller.enqueue(new TextEncoder().encode("a"));
      line.resolve(controller);
    },
  });
  return { body, line: line.promise };
}

export async function untilTrue(isTrue: () => boolean) {
  const end = performance.now() + 5_000;
  while (!isTrue() && performance.now() < end) await Bun.sleep(5);
  expect(isTrue()).toBe(true);
}
