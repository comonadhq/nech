import type { ComplianceFailure } from "@nech/application";
import type {
  ApprovalFailure,
  BillingProviderFailure,
} from "@nech/application";
import {
  quotaRefusalMessage,
  type QuotaExceeded,
  retryAfterSeconds,
} from "@nech/domain";
import type { AuthFailure } from "@nech/auth";
import type {
  ApiErrorCode,
  ApiErrorDto,
  MemoryVersionConflictDetailsDto,
} from "@nech/contracts";
import type {
  ArtefactOperationFailure,
  ConnectionAdminDomainFailure,
  DeliveryAdminDomainFailure,
  HandoffOperationFailure,
  IssueStreamTicketFailure,
  KnowledgeOperationFailure,
  LoadWorkspaceShellFailure,
  MemoryOperationFailure,
  MessageOperationFailure,
  ParticipantProfileFailure,
  PostMessageFailure,
  RequestOperationFailure,
  WorkspaceOperationFailure,
} from "@nech/domain";
import { isRecord, redactSecrets } from "@nech/runtime";
import { TRPCError } from "@trpc/server";

export type TrpcErrorCode = TRPCError["code"];

export type ApiErrorSpec = {
  readonly retryAfterSeconds?: number;
  readonly isOutcomeUnknown?: true;
} & (
  | {
      readonly code: Exclude<ApiErrorCode, "MEMORY_VERSION_CONFLICT">;
      readonly message: string;
      readonly httpStatus:
        400 | 401 | 402 | 403 | 404 | 409 | 413 | 429 | 500 | 503;
      readonly trpcCode: TrpcErrorCode;
    }
  | {
      readonly code: "MEMORY_VERSION_CONFLICT";
      readonly message: string;
      readonly httpStatus: 409;
      readonly trpcCode: "CONFLICT";
      readonly details: MemoryVersionConflictDetailsDto;
    }
);

export class ApiDomainError extends Error {
  readonly spec: ApiErrorSpec;

  constructor(spec: ApiErrorSpec) {
    super(spec.message);
    this.name = "ApiDomainError";
    this.spec = spec;
  }
}

