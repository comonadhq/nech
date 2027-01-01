import type {
  ComplianceStorage,
  ComplianceStorageEntry,
} from "@nech/application";
import type { Result } from "@nech/auth";
import {
  ARTEFACT_BUCKET,
  MAX_EXPORT_ARCHIVE_BYTES,
  MAX_ARTEFACT_STORAGE_BYTES,
} from "@nech/domain";
import {
  DEFAULT_STORAGE_SOCKET_TIMEOUT_MS,
  DEFAULT_STORAGE_TOTAL_TIMEOUT_MS,
  parseConfiguredStorageOrigin,
  runConfiguredStorageRequest,
  openConfiguredStorageStream,
  type ConfiguredStorageOrigin,
  type EgressConfigError,
  type EgressFailure,
} from "./egress";
import { isRecord, redactSecrets } from "./redaction";

export interface SupabaseStorageConfig {
  readonly origin: ConfiguredStorageOrigin;
  readonly serviceRoleKey: string;
  readonly ca?: string | Buffer | readonly (string | Buffer)[] | undefined;
}

export interface ArtefactObjectStoreRequestOptions {
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface PutArtefactObjectInput {
  readonly bucket: string;
  readonly objectKey: string;
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly timeoutMs?: number | undefined;
}

export interface GetArtefactObjectResult {
  readonly bytes: Uint8Array;
  readonly contentType: string | null;
}

export type ArtefactObjectStoreError =
  | {
      readonly _tag: "ObjectNotFound";
      readonly bucket: string;
      readonly objectKey: string;
    }
  | {
      readonly _tag: "ObjectAlreadyExists";
      readonly bucket: string;
      readonly objectKey: string;
    }
  | { readonly _tag: "ObjectTooLarge"; readonly maxBytes: number }
  | { readonly _tag: "StorageUnavailable"; readonly reason: string };

export interface ArtefactObjectStoreClient extends ComplianceStorage<ArtefactObjectStoreError> {
  openObjectStream(
    bucket: string,
    key: string,
    sizeBytes: number,
    signal?: AbortSignal,
  ): Promise<Result<ReadableStream<Uint8Array>, ArtefactObjectStoreError>>;
  ensurePrivateBucket(
    bucket?: string,
    options?: ArtefactObjectStoreRequestOptions,
  ): Promise<Result<void, ArtefactObjectStoreError>>;
  putObject(
    input: PutArtefactObjectInput,
  ): Promise<Result<void, ArtefactObjectStoreError>>;
  getObject(
    bucket: string,
    objectKey: string,
    maxBytes?: number,
    options?: ArtefactObjectStoreRequestOptions,
  ): Promise<Result<GetArtefactObjectResult, ArtefactObjectStoreError>>;
  deleteObject(
    bucket: string,
    objectKey: string,
    options?: ArtefactObjectStoreRequestOptions,
  ): Promise<Result<void, ArtefactObjectStoreError>>;
  readonly probeObject?:
    | ((
        bucket: string,
        objectKey: string,
      ) => Promise<Result<boolean, ArtefactObjectStoreError>>)
    | undefined;
}

interface StorageEntry extends ComplianceStorageEntry {
  readonly created_at: string | null;
}

export interface RestoreObjectListing {
  readonly listObjectEntries: (
    bucket: string,
    prefix: string,
  ) => Promise<Result<readonly StorageEntry[], ArtefactObjectStoreError>>;
  readonly listRootFolders?:
    | ((
        bucket: string,
      ) => Promise<Result<readonly string[], ArtefactObjectStoreError>>)
    | undefined;
  readonly probeObject?:
    | ((
        bucket: string,
        objectKey: string,
      ) => Promise<Result<boolean, ArtefactObjectStoreError>>)
    | undefined;
}

function createListing(
  page: (
    bucket: string,
    directory: string,
    options: { limit: number; offset: number },
  ) => Promise<Result<readonly StorageEntry[], ArtefactObjectStoreError>>,
): RestoreObjectListing & Pick<ArtefactObjectStoreClient, "listObjects"> {
  return {
    async listObjects(bucket, prefix, options) {
      const result = await page(bucket, prefix, options);
      if (!result.ok) return result;
      return {
        ok: true,
        value: result.value.map(({ name, folder }) => ({ name, folder })),
      };
    },
    async listObjectEntries(bucket, prefix) {
      const entries: StorageEntry[] = [];
      const directories = [prefix.replace(/\/$/u, "")];
      const limit = 100;
      for (const directory of directories) {
        for (let offset = 0; ; offset += limit) {
          const result = await page(bucket, directory, { offset, limit });
          if (!result.ok) return result;
          for (const entry of result.value) {
            const name = directory + "/" + entry.name;
            if (entry.folder) directories.push(name);
            else if (
              entry.created_at === null ||
              !Number.isFinite(Date.parse(entry.created_at))
            )
              return {
                ok: false,
                error: {
                  _tag: "StorageUnavailable",
                  reason: "missing object creation timestamp",
                },
              };
            entries.push({ ...entry, name });
          }
          if (result.value.length < limit) break;
        }
      }
      return { ok: true, value: entries };
    },
    async listRootFolders(bucket) {
      const folders: string[] = [];
      const limit = 100;
      for (let offset = 0; ; offset += limit) {
        const result = await page(bucket, "", { offset, limit });
        if (!result.ok) return result;
        for (const entry of result.value) {
          if (entry.folder) folders.push(entry.name);
        }
        if (result.value.length < limit) break;
      }
      return { ok: true, value: folders };
    },
  };
}

export interface MemoryArtefactObjectStore
  extends ArtefactObjectStoreClient, RestoreObjectListing {
  hasObject(bucket: string, objectKey: string): boolean;
  setRawObject(
    bucket: string,
    objectKey: string,
    bytes: Uint8Array,
    contentType?: string,
    createdAtMs?: number,
  ): void;
  listKeys(bucket?: string): readonly string[];
}

const BUCKET_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const OBJECT_KEY_PATTERN = /^[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/i;

function validateBucketName(
  bucket: string,
): Result<string, ArtefactObjectStoreError> {
  if (!BUCKET_NAME_PATTERN.test(bucket)) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "invalid artefact bucket name",
      },
    };
  }
  return { ok: true, value: bucket };
}

