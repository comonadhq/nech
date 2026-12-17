import { createWorkerLogger, validateWorkerResidency } from "../trigger.config";
import {
  createSecretCipher,
  parseSecretKeyRing,
  type SecretCipher,
} from "@nech/auth";
import {
  DELIVERY_TASK_MAX_DURATION_SECONDS,
  type DeliveryJobInput,
  type DeliveryJobResult,
  type DeliverySweepResult,
} from "@nech/domain";
import { signOutboundWebhook } from "@nech/protocols";
import {
  createWorkerDb,
  createWorkerRuntime,
  redactSecrets,
  resolveEgressPolicyFromEnv,
  type CreateWorkerRuntimeOptions,
  type EgressPolicy,
  type WorkerProcessRuntime,
} from "@nech/runtime";
import { schedules, task } from "@trigger.dev/sdk";

export {
  createWorkerDb,
  createWorkerRuntime,
  signOutboundWebhook,
  type CreateWorkerRuntimeOptions,
  type WorkerProcessRuntime,
};

export interface ParsedWorkerDatabaseEnv {
  readonly workerDatabaseUrl: string;
}

export function assertWorkerResidency(
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const residency = validateWorkerResidency(env);
  if (!residency.ok) {
    throw new Error(
      `Residency violation for ${residency.error.setting}: ${residency.error.reason}`,
    );
  }
}

assertWorkerResidency(process.env);

export function parseWorkerDatabaseEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ParsedWorkerDatabaseEnv {
  assertWorkerResidency(env);
  const workerDbUrl = env.WORKER_DATABASE_URL?.trim();
  if (workerDbUrl === undefined || workerDbUrl === "") {
    throw new Error(
      "WORKER_DATABASE_URL is required for apps/worker (nech_worker_runtime)",
    );
  }
  return { workerDatabaseUrl: workerDbUrl };
}

export interface ParsedWorkerEnv {
  readonly workerDatabaseUrl: string;
  readonly cipher: SecretCipher;
  readonly egressPolicy: EgressPolicy;
}

export function parseWorkerRuntimeEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ParsedWorkerEnv {
  const { workerDatabaseUrl } = parseWorkerDatabaseEnv(env);
  const keyRingResult = parseSecretKeyRing(env);
  if (!keyRingResult.ok) {
    throw new Error(redactSecrets(keyRingResult.error.reason));
  }
  const egressPolicyResult = resolveEgressPolicyFromEnv(env);
  if (!egressPolicyResult.ok) {
    throw new Error(redactSecrets(egressPolicyResult.error.reason));
  }
  return {
    workerDatabaseUrl,
    cipher: createSecretCipher(keyRingResult.value),
    egressPolicy: egressPolicyResult.value,
  };
}

export function createConfiguredWorkerRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides?: Partial<Omit<CreateWorkerRuntimeOptions, "cipher" | "sign">> & {
    readonly maxPoolSize?: number | undefined;
  },
): {
  readonly runtime: WorkerProcessRuntime;
  readonly close: () => Promise<void>;
} {
  const parsed = parseWorkerRuntimeEnv(env);
  const db = createWorkerDb(
    parsed.workerDatabaseUrl,
    overrides?.maxPoolSize ?? 4,
  );
  const runtime = createWorkerRuntime(db, {
    cipher: parsed.cipher,
    sign: signOutboundWebhook,
    egressOptions: {
      allowLoopback: parsed.egressPolicy.allowLoopback,
      ca: parsed.egressPolicy.ca,
      ...overrides?.egressOptions,
    },
    deliver: overrides?.deliver,
    nowMs: overrides?.nowMs,
    random: overrides?.random,
    sleep: overrides?.sleep,
    cutoffMs: overrides?.cutoffMs,
    onWarning: overrides?.onWarning ?? createWorkerLogger(env).warn,
  });
  return {
    runtime,
    close: async () => {
      await runtime.dispose();
      await db.close();
    },
  };
}

let sharedTaskRuntime: WorkerProcessRuntime | undefined;

function getOrCreateTaskRuntime(): WorkerProcessRuntime {
  if (sharedTaskRuntime !== undefined) {
    return sharedTaskRuntime;
  }
  sharedTaskRuntime = createConfiguredWorkerRuntime(process.env).runtime;
  return sharedTaskRuntime;
}

export const deliverMessageTask = task({
  id: "deliver-message",
  maxDuration: DELIVERY_TASK_MAX_DURATION_SECONDS,
  run: async (payload: DeliveryJobInput): Promise<DeliveryJobResult> => {
    const runtime = getOrCreateTaskRuntime();
    const result = await runtime.runDeliveryJob(payload);
    if (result.ok) {
      return result.value;
    }
    throw new Error(
      `${result.error._tag}: ${redactSecrets(result.error.reason)}`,
    );
  },
});

export const sweepDeliveriesTask = schedules.task({
  id: "sweep-deliveries",
  cron: "* * * * *",
  maxDuration: DELIVERY_TASK_MAX_DURATION_SECONDS,
  run: async (): Promise<DeliverySweepResult> => {
    const runtime = getOrCreateTaskRuntime();
    const result = await runtime.runDeliverySweep();
    if (result.ok) {
      return result.value;
    }
    throw new Error(
      `${result.error._tag}: ${redactSecrets(result.error.reason)}`,
    );
  },
});
