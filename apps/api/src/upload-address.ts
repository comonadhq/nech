import { hashBearerToken, type OpenedUploadAddress } from "@nech/auth";
import {
  MAX_ARTEFACT_UPLOAD_BYTES,
  UPLOAD_ADDRESS_LATE_BYTES_SECONDS,
  UPLOAD_PARTS,
  UPLOAD_SENDER_KINDS,
  uploadRefusalMessage,
  type ArtefactOperationFailure,
  type OnUploadPart,
  type UploadPart,
} from "@nech/domain";
import { isCommitOutcomeUnknown } from "@nech/contracts";
import type { Context, Hono } from "hono";
import { endOfFile } from "./artefacts";
import {
  mapAuthFailureToApiError,
  mapDomainFailureToApiError,
  type ApiErrorSpec,
} from "./errors";
import {
  NO_FREE_FILE_PLACE,
  fileCallerOf,
  filePlaces,
  takePlaceAndMemory,
  type FilePlace,
} from "./file-places";
import { fileReceiver, reasonOf, type Received } from "./file-receiver";
import { resolveClientIp, routeLimit } from "./ip-limit";
import type { ApiAppDeps } from "./main";
import { jsonApiError } from "./router";

export interface UploadMetrics {
  readonly increment: (name: string) => void;
  readonly observe: (name: string, value: number) => void;
}

export const UPLOAD_ADDRESS_PATH = "/v1/artefacts/upload-address";
export const UPLOAD_FILENAME_HEADER = "X-Nech-Filename";

const MINUTE_MS = 60_000;
const ASK_AGAIN_MS = 5_000;
const WRONG_TOKENS = { maxRequests: 30, windowMs: MINUTE_MS };
const CALLS_OF_ONE_ADDRESS = { maxRequests: 60, windowMs: 15 * MINUTE_MS };

const ENDED: ApiErrorSpec = {
  code: "ARTEFACT_UNAVAILABLE",
  message: "This upload link does not exist, or it ended. Ask for a new one.",
  httpStatus: 404,
  trpcCode: "NOT_FOUND",
};
const TRIED_OUT: ApiErrorSpec = {
  ...ENDED,
  message: uploadRefusalMessage("tries"),
};
const LAST_TRY_CAN_BE_THERE: ApiErrorSpec = {
  ...ENDED,
  message:
    "This upload link had too many tries, so it ended. If your last try got no answer, look in the chat first. If the file is not there, ask for a new link.",
};
const HAS_A_FILE: ApiErrorSpec = {
  code: "CONFLICT",
  message: "This upload link already has a file. Ask for a new link.",
  httpStatus: 409,
  trpcCode: "CONFLICT",
};
const HAS_THIS_FILE_PERHAPS: ApiErrorSpec = {
  ...HAS_A_FILE,
  message:
    "This upload link already has a file. Look in the chat before you send it again.",
};
const TOO_LARGE: ApiErrorSpec = {
  code: "PAYLOAD_TOO_LARGE",
  message: "This file is larger than 25 MB. Nothing was saved.",
  httpStatus: 413,
  trpcCode: "PAYLOAD_TOO_LARGE",
};
const OTHER_SIZE: ApiErrorSpec = {
  code: "INVALID_INPUT",
  message:
    "The file has a different size than at the start. Nothing was saved. Choose it again.",
  httpStatus: 400,
  trpcCode: "BAD_REQUEST",
};
const BROKEN: ApiErrorSpec = {
  code: "INVALID_INPUT",
  message:
    "The connection broke before the file was complete. Nothing was saved. Send the file again.",
  httpStatus: 400,
  trpcCode: "BAD_REQUEST",
};
const NO_ANSWER: ApiErrorSpec = {
  code: "STORAGE_UNAVAILABLE",
  message:
    "Nech does not know if the file was saved. Send the same file again. It is never saved two times.",
  httpStatus: 503,
  trpcCode: "INTERNAL_SERVER_ERROR",
  isOutcomeUnknown: true,
};

const TOO_SLOW: ApiErrorSpec = {
  code: "INVALID_INPUT",
  message:
    "The connection is too slow for this file. Nothing was saved. Use a faster connection or a smaller file.",
  httpStatus: 400,
  trpcCode: "BAD_REQUEST",
};
const ENDED_WHILE_IT_CAME: ApiErrorSpec = {
  ...ENDED,
  message:
    "This upload link ended before the file was complete. Nothing was saved. Ask for a new link.",
};
const NO_DISK: ApiErrorSpec = {
  ...NO_FREE_FILE_PLACE,
  message:
    "Nech could not take this file. Nothing was saved. Try again in some seconds.",
};
const NO_PLACE_AND_NO_TRY: ApiErrorSpec = {
  ...ENDED,
  message:
    "Nech had no place for this file, and this link has no more tries. Nothing was saved. Ask for a new link.",
};
export const UPLOAD_REFUSALS: Readonly<Record<string, ApiErrorSpec>> = {
  ENDED,
  TRIED_OUT,
  LAST_TRY_CAN_BE_THERE,
  HAS_A_FILE,
  HAS_THIS_FILE_PERHAPS,
  TOO_LARGE,
  OTHER_SIZE,
  BROKEN,
  NO_ANSWER,
  TOO_SLOW,
  ENDED_WHILE_IT_CAME,
  NO_DISK,
  NO_PLACE_AND_NO_TRY,
};
const NOT_RECEIVED: Record<
  Exclude<Received["kind"], "received" | "refused">,
  ApiErrorSpec
