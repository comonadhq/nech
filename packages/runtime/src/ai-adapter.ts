import {
  AiModel,
  AiPolicy,
  DEFAULT_AI_POLICY,
  InternalAiLive,
  OfflineAiModelLive,
  type AiModelService,
  type InternalAiPort,
} from "@nech/application";
import { Layer } from "effect";

export interface MakeInternalAiLayerOptions {
  readonly model?: AiModelService | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxCandidates?: number | undefined;
}

export function makeInternalAiLayer(
  options?: MakeInternalAiLayerOptions,
): Layer.Layer<InternalAiPort> {
  const rawTimeout = options?.timeoutMs ?? DEFAULT_AI_POLICY.timeoutMs;
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.max(1, Math.min(30_000, Math.round(rawTimeout)))
    : DEFAULT_AI_POLICY.timeoutMs;
  const rawMaxCandidates =
    options?.maxCandidates ?? DEFAULT_AI_POLICY.maxCandidates;
  const maxCandidates = Number.isFinite(rawMaxCandidates)
    ? Math.max(1, Math.min(10, Math.round(rawMaxCandidates)))
    : DEFAULT_AI_POLICY.maxCandidates;

  const modelLayer: Layer.Layer<AiModel> =
    options?.model !== undefined
      ? Layer.succeed(AiModel, options.model)
      : OfflineAiModelLive;
  const policyLayer: Layer.Layer<AiPolicy> = Layer.succeed(AiPolicy, {
    timeoutMs,
    maxCandidates,
  });

  return Layer.provide(InternalAiLive, Layer.merge(modelLayer, policyLayer));
}
