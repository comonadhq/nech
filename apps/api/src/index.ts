export {
  authenticateHttpRequest,
  createJoseJwtVerifier,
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
  type ApiAuthState,
  type ApiContext,
  type AppRouter,
  type ProcedureMcpMeta,
  type ProcedureMeta,
  type ProcedureRestMeta,
  type ProjectedDoor,
} from "./router";
export {
  createEnvWebhookBindingRegistry,
  EMPTY_WEBHOOK_REGISTRY,
  handleProviderWebhook,
  type WebhookBinding,
  type WebhookBindingRegistry,
  type WebhookRouteDeps,
} from "./webhooks";