function validateObjectKey(
  objectKey: string,
): Result<string, ArtefactObjectStoreError> {
  if (
    objectKey.length === 0 ||
    objectKey.length > 512 ||
    !OBJECT_KEY_PATTERN.test(objectKey)
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "invalid artefact storage object key",
      },
    };
  }
  for (const segment of objectKey.split("/")) {
    if (segment === "." || segment === "..") {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "invalid artefact storage object key",
        },
      };
    }
  }
  return { ok: true, value: objectKey };
}

function validateListDirectory(
  prefix: string,
  options: { readonly limit: number; readonly offset: number },
  allowRoot = false,
): Result<string, ArtefactObjectStoreError> {
  if (
    !Number.isSafeInteger(options.limit) ||
    options.limit < 1 ||
    options.limit > 1000 ||
    !Number.isSafeInteger(options.offset) ||
    options.offset < 0
  )
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: "invalid storage page" },
    };
  const trimmed = prefix.replace(/\/$/u, "");
  if (allowRoot && trimmed === "") return { ok: true, value: "" };
  return validateObjectKey(trimmed);
}

function parseJsonBody(body: Buffer): unknown {
  if (body.length === 0) return undefined;
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    return undefined;
  }
}

function readEffectiveStorageStatus(status: number, body: Buffer): number {
  if (status !== 400) return status;
  const parsed = parseJsonBody(body);
  if (!isRecord(parsed)) return status;
  const rawCode = parsed.statusCode;
  if (typeof rawCode === "number" && Number.isSafeInteger(rawCode)) {
    return rawCode;
  }
  if (typeof rawCode === "string" && /^\d{3}$/.test(rawCode)) {
    return Number.parseInt(rawCode, 10);
  }
  return status;
}