export function mapAuthFailureToApiError(error: AuthFailure): ApiErrorSpec {
  switch (error._tag) {
    case "Unauthenticated":
      return {
        code: "UNAUTHENTICATED",
        message: redactSecrets(error.reason),
        httpStatus: 401,
        trpcCode: "UNAUTHORIZED",
      };
    case "Forbidden":
      return {
        code: "FORBIDDEN",
        message: redactSecrets(error.reason),
        httpStatus: 403,
        trpcCode: "FORBIDDEN",
      };
    case "ContactInactive":
      return {
        code:
          error.status === "blocked"
            ? "CONTACT_BLOCKED"
            : "CONTACT_PENDING_APPROVAL",
        message:
          error.status === "blocked"
            ? "external contact is blocked"
            : "external contact waits for approval",
        httpStatus: 403,
        trpcCode: "FORBIDDEN",
      };
    case "RateLimited":
      return contactRateLimit(error.retryAfterMs);
    case "AuthUnavailable":
      return {
        code: "STORAGE_UNAVAILABLE",
        message: "authentication service unavailable",
        httpStatus: 503,
        trpcCode: "INTERNAL_SERVER_ERROR",
      };
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function contactRateLimit(ms: number): ApiErrorSpec {
  return {
    code: "RATE_LIMITED",
    message: "contact rate limit exceeded",
    httpStatus: 429,
    trpcCode: "TOO_MANY_REQUESTS",
    retryAfterSeconds: retryAfterSeconds(ms),
  };
}
export function mapDomainFailureToApiError(
  error:
    | { readonly _tag: "AdapterUnavailable" }
    | { readonly _tag: "TelegramUnavailable" }
    | ApprovalFailure
    | ComplianceFailure
    | BillingProviderFailure
    | QuotaExceeded
    | PostMessageFailure
    | MessageOperationFailure
    | LoadWorkspaceShellFailure
    | WorkspaceOperationFailure
    | IssueStreamTicketFailure
    | ConnectionAdminDomainFailure
    | DeliveryAdminDomainFailure
    | RequestOperationFailure
    | ArtefactOperationFailure
    | HandoffOperationFailure
    | ParticipantProfileFailure
    | KnowledgeOperationFailure
    | MemoryOperationFailure,
): ApiErrorSpec {
  switch (error._tag) {
    case "InvalidInput":
      return {
        code: "INVALID_INPUT",
        message: redactSecrets(error.reason),
        httpStatus: 400,
        trpcCode: "BAD_REQUEST",
      };
    case "DestinationRejected":
      return {
        code: "DESTINATION_REJECTED",
        message:
          error.reason === "syntax"
            ? "destination URL failed syntax validation"
            : "destination address rejected by egress policy",
        httpStatus: 400,
        trpcCode: "BAD_REQUEST",
      };
    case "Unauthenticated":
      return {
        code: "UNAUTHENTICATED",
        message: redactSecrets(error.reason),
        httpStatus: 401,
        trpcCode: "UNAUTHORIZED",
      };
    case "Forbidden":
      return {
        code: "FORBIDDEN",
        message: redactSecrets(error.reason),
        httpStatus: 403,
        trpcCode: "FORBIDDEN",
      };
    case "ConversationUnavailable":
      return {
        code: "CONVERSATION_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "MessageUnavailable":
      return {
        code: "MESSAGE_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "InviteUnavailable":
      return {
        code: "INVITE_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "ConnectionUnavailable":
      return {
        code: "CONNECTION_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "CredentialUnavailable":
      return {
        code: "CREDENTIAL_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "SecretUnavailable":
      return {
        code: "SECRET_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "DeliveryUnavailable":
      return {
        code: "DELIVERY_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "RequestUnavailable":
      return {
        code: "REQUEST_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "ArtefactUnavailable":
      return {
        code: "ARTEFACT_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "HandoffUnavailable":
      return {
        code: "HANDOFF_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "HandoffExportUnavailable":
      return {
        code: "HANDOFF_EXPORT_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "ParticipantUnavailable":
      return {
        code: "PARTICIPANT_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "KnowledgeRequestUnavailable":
      return {
        code: "KNOWLEDGE_REQUEST_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "MemoryUnavailable":
      return {
        code: "MEMORY_UNAVAILABLE",
        message: redactSecrets(error.reason),
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "MemoryVersionConflict":
      return {
        code: "MEMORY_VERSION_CONFLICT",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
        details: {
          memoryId: error.memoryId,
          currentVersion: error.currentVersion,
        },
      };
    case "HumanConfirmationRequired":
      return {
        code: "HUMAN_CONFIRMATION_REQUIRED",
        message: redactSecrets(error.reason),
        httpStatus: 403,
        trpcCode: "FORBIDDEN",
      };
    case "ClaimCapabilityMissing":
      return {
        code: "CLAIM_CAPABILITY_MISSING",
        message: redactSecrets(error.reason),
        httpStatus: 403,
        trpcCode: "FORBIDDEN",
      };
    case "HandleTaken":
      return {
        code: "HANDLE_TAKEN",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "ClaimLeaseStale":
      return {
        code: "CLAIM_LEASE_STALE",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "KnowledgeRequestExpired":
      return {
        code: "KNOWLEDGE_REQUEST_EXPIRED",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "PayloadTooLarge":
      return {
        code: "PAYLOAD_TOO_LARGE",
        message: redactSecrets(error.reason),
        httpStatus: 413,
        trpcCode: "PAYLOAD_TOO_LARGE",
      };
    case "ApprovalStale":
      return {
        code: "APPROVAL_STALE",
        message: error.reason,
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "AdapterUnavailable":
      return {
        code: "ADAPTER_UNAVAILABLE",
        message: "adapter unavailable",
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "TelegramUnavailable":
      return {
        code: "STORAGE_UNAVAILABLE",
        message:
          "Telegram did not give a valid answer. Nothing changed. Try again.",
        httpStatus: 503,
        trpcCode: "INTERNAL_SERVER_ERROR",
      };
    case "ApprovalUnavailable":
      return {
        code: "APPROVAL_UNAVAILABLE",
        message: "approval unavailable",
        httpStatus: 404,
        trpcCode: "NOT_FOUND",
      };
    case "PolicyBudgetExceeded":
      return {
        code: "POLICY_BUDGET_EXCEEDED",
        message: error.reason,
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "Conflict":
      return {
        code: "CONFLICT",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "InvalidTransition":
      return {
        code: "INVALID_TRANSITION",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "RequestExpired":
      return {
        code: "REQUEST_EXPIRED",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "ArtefactNotReady":
      return {
        code: "ARTEFACT_NOT_READY",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "ArtefactQuarantined":
      return {
        code: "ARTEFACT_QUARANTINED",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "ArtefactScanFailed":
      return {
        code: "ARTEFACT_SCAN_FAILED",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "ArtefactRevoked":
      return {
        code: "ARTEFACT_REVOKED",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "IdempotencyConflict":
      return {
        code: "IDEMPOTENCY_CONFLICT",
        message: redactSecrets(error.reason),
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "ContactWebhookManagedByContact":
      return {
        code: "CONFLICT",
        message:
          "the contact manages this webhook destination, so revoke the connection to remove it",
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    case "BillingProviderFailure":
      return error.code === "rejected"
        ? {
            code: "CONFLICT",
            message: "billing provider refused the request",
            httpStatus: 409,
            trpcCode: "CONFLICT",
          }
        : {
            code: "STORAGE_UNAVAILABLE",
            message: "billing provider unavailable",
            httpStatus: 503,
            trpcCode: "INTERNAL_SERVER_ERROR",
          };
    case "QuotaExceeded":
      return {
        code: "QUOTA_EXCEEDED",
        message: quotaRefusalMessage(error.refusal),
        httpStatus: 402,
        trpcCode: "PAYMENT_REQUIRED",
      };
    case "RateLimited":
      if ("retryAfterMs" in error) return contactRateLimit(error.retryAfterMs);
      return {
        code: "RATE_LIMITED",
        message: redactSecrets(error.reason),
        httpStatus: 429,
        trpcCode: "TOO_MANY_REQUESTS",
        ...(error.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: error.retryAfterSeconds }
          : {}),
      };
    case "OutputEncodingFailure":
      return {
        code: "INTERNAL_ERROR",
        message: "failed to encode response",
        httpStatus: 500,
        trpcCode: "INTERNAL_SERVER_ERROR",
      };
    case "StorageUnavailable":
      if (error.quota) return mapDomainFailureToApiError(error.quota);
      return {
        code: "STORAGE_UNAVAILABLE",
        message: "storage temporarily unavailable",
        httpStatus: 503,
        trpcCode: "INTERNAL_SERVER_ERROR",
        isOutcomeUnknown: true,
      };
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

export const UNKNOWN_OUTCOME =
  "The database did not answer. Nech does not know if the change was saved.";

export function describeLostWrite(
  spec: ApiErrorSpec,
  {
    isForAi,
    hasIdempotencyKey,
  }: { readonly isForAi: boolean; readonly hasIdempotencyKey: boolean },
): ApiErrorSpec {
  if (!isForAi) return { ...spec, message: UNKNOWN_OUTCOME };
  const nextStep = hasIdempotencyKey
    ? "Send the same call again with the same idempotencyKey."
    : "Read the present state before you call again.";
  return { ...spec, message: `${UNKNOWN_OUTCOME} ${nextStep}` };
}

export function toTrpcError(spec: ApiErrorSpec): TRPCError {
  return new TRPCError({
    code: spec.trpcCode,
    message: redactSecrets(spec.message),
    cause: new ApiDomainError(spec),
  });
}

function extractFirstValidationMessage(rawMessage: string): string {
  try {
    const parsed: unknown = JSON.parse(rawMessage);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const first = parsed[0];
      if (isRecord(first) && typeof first.message === "string") {
        return redactSecrets(first.message);
      }
    }
  } catch {
    return "invalid request payload";
  }
  return "invalid request payload";
}

export function extractApiErrorSpec(error: unknown): ApiErrorSpec {
  if (error instanceof ApiDomainError) {
    return error.spec;
  }
  if (error instanceof TRPCError) {
    if (error.cause instanceof ApiDomainError) {
      return error.cause.spec;
    }
    switch (error.code) {
      case "BAD_REQUEST":
        return {
          code: "INVALID_INPUT",
          message: extractFirstValidationMessage(error.message),
          httpStatus: 400,
          trpcCode: "BAD_REQUEST",
        };
      case "UNAUTHORIZED":
        return {
          code: "UNAUTHENTICATED",
          message: redactSecrets(error.message),
          httpStatus: 401,
          trpcCode: "UNAUTHORIZED",
        };
      case "FORBIDDEN":
        return {
          code: "FORBIDDEN",
          message: redactSecrets(error.message),
          httpStatus: 403,
          trpcCode: "FORBIDDEN",
        };
      case "NOT_FOUND":
        return {
          code: "CONVERSATION_UNAVAILABLE",
          message: redactSecrets(error.message),
          httpStatus: 404,
          trpcCode: "NOT_FOUND",
        };
      case "PAYMENT_REQUIRED":
        return {
          code: "QUOTA_EXCEEDED",
          message: redactSecrets(error.message),
          httpStatus: 402,
          trpcCode: "PAYMENT_REQUIRED",
        };
      case "CONFLICT":
        return {
          code: "CONFLICT",
          message: redactSecrets(error.message),
          httpStatus: 409,
          trpcCode: "CONFLICT",
        };
      case "PAYLOAD_TOO_LARGE":
        return {
          code: "PAYLOAD_TOO_LARGE",
          message: redactSecrets(error.message),
          httpStatus: 413,
          trpcCode: "PAYLOAD_TOO_LARGE",
        };
      case "TOO_MANY_REQUESTS":
        return {
          code: "RATE_LIMITED",
          message: redactSecrets(error.message),
          httpStatus: 429,
          trpcCode: "TOO_MANY_REQUESTS",
        };
      default:
        return {
          code: "INTERNAL_ERROR",
          message: "internal server error",
          httpStatus: 500,
          trpcCode: "INTERNAL_SERVER_ERROR",
        };
    }
  }
  return {
    code: "INTERNAL_ERROR",
    message: "internal server error",
    httpStatus: 500,
    trpcCode: "INTERNAL_SERVER_ERROR",
  };
}

export function toApiErrorDto(spec: ApiErrorSpec): ApiErrorDto {
  if (spec.code === "MEMORY_VERSION_CONFLICT") {
    return {
      code: spec.code,
      message: redactSecrets(spec.message),
      details: {
        memoryId: spec.details.memoryId,
        currentVersion: spec.details.currentVersion,
      },
    };
  }
  return {
    code: spec.code,
    message: redactSecrets(spec.message),
  };
}
