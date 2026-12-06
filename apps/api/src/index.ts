export {
  authenticateHttpRequest,
  authenticateHumanBootstrapRequest,
  createJoseJwtVerifier,
  discoverHumanWorkspacesRequest,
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
  DEFAULT_API_PORT,
  parseApiPort,
  type ApiAppDeps,
  type ApiServerEnv,
  type ApiServerHandle,
  type WorkspaceCreateRateLimitConfig,
} from "./main";
export { handleStatelessMcpRequest } from "./mcp";
export { buildOpenApiDocument, type OpenApiDocument } from "./openapi";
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
  type ProcedureMcpMeta,
  type ProcedureMeta,
  type ProcedureRestMeta,
  type ProjectedDoor,
  type RestMethod,
} from "./router";
export {
  createEnvWebhookBindingRegistry,
  EMPTY_WEBHOOK_REGISTRY,
  handleProviderWebhook,
  type WebhookBinding,
  type WebhookBindingRegistry,
  type WebhookRouteDeps,
} from "./webhooks";