function mapEgressFailure(
  error: EgressFailure,
  sentinels: readonly string[],
): ArtefactObjectStoreError {
  switch (error._tag) {
    case "ResponseBodyTooLarge":
      return { _tag: "ObjectTooLarge", maxBytes: error.maxBytes };
    case "RedirectRefused":
      return {
        _tag: "StorageUnavailable",
        reason: `storage refused redirect status ${error.status}`,
      };
    case "EgressTimeout":
      return {
        _tag: "StorageUnavailable",
        reason: `storage ${error.phase} timeout`,
      };
    case "EgressDnsError":
      return {
        _tag: "StorageUnavailable",
        reason: `storage dns ${error.phase} error`,
      };
    case "DestinationRejected":
      return {
        _tag: "StorageUnavailable",
        reason: redactSecrets(error.message, sentinels),
      };
    case "EgressTransportError":
      return {
        _tag: "StorageUnavailable",
        reason: redactSecrets(error.reason, sentinels),
      };
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function readFirstNonEmptyEnv(
  env: Readonly<Record<string, string | undefined>>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const raw = env[key];
    if (raw !== undefined && raw.trim() !== "") {
      return raw.trim();
    }
  }
  return undefined;
}

export function resolveSupabaseStorageConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): Result<SupabaseStorageConfig, EgressConfigError> {
  const rawUrl = readFirstNonEmptyEnv(env, [
    "NECH_STORAGE_URL",
    "SUPABASE_URL",
  ]);
  if (rawUrl === undefined) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason: "NECH_STORAGE_URL or SUPABASE_URL is required",
      },
    };
  }
  const rawKey = readFirstNonEmptyEnv(env, [
    "NECH_STORAGE_SERVICE_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);
  if (rawKey === undefined) {
    return {
      ok: false,
      error: {
        _tag: "InvalidEgressConfig",
        reason:
          "NECH_STORAGE_SERVICE_KEY or SUPABASE_SERVICE_ROLE_KEY is required",
      },
    };
  }
  const origin = parseConfiguredStorageOrigin(rawUrl, {
    nodeEnv: env.NODE_ENV,
  });
  if (!origin.ok) {
    return origin;
  }
  return {
    ok: true,
    value: {
      origin: origin.value,
      serviceRoleKey: rawKey,
    },
  };
}

export function createSupabaseArtefactObjectStore(
  config: SupabaseStorageConfig,
): ArtefactObjectStoreClient &
  RestoreObjectListing & { probeBucket(): Promise<boolean> } {
  const sentinels = [config.serviceRoleKey];
  const baseHeaders = {
    apikey: config.serviceRoleKey,
    Authorization: `Bearer ${config.serviceRoleKey}`,
  };

  function assertPrivateBucketBody(
    body: Buffer,
  ): Result<void, ArtefactObjectStoreError> {
    const parsed = parseJsonBody(body);
    if (!isRecord(parsed) || parsed.public !== false) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "configured artefacts bucket is not private",
        },
      };
    }
    return { ok: true, value: undefined };
  }

  function resolveRequestTimeoutOptions(timeoutMs: number | undefined): Result<
    {
      readonly totalTimeoutMs?: number | undefined;
      readonly socketTimeoutMs?: number | undefined;
    },
    ArtefactObjectStoreError
  > {
    if (timeoutMs === undefined) {
      return { ok: true, value: {} };
    }
    const clamped = Math.min(
      DEFAULT_STORAGE_TOTAL_TIMEOUT_MS,
      Math.floor(timeoutMs),
    );
    if (!Number.isFinite(clamped) || clamped <= 0) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "storage request time budget exceeded",
        },
      };
    }
    return {
      ok: true,
      value: {
        totalTimeoutMs: clamped,
        socketTimeoutMs: Math.min(DEFAULT_STORAGE_SOCKET_TIMEOUT_MS, clamped),
      },
    };
  }

  async function verifyExistingBucketPrivate(
    bucket: string,
    timeoutMs?: number,
  ): Promise<Result<void, ArtefactObjectStoreError>> {
    const timeoutOpts = resolveRequestTimeoutOptions(timeoutMs);
    if (!timeoutOpts.ok) return timeoutOpts;
    const res = await runConfiguredStorageRequest(
      config.origin,
      {
        method: "GET",
        path: `/storage/v1/bucket/${bucket}`,
        headers: baseHeaders,
        secretSentinels: sentinels,
      },
      { maxResponseBytes: 65_536, ca: config.ca, ...timeoutOpts.value },
    );
    if (!res.ok) {
      return { ok: false, error: mapEgressFailure(res.error, sentinels) };
    }
    if (res.value.status !== 200) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `bucket verification failed with status ${res.value.status}`,
        },
      };
    }
    return assertPrivateBucketBody(res.value.body);
  }

  async function ensurePrivateBucket(
    bucket: string = ARTEFACT_BUCKET,
    options?: ArtefactObjectStoreRequestOptions,
  ): Promise<Result<void, ArtefactObjectStoreError>> {
    const checkedBucket = validateBucketName(bucket);
    if (!checkedBucket.ok) return checkedBucket;

    const deadlineMs =
      options?.timeoutMs !== undefined
        ? Date.now() + options.timeoutMs
        : undefined;
    const lookupTimeout = resolveRequestTimeoutOptions(
      deadlineMs !== undefined ? deadlineMs - Date.now() : undefined,
    );
    if (!lookupTimeout.ok) return lookupTimeout;

    const existing = await runConfiguredStorageRequest(
      config.origin,
      {
        method: "GET",
        path: `/storage/v1/bucket/${checkedBucket.value}`,
        headers: baseHeaders,
        secretSentinels: sentinels,
      },
      { maxResponseBytes: 65_536, ca: config.ca, ...lookupTimeout.value },
    );
    if (!existing.ok) {
      return {
        ok: false,
        error: mapEgressFailure(existing.error, sentinels),
      };
    }
    if (existing.value.status === 200) {
      return assertPrivateBucketBody(existing.value.body);
    }

    const existingEffective = readEffectiveStorageStatus(
      existing.value.status,
      existing.value.body,
    );
    if (existingEffective !== 404) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `bucket lookup failed with status ${existing.value.status}`,
        },
      };
    }

    const createTimeout = resolveRequestTimeoutOptions(
      deadlineMs !== undefined ? deadlineMs - Date.now() : undefined,
    );
    if (!createTimeout.ok) return createTimeout;

    const created = await runConfiguredStorageRequest(
      config.origin,
      {
        method: "POST",
        path: "/storage/v1/bucket",
        headers: {
          ...baseHeaders,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: checkedBucket.value,
          name: checkedBucket.value,
          public: false,
          file_size_limit:
            checkedBucket.value === "workspace-exports"
              ? MAX_EXPORT_ARCHIVE_BYTES
              : MAX_ARTEFACT_STORAGE_BYTES,
        }),
        secretSentinels: sentinels,
      },
      { maxResponseBytes: 65_536, ca: config.ca, ...createTimeout.value },
    );
    if (!created.ok) {
      return { ok: false, error: mapEgressFailure(created.error, sentinels) };
    }
    if (created.value.status === 200 || created.value.status === 201) {
      return { ok: true, value: undefined };
    }
    const createdEffective = readEffectiveStorageStatus(
      created.value.status,
      created.value.body,
    );
    if (createdEffective === 409) {
      return verifyExistingBucketPrivate(
        checkedBucket.value,
        deadlineMs !== undefined ? deadlineMs - Date.now() : undefined,
      );
    }
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: `bucket creation failed with status ${created.value.status}`,
      },
    };
  }

  return {
    probeBucket: async () =>
      (await ensurePrivateBucket(ARTEFACT_BUCKET, { timeoutMs: 1500 })).ok,
    ensurePrivateBucket,

    async putObject(
      input: PutArtefactObjectInput,
    ): Promise<Result<void, ArtefactObjectStoreError>> {
      const checkedBucket = validateBucketName(input.bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(input.objectKey);
      if (!checkedKey.ok) return checkedKey;
      const timeoutOpts = resolveRequestTimeoutOptions(input.timeoutMs);
      if (!timeoutOpts.ok) return timeoutOpts;

      const res = await runConfiguredStorageRequest(
        config.origin,
        {
          method: "POST",
          path: `/storage/v1/object/${checkedBucket.value}/${checkedKey.value}`,
          headers: {
            ...baseHeaders,
            "Content-Type": input.contentType,
            "x-upsert": "false",
            "cache-control": "no-store",
          },
          body: input.bytes,
          secretSentinels: sentinels,
        },
        { maxResponseBytes: 65_536, ca: config.ca, ...timeoutOpts.value },
      );
      if (!res.ok) {
        return { ok: false, error: mapEgressFailure(res.error, sentinels) };
      }
      if (res.value.status === 200 || res.value.status === 201) {
        return { ok: true, value: undefined };
      }
      const effective = readEffectiveStorageStatus(
        res.value.status,
        res.value.body,
      );
      if (effective === 409) {
        return {
          ok: false,
          error: {
            _tag: "ObjectAlreadyExists",
            bucket: checkedBucket.value,
            objectKey: checkedKey.value,
          },
        };
      }
      if (effective === 413) {
        return {
          ok: false,
          error: {
            _tag: "ObjectTooLarge",
            maxBytes: MAX_ARTEFACT_STORAGE_BYTES,
          },
        };
      }
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `storage upload failed with status ${res.value.status}`,
        },
      };
    },

    async getObject(
      bucket: string,
      objectKey: string,
      maxBytes: number = MAX_ARTEFACT_STORAGE_BYTES,
      options?: ArtefactObjectStoreRequestOptions,
    ): Promise<Result<GetArtefactObjectResult, ArtefactObjectStoreError>> {
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(objectKey);
      if (!checkedKey.ok) return checkedKey;
      const timeoutOpts = resolveRequestTimeoutOptions(options?.timeoutMs);
      if (!timeoutOpts.ok) return timeoutOpts;

      const res = await runConfiguredStorageRequest(
        config.origin,
        {
          method: "GET",
          path: `/storage/v1/object/${checkedBucket.value}/${checkedKey.value}`,
          headers: baseHeaders,
          secretSentinels: sentinels,
        },
        {
          maxResponseBytes: maxBytes,
          ca: config.ca,
          signal: options?.signal,
          ...timeoutOpts.value,
        },
      );
      if (!res.ok) {
        return { ok: false, error: mapEgressFailure(res.error, sentinels) };
      }
      if (res.value.status === 200) {
        return {
          ok: true,
          value: {
            bytes: new Uint8Array(
              res.value.body.buffer,
              res.value.body.byteOffset,
              res.value.body.byteLength,
            ),
            contentType: res.value.headers["content-type"] ?? null,
          },
        };
      }
      const effective = readEffectiveStorageStatus(
        res.value.status,
        res.value.body,
      );
      if (effective === 404) {
        return {
          ok: false,
          error: {
            _tag: "ObjectNotFound",
            bucket: checkedBucket.value,
            objectKey: checkedKey.value,
          },
        };
      }
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `storage download failed with status ${res.value.status}`,
        },
      };
    },

    async openObjectStream(bucket, key, sizeBytes, signal) {
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(key);
      if (!checkedKey.ok) return checkedKey;
      const result = await openConfiguredStorageStream(
        config.origin,
        "/storage/v1/object/" + checkedBucket.value + "/" + checkedKey.value,
        baseHeaders,
        sizeBytes,
        { ca: config.ca },
        signal,
      );
      return result.ok
        ? result
        : { ok: false, error: mapEgressFailure(result.error, sentinels) };
    },

    ...createListing(async (bucket, prefix, options) => {
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const directory = validateListDirectory(prefix, options, true);
      if (!directory.ok) return directory;
      const res = await runConfiguredStorageRequest(
        config.origin,
        {
          method: "POST",
          path: "/storage/v1/object/list/" + checkedBucket.value,
          headers: { ...baseHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({
            prefix: directory.value,
            limit: options.limit,
            offset: options.offset,
            sortBy: { column: "name", order: "asc" },
          }),
          secretSentinels: sentinels,
        },
        { maxResponseBytes: 4_194_304, ca: config.ca },
      );
      if (!res.ok)
        return { ok: false, error: mapEgressFailure(res.error, sentinels) };
      const rows = parseJsonBody(res.value.body);
      if (res.value.status !== 200 || !Array.isArray(rows))
        return {
          ok: false,
          error: { _tag: "StorageUnavailable", reason: "storage list failed" },
        };
      const entries: StorageEntry[] = [];
      for (const row of rows) {
        if (
          !isRecord(row) ||
          typeof row.name !== "string" ||
          row.name.includes("/") ||
          !validateObjectKey(row.name).ok ||
          (row.id !== null && typeof row.id !== "string")
        )
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "invalid storage entry",
            },
          };
        entries.push({
          name: row.name,
          folder: row.id === null,
          created_at:
            typeof row.created_at === "string" ? row.created_at : null,
        });
      }
      return { ok: true, value: entries };
    }),

    async probeObject(
      bucket: string,
      objectKey: string,
    ): Promise<Result<boolean, ArtefactObjectStoreError>> {
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(objectKey);
      if (!checkedKey.ok) return checkedKey;
      const path = `/storage/v1/object/${checkedBucket.value}/${checkedKey.value}`;
      const res = await runConfiguredStorageRequest(
        config.origin,
        {
          method: "GET",
          path,
          headers: { ...baseHeaders, Range: "bytes=0-0" },
          secretSentinels: sentinels,
        },
        { maxResponseBytes: 65_536, ca: config.ca },
      );
      if (!res.ok) {
        if (
          res.error._tag === "ResponseBodyTooLarge" &&
          res.error.status === 200
        ) {
          return { ok: true, value: true };
        }
        return { ok: false, error: mapEgressFailure(res.error, sentinels) };
      }
      if (res.value.status === 200 || res.value.status === 206) {
        return { ok: true, value: true };
      }
      const effectiveStatus = readEffectiveStorageStatus(
        res.value.status,
        res.value.body,
      );
      if (effectiveStatus === 404) {
        return { ok: true, value: false };
      }
      if (effectiveStatus === 416) {
        const emptyRes = await runConfiguredStorageRequest(
          config.origin,
          {
            method: "GET",
            path,
            headers: baseHeaders,
            secretSentinels: sentinels,
          },
          { maxResponseBytes: 65_536, ca: config.ca },
        );
        if (!emptyRes.ok) {
          if (
            emptyRes.error._tag === "ResponseBodyTooLarge" &&
            emptyRes.error.status === 200
          ) {
            return { ok: true, value: true };
          }
          return {
            ok: false,
            error: mapEgressFailure(emptyRes.error, sentinels),
          };
        }
        if (emptyRes.value.status === 200) {
          return { ok: true, value: true };
        }
        if (
          readEffectiveStorageStatus(
            emptyRes.value.status,
            emptyRes.value.body,
          ) === 404
        ) {
          return { ok: true, value: false };
        }
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: `storage object probe failed with status ${emptyRes.value.status}`,
          },
        };
      }
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `storage object probe failed with status ${res.value.status}`,
        },
      };
    },

    async deleteObject(
      bucket: string,
      objectKey: string,
      options?: ArtefactObjectStoreRequestOptions,
    ): Promise<Result<void, ArtefactObjectStoreError>> {
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(objectKey);
      if (!checkedKey.ok) return checkedKey;
      const timeoutOpts = resolveRequestTimeoutOptions(options?.timeoutMs);
      if (!timeoutOpts.ok) return timeoutOpts;

      const res = await runConfiguredStorageRequest(
        config.origin,
        {
          method: "DELETE",
          path: `/storage/v1/object/${checkedBucket.value}/${checkedKey.value}`,
          headers: baseHeaders,
          secretSentinels: sentinels,
        },
        { maxResponseBytes: 65_536, ca: config.ca, ...timeoutOpts.value },
      );
      if (!res.ok) {
        return { ok: false, error: mapEgressFailure(res.error, sentinels) };
      }
      if (res.value.status === 200 || res.value.status === 204) {
        return { ok: true, value: undefined };
      }
      const effective = readEffectiveStorageStatus(
        res.value.status,
        res.value.body,
      );
      if (effective === 404) {
        return { ok: true, value: undefined };
      }
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `storage delete failed with status ${res.value.status}`,
        },
      };
    },
  };
}

