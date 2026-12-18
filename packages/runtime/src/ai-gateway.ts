import {
  createGateway,
  generateText,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  jsonSchema,
} from "ai";
import { Effect } from "effect";
import {
  AiModelFailure,
  DEFAULT_AI_POLICY,
  type AiModelService,
} from "@nech/application";
import {
  nextBreakerState,
  type BreakerState,
  type BreakerEvent,
} from "@nech/domain";
import { createEgressFetch, type EgressFetch } from "./egress";

export const DEFAULT_AI_GATEWAY_URL = "https://ai-gateway.vercel.sh/v4/ai";
export function createVercelGatewayAiModel(options: {
  apiKey: string;
  baseURL?: string | undefined;
  model: string;
  timeoutMs?: number | undefined;
  fetch?: EgressFetch;
  breaker?: BreakerState;
  now?: () => number;
}): AiModelService {
  const baseURL = options.baseURL ?? DEFAULT_AI_GATEWAY_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AI_POLICY.timeoutMs;
  if (!options.model.trim() || options.model.length > 128)
    throw new Error("NECH_AI_MODEL must have 1 to 128 characters");
  const gateway = createGateway({
    apiKey: options.apiKey,
    baseURL,
    fetch:
      options.fetch ??
      createEgressFetch([
        {
          origin: new URL(baseURL).origin,
          methods: ["POST"],
          maxRequestBytes: 1048576,
          maxResponseBytes: 1048576,
          socketTimeoutMs: timeoutMs,
          totalTimeoutMs: timeoutMs,
        },
      ]),
  });
  const now = options.now ?? Date.now;
  let state: BreakerState = options.breaker ?? { _tag: "closed", failures: 0 };
  let generation = 0;
  return {
    provider: "vercel-gateway",
    model: options.model,
    onTimeout: () =>
      Effect.sync(() => {
        state = nextBreakerState(state, { _tag: "tick", nowMs: now() });
        if (state._tag === "closed") {
          state = nextBreakerState(state, { _tag: "failure", nowMs: now() });
          if (state._tag === "open") generation++;
        }
      }),
    generate: (request) =>
      Effect.suspend(() => {
        state = nextBreakerState(state, { _tag: "tick", nowMs: now() });
        if (
          state._tag === "open" ||
          (state._tag === "half_open" && state.probing)
        )
          return Effect.fail(
            new AiModelFailure({
              code: "provider_error",
              reason: "circuit_open",
            }),
          );
        const isProbe = state._tag === "half_open";
        state = nextBreakerState(state, { _tag: "probe_start" });
        const admitted = generation;
        function settle(event: BreakerEvent) {
          if (admitted !== generation) return;
          state = nextBreakerState(state, event);
          if (state._tag === "open") generation++;
        }
        const failure = () =>
          Effect.sync(() => settle({ _tag: "failure", nowMs: now() }));
        return Effect.tryPromise({
          try: async (signal) => {
            let response: Awaited<ReturnType<typeof generateText>>;
            try {
              response = await generateText({
                model: gateway(options.model),
                system: request.system,
                prompt: request.prompt,
                output: Output.object({
                  schema: jsonSchema(request.outputJsonSchema),
                }),
                abortSignal: signal,
                maxRetries: 0,
              });
            } catch (error) {
              if (NoObjectGeneratedError.isInstance(error)) {
                return {
                  output: null,
                  inputTokens: error.usage?.inputTokens ?? 0,
                  outputTokens: error.usage?.outputTokens ?? 0,
                };
              }
              throw error;
            }
            let output: unknown = null;
            try {
              output = response.output;
            } catch (error) {
              if (
                !NoOutputGeneratedError.isInstance(error) &&
                !NoObjectGeneratedError.isInstance(error)
              )
                throw error;
            }
            return {
              output,
              inputTokens: response.usage.inputTokens ?? 0,
              outputTokens: response.usage.outputTokens ?? 0,
            };
          },
          catch: () =>
            new AiModelFailure({
              code: "provider_error",
              reason: "gateway_failure",
            }),
        }).pipe(
          Effect.tap(() => Effect.sync(() => settle({ _tag: "success" }))),
          Effect.tapError(failure),
          Effect.onInterrupt(() => (isProbe ? failure() : Effect.void)),
        );
      }),
  };
}
