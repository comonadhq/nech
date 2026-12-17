import { defineConfig } from "@trigger.dev/sdk";
import { createLogger } from "@nech/observability/logger";
import {
  createEgressFetch,
  operationalSecretSentinels,
  redactSecrets,
  redactUnknown,
  validateResidency,
} from "@nech/runtime";

type WorkerEnv = Readonly<Record<string, string | undefined>>;
export function createWorkerLogger(
  env: WorkerEnv,
  sink: (line: string) => void = console.warn,
) {
  const sentinels = operationalSecretSentinels(env);
  return createLogger({
    service: "worker",
    sink,
    scrub: (value) => redactUnknown(value, sentinels),
  });
}
export function validateWorkerResidency(env: WorkerEnv) {
  return validateResidency({ ...env, OTEL_EXPORTER_OTLP_ENDPOINT: undefined });
}
export async function reportWorkerFailure(
  task: string,
  error: unknown,
  env: WorkerEnv,
  sink: (line: string) => void = console.error,
) {
  const sentinels = operationalSecretSentinels(env);
  const message = redactSecrets(
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Task failed",
    sentinels,
  );
  createWorkerLogger(env, sink).error("Task failed", { task, error: message });
  const dsn = env.SENTRY_DSN?.trim();
  const parsedDsn = dsn ? URL.parse(dsn) : null;
  if (!dsn || !parsedDsn || !validateWorkerResidency(env).ok) return;
  const send = createEgressFetch([
    {
      origin: parsedDsn.origin,
      methods: ["POST"],
      maxRequestBytes: 1048576,
      maxResponseBytes: 65_536,
      socketTimeoutMs: 5000,
      totalTimeoutMs: 5000,
    },
  ]);
  const { initSentry } = await import("@nech/observability/sentry");
  const client = initSentry({
    dsn,
    environment: env.NODE_ENV ?? "development",
    release: env.TRIGGER_DEPLOYMENT_VERSION ?? env.FLY_IMAGE_REF ?? "worker",
    scrub: (value) => redactUnknown(value, sentinels),
    transport: (req) =>
      send(req.url, {
        method: req.method,
        headers: req.headers,
        body:
          typeof req.body === "string" ? req.body : new Uint8Array(req.body),
      }),
  });
  client?.captureEvent({ message, level: "error", tags: { task } });
  await client?.close(5000);
}
export const triggerConfig = defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "proj_nech_local",
  runtime: "node-22",
  dirs: ["./src"],
  maxDuration: 60,
  onFailure: ({ task, error }) => reportWorkerFailure(task, error, process.env),
});
export default triggerConfig;
