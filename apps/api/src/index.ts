export {
  authenticateHttpRequest,
  authenticateHumanBootstrapRequest,
  authenticateMcpHttpRequest,
  createJoseJwtVerifier,
  discoverHumanWorkspacesRequest,
  parseBearerHeader,
  type JoseJwtVerifierConfig,
  type RequestAuthDeps,
} from "./auth";
export {
  ApiDomainError,
  extractApiErrorSpec,
  mapAuthFailureToApiError,
  mapDomainFailureToApiError,
  toApiErrorDto,
  toTrpcError,
  type ApiErrorSpec,
  type TrpcErrorCode,
} from "./errors";
export {
  createApiApp,
  createApiServerFromEnv,
  createBunApiFetchHandler,
  DEFAULT_API_PORT,
  parseApiPort,
  type ApiAppDeps,
  type ApiServerEnv,
  type ApiServerHandle,
  type BunServerTimeoutTarget,
  type WorkspaceCreateRateLimitConfig,
} from "./main";
export { handleStatelessMcpRequest, type McpRequestOptions } from "./mcp";
export {
  applyPublicOAuthCorsHeaders,
  DEFAULT_WEB_ORIGIN,
  formatOAuthTokenResult,
  handlePublicOAuthCorsPreflight,
  MAX_OAUTH_BODY_BYTES,
  mountOAuthRoutes,
  parseApiOriginConfig,
  type ApiOriginConfig,
  type OAuthRegisterRateLimitConfig,
  type OAuthRouteDeps,
  type OAuthTokenHttpResponse,
} from "./oauth";
export { buildOpenApiDocument, type OpenApiDocument } from "./openapi";
export {
  createRealtimeBroker,
  DEFAULT_REALTIME_ALLOWED_ORIGINS,
  formatSseFrame,
  MAX_LAST_EVENT_ID_LENGTH,
  parseRealtimeAllowedOrigins,
  validateLastEventId,
  type RealtimeBroker,
  type RealtimeBrokerConfig,
  type RealtimeBrokerStats,
} from "./realtime";
export {
  runDoorParitySuite,
  type DoorCaseResult,
  type DoorNormalizedOutcome,
  type DoorParityFixture,
  type DoorParityReport,
} from "./parity";
export {
  createAppRouter,
  listProjectedDoors,
  REST_METHODS,
  usesQueryInput,
  type ApiAuthState,
  type ApiContext,
  type AppRouter,
  type ParticipantProcedureMeta,
  type ProcedureContractMeta,
  type ProcedureMcpMeta,
  type ProcedureMeta,
  type ProcedureRestMeta,
  type ProjectedDoor,
  type RestMethod,
  type WorkspaceAdminProcedureMeta,
} from "./router";
export {
  createDbWebhookBindingRegistry,
  EMPTY_WEBHOOK_REGISTRY,
  handleProviderWebhook,
  MAX_WEBHOOK_BODY_BYTES,
  type DbWebhookBindingRegistryOptions,
  type WebhookBinding,
  type WebhookBindingLookupResult,
  type WebhookBindingRegistry,
  type WebhookDecryptErrorInfo,
  type WebhookRouteDeps,
} from "./webhooks";