export function createMemoryArtefactObjectStore(): MemoryArtefactObjectStore {
  const buckets = new Set<string>([ARTEFACT_BUCKET]);
  const objects = new Map<
    string,
    {
      readonly bytes: Uint8Array;
      readonly contentType: string;
      readonly createdAt: string;
    }
  >();

  const compoundKey = (bucket: string, objectKey: string): string =>
    `${bucket}:${objectKey}`;

  return {
    async ensurePrivateBucket(
      bucket: string = ARTEFACT_BUCKET,
    ): Promise<Result<void, ArtefactObjectStoreError>> {
      const checked = validateBucketName(bucket);
      if (!checked.ok) return checked;
      buckets.add(checked.value);
      return { ok: true, value: undefined };
    },

    async putObject(
      input: PutArtefactObjectInput,
    ): Promise<Result<void, ArtefactObjectStoreError>> {
      const checkedBucket = validateBucketName(input.bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(input.objectKey);
      if (!checkedKey.ok) return checkedKey;
      buckets.add(checkedBucket.value);
      const key = compoundKey(checkedBucket.value, checkedKey.value);
      if (objects.has(key)) {
        return {
          ok: false,
          error: {
            _tag: "ObjectAlreadyExists",
            bucket: checkedBucket.value,
            objectKey: checkedKey.value,
          },
        };
      }
      objects.set(key, {
        bytes: new Uint8Array(input.bytes),
        contentType: input.contentType,
        createdAt: new Date().toISOString(),
      });
      return { ok: true, value: undefined };
    },

    async getObject(
      bucket: string,
      objectKey: string,
      maxBytes: number = MAX_ARTEFACT_STORAGE_BYTES,
    ): Promise<Result<GetArtefactObjectResult, ArtefactObjectStoreError>> {
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(objectKey);
      if (!checkedKey.ok) return checkedKey;
      const stored = objects.get(
        compoundKey(checkedBucket.value, checkedKey.value),
      );
      if (stored === undefined) {
        return {
          ok: false,
          error: {
            _tag: "ObjectNotFound",
            bucket: checkedBucket.value,
            objectKey: checkedKey.value,
          },
        };
      }
      if (stored.bytes.length > maxBytes) {
        return {
          ok: false,
          error: { _tag: "ObjectTooLarge", maxBytes },
        };
      }
      return {
        ok: true,
        value: {
          bytes: new Uint8Array(stored.bytes),
          contentType: stored.contentType,
        },
      };
    },

    async openObjectStream(bucket, key, sizeBytes) {
      const object = await this.getObject(bucket, key, sizeBytes);
      if (!object.ok) return object;
      if (object.value.bytes.length !== sizeBytes)
        return {
          ok: false,
          error: { _tag: "StorageUnavailable", reason: "incomplete export" },
        };
      return {
        ok: true,
        value: new ReadableStream({
          start(controller) {
            controller.enqueue(object.value.bytes);
            controller.close();
          },
        }),
      };
    },

    ...createListing(async (bucket, prefix, options) => {
      const directory = validateListDirectory(prefix, options, true);
      if (!directory.ok) return directory;
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const start =
        directory.value === ""
          ? bucket + ":"
          : compoundKey(bucket, directory.value + "/");
      const folders = new Set<string>();
      const files: StorageEntry[] = [];
      for (const [key, object] of objects) {
        if (!key.startsWith(start)) continue;
        const relative = key.slice(start.length);
        const slash = relative.indexOf("/");
        if (slash < 0)
          files.push({
            name: relative,
            folder: false,
            created_at: object.createdAt,
          });
        else folders.add(relative.slice(0, slash));
      }
      const entries = [
        ...[...folders]
          .sort()
          .map((name) => ({ name, folder: true, created_at: null })),
        ...files.sort((a, b) =>
          a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
        ),
      ];
      return {
        ok: true,
        value: entries.slice(options.offset, options.offset + options.limit),
      };
    }),

    async probeObject(
      bucket: string,
      objectKey: string,
    ): Promise<Result<boolean, ArtefactObjectStoreError>> {
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(objectKey);
      if (!checkedKey.ok) return checkedKey;
      return {
        ok: true,
        value: objects.has(compoundKey(checkedBucket.value, checkedKey.value)),
      };
    },

    async deleteObject(
      bucket: string,
      objectKey: string,
    ): Promise<Result<void, ArtefactObjectStoreError>> {
      const checkedBucket = validateBucketName(bucket);
      if (!checkedBucket.ok) return checkedBucket;
      const checkedKey = validateObjectKey(objectKey);
      if (!checkedKey.ok) return checkedKey;
      objects.delete(compoundKey(checkedBucket.value, checkedKey.value));
      return { ok: true, value: undefined };
    },

    hasObject(bucket: string, objectKey: string): boolean {
      return objects.has(compoundKey(bucket, objectKey));
    },

    setRawObject(
      bucket: string,
      objectKey: string,
      bytes: Uint8Array,
      contentType: string = "application/octet-stream",
      createdAtMs = Date.now(),
    ): void {
      buckets.add(bucket);
      objects.set(compoundKey(bucket, objectKey), {
        bytes: new Uint8Array(bytes),
        contentType,
        createdAt: new Date(createdAtMs).toISOString(),
      });
    },

    listKeys(bucket?: string): readonly string[] {
      const prefix = bucket === undefined ? "" : `${bucket}:`;
      const keys: string[] = [];
      for (const key of objects.keys()) {
        if (prefix === "" || key.startsWith(prefix)) {
          keys.push(prefix === "" ? key : key.slice(prefix.length));
        }
      }
      return keys;
    },
  };
}