> = {
  too_large: TOO_LARGE,
  no_slot: NO_FREE_FILE_PLACE,
  no_disk: NO_DISK,
  broken: BROKEN,
  too_slow: TOO_SLOW,
  late: ENDED_WHILE_IT_CAME,
};
const COUNTED: Partial<Record<Received["kind"], string>> = {
  broken: "uploads_broken_total",
  too_slow: "uploads_too_slow_total",
  no_slot: "uploads_without_slot_total",
  no_disk: "uploads_without_disk_total",
};

function startUploadTimes() {
  const times = new Map<UploadPart, number>();
  const onPart: OnUploadPart = (part, milliseconds) => {
    times.set(part, (times.get(part) ?? 0) + milliseconds);
  };
  const measure = async <T>(part: UploadPart, work: Promise<T>): Promise<T> => {
    const startedAt = performance.now();
    try {
      return await work;
    } finally {
      onPart(part, performance.now() - startedAt);
    }
  };
  return {
    onPart,
    measure,
    tell: (metrics: UploadMetrics) => {
      for (const [part, time] of times)
        metrics.observe(`upload_${part}_ms`, time);
    },
    header: () =>
      UPLOAD_PARTS.map(
        (part) => `${part};dur=${Math.round(times.get(part) ?? 0)}`,
      ).join(", "),
  };
}

const WORKSPACE_FULL =
  "This Workspace has no space for new files. Nothing was saved. Its owner can make space.";

const nextQuestionAt = ({
  appUpload,
  expiresAt,
}: OpenedUploadAddress): number =>
  appUpload === null
    ? expiresAt.getTime()
    : Math.min(expiresAt.getTime(), Date.now() + ASK_AGAIN_MS);

const invalid = (message: string): ApiErrorSpec => ({
  code: "INVALID_INPUT",
  message,
  httpStatus: 400,
  trpcCode: "BAD_REQUEST",
});

const tooMany = (retryAfterSeconds: number): ApiErrorSpec => ({
  code: "RATE_LIMITED",
  message: "Too many tries. Wait, and then try again.",
  retryAfterSeconds,
  httpStatus: 429,
  trpcCode: "TOO_MANY_REQUESTS",
});

function refusalOf(failure: ArtefactOperationFailure): ApiErrorSpec {
  switch (failure._tag) {
    case "ArtefactUnavailable":
    case "ConversationUnavailable":
    case "Forbidden":
    case "Unauthenticated":
      return ENDED;
    case "Conflict":
      return ENDED;
    case "IdempotencyConflict":
      return HAS_A_FILE;
    case "PayloadTooLarge":
      return TOO_LARGE;
    case "QuotaExceeded":
      if (
        failure.refusal.kind === "uploads" &&
        failure.refusal.limit === "tries"
      )
        return TRIED_OUT;
      if (failure.refusal.kind === "read_only") return ENDED;
      return failure.refusal.kind === "dimension"
        ? { ...mapDomainFailureToApiError(failure), message: WORKSPACE_FULL }
        : mapDomainFailureToApiError(failure);
    case "StorageUnavailable":
      return isCommitOutcomeUnknown(failure.reason)
        ? NO_ANSWER
        : mapDomainFailureToApiError(failure);
    default:
      return mapDomainFailureToApiError(failure);
  }
}

const NO_METRICS: UploadMetrics = {
  increment: () => {},
  observe: () => {},
};

function isAllowedOrigin(c: Context, webOrigin: string): boolean {
  const origin = c.req.header("origin");
  return origin === undefined || origin === webOrigin;
}

function tokenOf(c: Context): string {
  return /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
}

function filenameOf(c: Context): string | null | undefined {
  const encoded = c.req.header(UPLOAD_FILENAME_HEADER);
  if (encoded === undefined) return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}

export function mountUploadAddressHeaders(app: Hono, webOrigin: string): void {
  app.use(UPLOAD_ADDRESS_PATH, async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Vary", "Origin");
    if (c.req.header("origin") === webOrigin) {
      c.header("Access-Control-Allow-Origin", webOrigin);
      c.header("Access-Control-Expose-Headers", "Retry-After");
    }
    await next();
  });
}

export function mountUploadAddressRoutes(
  app: Hono,
  deps: Pick<
    ApiAppDeps,
    | "runtime"
    | "lookupStore"
    | "sharedLimiter"
    | "trustProxy"
    | "now"
    | "fileReceiver"
    | "filePlaces"
    | "logger"
    | "uploadMetrics"
  > & { readonly webOrigin: string },
): void {
  const { runtime, webOrigin } = deps;
  const receiver = deps.fileReceiver ?? fileReceiver;
  const metrics = deps.uploadMetrics ?? NO_METRICS;
  const limit = (name: string, budget: typeof WRONG_TOKENS) =>
    routeLimit(deps.sharedLimiter, name, budget);
  const wrongTokens = limit("upload-address-wrong", WRONG_TOKENS);
  const calls = limit("upload-address-call", CALLS_OF_ONE_ADDRESS);
  const now = () => deps.now?.() ?? new Date();
  const tellNoDisk = (reason: string) =>
    deps.logger?.warn("The disk took no file of an upload", { reason });

  const open = async (
    token: string,
    graceSeconds: number,
  ): Promise<OpenedUploadAddress | ApiErrorSpec> => {
    const opened = await runtime.openUploadAddress(token, graceSeconds);
    if (opened.ok) return opened.value;
    return opened.error._tag === "Unauthenticated"
      ? ENDED
      : mapAuthFailureToApiError(opened.error);
  };

  const admit = async (
    c: Context,
  ): Promise<
    | { readonly token: string; readonly address: OpenedUploadAddress }
    | ApiErrorSpec
  > => {
    if (!isAllowedOrigin(c, webOrigin))
      return {
        code: "FORBIDDEN",
        message: "origin not allowed",
        httpStatus: 403,
        trpcCode: "FORBIDDEN",
      };
    if (new URL(c.req.url).searchParams.size > 0)
      return invalid("This address takes no query parameters.");
    const token = tokenOf(c);
    if (!runtime.uploadAddressTokens.isMadeHere(token)) {
      const wait = await wrongTokens(
        resolveClientIp(c, deps.trustProxy === true),
        now().getTime(),
      );
      return wait > 0 ? tooMany(wait) : ENDED;
    }
    const wait = await calls(hashBearerToken(token), now().getTime());
    if (wait > 0) return tooMany(wait);
    const address = await open(token, 0);
    if ("code" in address) return address;
    return address.state === "open" && !address.hasTriesLeft
      ? TRIED_OUT
      : { token, address };
  };

  const chargeGuest = async ({
    principal,
  }: OpenedUploadAddress): Promise<ApiErrorSpec | null> => {
    if (principal.kind !== "external-contact") return null;
    const charge = await deps.lookupStore.consumeContactBudget(
      principal.workspaceId,
      principal.contactId,
      "request",
      now(),
    );
    if (!charge.ok) return mapAuthFailureToApiError(charge.error);
    return charge.value._tag === "Denied"
      ? tooMany(Math.max(1, Math.ceil(charge.value.retryAfterMs / 1000)))
      : null;
  };

  app.options(UPLOAD_ADDRESS_PATH, (c) => {
    if (c.req.header("origin") !== webOrigin)
      return jsonApiError(c, {
        code: "FORBIDDEN",
        message: "origin not allowed",
        httpStatus: 403,
        trpcCode: "FORBIDDEN",
      });
    c.header("Access-Control-Allow-Methods", "GET, PUT");
    c.header(
      "Access-Control-Allow-Headers",
      `Authorization, Content-Type, ${UPLOAD_FILENAME_HEADER}`,
    );
    c.header("Access-Control-Max-Age", "600");
    return c.body(null, 204);
  });

  app.get(UPLOAD_ADDRESS_PATH, async (c) => {
    const admitted = await admit(c);
    if ("code" in admitted) return jsonApiError(c, admitted);
    const { address } = admitted;
    if (address.appUpload !== null) return jsonApiError(c, ENDED);
    return c.json({
      senderName: address.ownerName,
      senderKind: UPLOAD_SENDER_KINDS[address.ownerKind],
      workspaceName: address.workspaceName,
      conversationKind: address.conversationKind,
      conversationName: address.conversationName,
      filename: address.filename,
      state: address.state,
      expiresAt: address.expiresAt.toISOString(),
      maxBytes: MAX_ARTEFACT_UPLOAD_BYTES,
    });
  });

  app.put(UPLOAD_ADDRESS_PATH, async (c) => {
    const admitted = await admit(c);
    if ("code" in admitted)
      return jsonApiError(
        c,
        admitted === TRIED_OUT ? LAST_TRY_CAN_BE_THERE : admitted,
      );
    const { token, address: owned } = admitted;
    const { appUpload } = owned;
    const filename = filenameOf(c);
    if (filename === undefined)
      return jsonApiError(
        c,
        invalid(`${UPLOAD_FILENAME_HEADER} must be percent-encoded UTF-8.`),
      );
    const refused = await chargeGuest(owned);
    if (refused !== null) return jsonApiError(c, refused);

    const request = c.req.raw;
    const tries: { refusal: ApiErrorSpec } = { refusal: ENDED };
    const askedAt = performance.now();
    let startedAt = askedAt;
    const received = await receiver.receive(request, {
      sender: {
        workspaceId: owned.principal.workspaceId,
        callerId:
          appUpload !== null && owned.principal.kind === "human"
            ? owned.principal.userId
            : owned.principal.participantId,
        isGuest: owned.principal.kind === "external-contact",
        isLink: appUpload === null,
      },
      maxBytes: appUpload?.sizeBytes ?? MAX_ARTEFACT_UPLOAD_BYTES,
      endsAt: nextQuestionAt(owned),
      askForMoreTime: async () => {
        const again = await open(token, UPLOAD_ADDRESS_LATE_BYTES_SECONDS);
        if (again === ENDED) return null;
        const soon = Date.now() + ASK_AGAIN_MS;
        if ("code" in again) return soon;
        const end = again.expiresAt.getTime();
        return end > Date.now()
          ? nextQuestionAt(again)
          : Math.min(end + UPLOAD_ADDRESS_LATE_BYTES_SECONDS * 1_000, soon);
      },
      mayStart: async () => {
        startedAt = performance.now();
        metrics.observe("upload_slot_wait_ms", startedAt - askedAt);
        const taken = await runtime.runTakeUploadTry(owned, {
          signal: request.signal,
        });
        if (taken.ok) return true;
        const refusal = refusalOf(taken.error);
        tries.refusal =
          refusal !== TRIED_OUT
            ? refusal
            : owned.state === "open"
              ? LAST_TRY_CAN_BE_THERE
              : HAS_THIS_FILE_PERHAPS;
        return false;
      },
    });
    if (received.kind !== "received") {
      const counter = COUNTED[received.kind];
      if (counter !== undefined) metrics.increment(counter);
      if (received.kind === "no_disk") tellNoDisk(received.reason);
      return jsonApiError(
        c,
        received.kind === "refused"
          ? tries.refusal
          : received.kind === "too_large" && appUpload !== null
            ? OTHER_SIZE
            : NOT_RECEIVED[received.kind],
      );
    }
    metrics.observe("upload_receiving_ms", performance.now() - startedAt);
    const { file } = received;
    const times = startUploadTimes();
    let place: FilePlace | null = null;
    try {
      if (appUpload !== null && file.sizeBytes !== appUpload.sizeBytes)
        return jsonApiError(c, OTHER_SIZE);
      if (file.sizeBytes === 0)
        return jsonApiError(c, invalid("This file is empty."));
      const address = await times.measure(
        "rights",
        open(token, UPLOAD_ADDRESS_LATE_BYTES_SECONDS),
      );
      if ("code" in address) return jsonApiError(c, address);
      const waitsSince = performance.now();
      place = await takePlaceAndMemory(
        fileCallerOf(address.principal),
        file.sizeBytes,
        request.signal,
        deps.filePlaces ?? filePlaces,
      );
      const hasPlace =
        place !== null && (await place.startWork(file.sizeBytes));
      metrics.observe("upload_place_wait_ms", performance.now() - waitsSince);
      if (place === null || !hasPlace) {
        metrics.increment("uploads_without_place_total");
        return jsonApiError(
          c,
          address.state === "open" && !address.hasTriesLeft
            ? NO_PLACE_AND_NO_TRY
            : NO_FREE_FILE_PLACE,
        );
      }
      const bytes = await times
        .measure("read", file.read())
        .catch((error: unknown) => {
          metrics.increment("uploads_without_disk_total");
          tellNoDisk(reasonOf(error));
          return null;
        });
      if (bytes === null) return jsonApiError(c, NO_DISK);
      await file.close();
      const uploaded = await runtime.runUploadToAddress(
        address,
        address.state === "open" && appUpload === null ? filename : null,
        bytes,
        { signal: endOfFile(request, place), onPart: times.onPart },
      );
      if (!uploaded.ok) return jsonApiError(c, refusalOf(uploaded.error));
      const { artefact, version, replayed } = uploaded.value;
      if (!replayed && address.principal.kind !== "external-contact")
        c.header("Server-Timing", times.header());
      return c.json(
        {
          artefactId: artefact.id,
          versionId: version.id,
          filename: version.filename,
          sizeBytes: version.sizeBytes,
          scanStatus: version.scanStatus,
          replayed,
        },
        replayed ? 200 : 201,
      );
    } finally {
      times.tell(metrics);
      place?.release();
      await file.close();
    }
  });
}
