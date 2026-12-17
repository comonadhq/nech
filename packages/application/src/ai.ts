import type { MemoryId, MessageId, Result as AuthResult } from "@nech/auth";
import {
  countUnicodeCodePoints,
  MAX_AI_CONFLICT_FINDINGS,
  MAX_MEMORY_BODY_CODE_POINTS,
  MAX_MEMORY_TITLE_CODE_POINTS,
  MEMORY_CONFLICT_PROMPT_V1,
  MEMORY_EXTRACTION_PROMPT_V1,
  normalizeMemorySearchKey,
  parseMemoryCandidates,
  parseMemoryConflictFindings,
  renderAiPrompt,
  toAiJsonSchema,
  truncateUnicodeCodePoints,
  type AiFailureCode,
  type AiJsonSchemaObject,
  type AiOutputError,
  type AiPromptDefinition,
  type AiPromptId,
  type AiStepReport,
  type AiUsage,
  type DetectConflictsPromptInput,
  type ExtractCandidatesPromptInput,
  type MemoryCandidate,
  type MemoryConflictFinding,
  type MemoryConflictVerdict,
  type MemoryContent,
  type MemoryExtractScope,
  type MemoryKind,
  type ParticipantKind,
} from "@nech/domain";
import { Context, Data, Duration, Effect, Layer, Result } from "effect";

export type { AiFailureCode, AiStepReport, AiUsage };

export type AiOutcome<Output> =
  | {
      readonly _tag: "Completed";
      readonly output: Output;
      readonly usage: AiUsage;
    }
  | {
      readonly _tag: "FellBack";
      readonly output: Output;
      readonly errorCode: AiFailureCode;
      readonly usage: AiUsage;
    };

export interface ExtractMemoryCandidatesInput {
  readonly scope: MemoryExtractScope;
  readonly messages: readonly {
    readonly id: MessageId;
    readonly authorKind: ParticipantKind;
    readonly postedAt: string;
    readonly text: string;
  }[];
}

export interface DetectMemoryConflictsInput {
  readonly candidates: readonly MemoryCandidate[];
  readonly neighbours:
    | {
        readonly _tag: "Found";
        readonly rows: readonly {
          readonly memoryId: MemoryId;
          readonly kind: MemoryKind;
          readonly version: number;
          readonly content: MemoryContent;
        }[];
      }
    | { readonly _tag: "SearchFailed" };
}

export interface InternalAiPortService {
  readonly extractMemoryCandidates: (
    input: ExtractMemoryCandidatesInput,
  ) => Effect.Effect<AiOutcome<readonly MemoryCandidate[]>>;
  readonly detectMemoryConflicts: (
    input: DetectMemoryConflictsInput,
  ) => Effect.Effect<AiOutcome<readonly MemoryConflictFinding[]>>;
}

export class InternalAiPort extends Context.Service<
  InternalAiPort,
  InternalAiPortService
>()("@nech/application/InternalAiPort") {}

export interface AiModelRequest {
  readonly promptId: AiPromptId;
  readonly promptVersion: number;
  readonly system: string;
  readonly prompt: string;
  readonly outputJsonSchema: AiJsonSchemaObject;
  readonly input: unknown;
}

export interface AiModelResponse {
  readonly output: unknown;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export class AiModelFailure extends Data.TaggedError("AiModelFailure")<{
  readonly code: "provider_error" | "disabled";
  readonly reason: string;
}> {}

export class AiInvalidOutput extends Data.TaggedError("AiInvalidOutput")<{
  readonly reason: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}> {}

export interface AiModelService {
  readonly provider: string;
  readonly model: string;
  readonly generate: (
    request: AiModelRequest,
  ) => Effect.Effect<AiModelResponse, AiModelFailure>;
  readonly onTimeout?: (() => Effect.Effect<void>) | undefined;
}

export class AiModel extends Context.Service<AiModel, AiModelService>()(
  "@nech/application/AiModel",
) {}

export interface AiPolicyService {
  readonly timeoutMs: number;
  readonly maxCandidates: number;
}

export class AiPolicy extends Context.Service<AiPolicy, AiPolicyService>()(
  "@nech/application/AiPolicy",
) {}

export const DEFAULT_AI_POLICY: AiPolicyService = {
  timeoutMs: 10_000,
  maxCandidates: 10,
};

function clampLatencyMs(ms: number): number {
  const rounded = Math.round(ms);
  if (!Number.isFinite(rounded) || rounded < 0) return 0;
  if (rounded > 600_000) return 600_000;
  return rounded;
}

function clampTokenCount(tokens: number): number {
  const rounded = Math.round(tokens);
  if (!Number.isFinite(rounded) || rounded < 0) return 0;
  return rounded;
}

export const InternalAiLive: Layer.Layer<
  InternalAiPort,
  never,
  AiModel | AiPolicy
> = Layer.effect(
  InternalAiPort,
  Effect.gen(function* () {
    const model = yield* AiModel;
    const policy = yield* AiPolicy;
    const clampedTimeoutMs = Math.max(
      1,
      Math.min(30_000, Math.round(policy.timeoutMs)),
    );
    const clampedMaxCandidates = Math.max(
      1,
      Math.min(50, Math.round(policy.maxCandidates)),
    );

    const runOperation = <Input, Output, Parsed>(
      prompt: AiPromptDefinition<Input, Output>,
      input: Input,
      fallback: Parsed,
      parse: (raw: unknown) => AuthResult<Parsed, AiOutputError>,
    ): Effect.Effect<AiOutcome<Parsed>> => {
      const rendered = renderAiPrompt(prompt, input);
      const request: AiModelRequest = {
        promptId: prompt.id,
        promptVersion: prompt.version,
        system: rendered.system,
        prompt: rendered.prompt,
        outputJsonSchema: toAiJsonSchema(prompt.outputSchema),
        input,
      };

      const attempt = model.generate(request).pipe(
        Effect.timeout(Duration.millis(clampedTimeoutMs)),
        Effect.tapError((error) =>
          error._tag === "TimeoutError" && model.onTimeout !== undefined
            ? model.onTimeout()
            : Effect.void,
        ),
        Effect.flatMap((response) => {
          const parsed = parse(response.output);
          if (!parsed.ok) {
            return Effect.fail(
              new AiInvalidOutput({
                reason: parsed.error.reason,
                inputTokens: clampTokenCount(response.inputTokens),
                outputTokens: clampTokenCount(response.outputTokens),
              }),
            );
          }
          return Effect.succeed({ output: parsed.value, response });
        }),
      );

      return Effect.timed(Effect.result(attempt)).pipe(
        Effect.map(([elapsed, result]) => {
          const latencyMs = clampLatencyMs(Duration.toMillis(elapsed));
          const buildUsage = (
            inputTokens: number,
            outputTokens: number,
          ): AiUsage => ({
            operation: prompt.id,
            promptVersion: prompt.version,
            promptSha256: prompt.sha256,
            provider: model.provider,
            model: model.model,
            inputTokens: clampTokenCount(inputTokens),
            outputTokens: clampTokenCount(outputTokens),
            latencyMs,
          });

          if (Result.isSuccess(result)) {
            return {
              _tag: "Completed" as const,
              output: result.success.output,
              usage: buildUsage(
                result.success.response.inputTokens,
                result.success.response.outputTokens,
              ),
            };
          }

          const failure = result.failure;
          switch (failure._tag) {
            case "AiInvalidOutput":
              return {
                _tag: "FellBack" as const,
                output: fallback,
                errorCode: "invalid_output" as const,
                usage: buildUsage(failure.inputTokens, failure.outputTokens),
              };
            case "TimeoutError":
              return {
                _tag: "FellBack" as const,
                output: fallback,
                errorCode: "timeout" as const,
                usage: buildUsage(0, 0),
              };
            case "AiModelFailure":
              return {
                _tag: "FellBack" as const,
                output: fallback,
                errorCode: failure.code,
                usage: buildUsage(0, 0),
              };
            default: {
              const unhandled: never = failure;
              return unhandled;
            }
          }
        }),
      );
    };

    return {
      extractMemoryCandidates: (input) => {
        const sortedMessages = [...input.messages].sort((a, b) => {
          if (a.postedAt < b.postedAt) return -1;
          if (a.postedAt > b.postedAt) return 1;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        const allowedMessageIds = new Set<string>(
          sortedMessages.map((m) => m.id),
        );
        const promptInput: ExtractCandidatesPromptInput = {
          scope: input.scope,
          maxCandidates: clampedMaxCandidates,
          messages: sortedMessages,
        };
        return runOperation(
          MEMORY_EXTRACTION_PROMPT_V1,
          promptInput,
          [],
          (raw) =>
            parseMemoryCandidates(raw, allowedMessageIds, clampedMaxCandidates),
        );
      },

      detectMemoryConflicts: (input) => {
        if (input.neighbours._tag === "SearchFailed") {
          return Effect.succeed({
            _tag: "FellBack" as const,
            output: [],
            errorCode: "provider_error" as const,
            usage: {
              operation: MEMORY_CONFLICT_PROMPT_V1.id,
              promptVersion: MEMORY_CONFLICT_PROMPT_V1.version,
              promptSha256: MEMORY_CONFLICT_PROMPT_V1.sha256,
              provider: model.provider,
              model: model.model,
              inputTokens: 0,
              outputTokens: 0,
              latencyMs: 0,
            },
          });
        }

        const neighbourRows = input.neighbours.rows;
        const promptInput: DetectConflictsPromptInput = {
          candidates: input.candidates,
          neighbours: neighbourRows.map((row) => ({
            memoryId: row.memoryId,
            kind: row.kind,
            title: row.content.title,
            summary: row.content.summary,
            body: row.content.body,
          })),
        };
        const candidateKinds = input.candidates.map((c) => c.kind);
        const neighbourKindsById = new Map<string, MemoryKind>(
          neighbourRows.map((row) => [row.memoryId, row.kind]),
        );
        return runOperation(MEMORY_CONFLICT_PROMPT_V1, promptInput, [], (raw) =>
          parseMemoryConflictFindings(
            raw,
            candidateKinds,
            neighbourKindsById,
            MAX_AI_CONFLICT_FINDINGS,
          ),
        );
      },
    };
  }),
);

function estimateTokens(text: string): number {
  return Math.ceil(countUnicodeCodePoints(text) / 4);
}

function truncateCodePoints(text: string, max: number): string {
  return truncateUnicodeCodePoints(text, max);
}

const LABEL_PREFIX_RULES: readonly {
  readonly pattern: RegExp;
  readonly kind: MemoryKind;
  readonly confidence: number;
}[] = [
  { pattern: /^decision\s*:\s*(.*)$/i, kind: "decision", confidence: 0.9 },
  {
    pattern: /^instruction\s*:\s*(.*)$/i,
    kind: "instruction",
    confidence: 0.9,
  },
  { pattern: /^preference\s*:\s*(.*)$/i, kind: "preference", confidence: 0.9 },
  { pattern: /^procedure\s*:\s*(.*)$/i, kind: "procedure", confidence: 0.9 },
  { pattern: /^steps\s*:\s*(.*)$/i, kind: "procedure", confidence: 0.9 },
  { pattern: /^fact\s*:\s*(.*)$/i, kind: "fact", confidence: 0.9 },
  { pattern: /^note\s*:\s*(.*)$/i, kind: "fact", confidence: 0.9 },
  { pattern: /^fyi(?:\s*:\s*|\s+)(.*)$/i, kind: "fact", confidence: 0.9 },
];

const STATEMENT_PREFIX_RULES: readonly {
  readonly pattern: RegExp;
  readonly kind: MemoryKind;
  readonly confidence: number;
}[] = [
  { pattern: /^we\s+decided\s+(.+)$/i, kind: "decision", confidence: 0.85 },
  { pattern: /^we\s+will\s+(.+)$/i, kind: "decision", confidence: 0.85 },
  { pattern: /^prefer\s+(.+)$/i, kind: "preference", confidence: 0.85 },
  { pattern: /^always\s+(.+)$/i, kind: "instruction", confidence: 0.85 },
  { pattern: /^never\s+(.+)$/i, kind: "instruction", confidence: 0.85 },
  { pattern: /^must\s+not\s+(.+)$/i, kind: "instruction", confidence: 0.85 },
  { pattern: /^must\s+(.+)$/i, kind: "instruction", confidence: 0.85 },
  { pattern: /^do\s+not\s+(.+)$/i, kind: "instruction", confidence: 0.85 },
  { pattern: /^don't\s+(.+)$/i, kind: "instruction", confidence: 0.85 },
];

const BARE_STATEMENT_PREFIX_PATTERN =
  /^(?:we\s+decided|we\s+will|prefer|always|never|must\s+not|must|do\s+not|don't)\s*[.:!?]*$/i;

function extractLineCandidate(rawLine: string): {
  readonly kind: MemoryKind;
  readonly title: string;
  readonly body: string;
  readonly confidence: number;
} | null {
  const line = rawLine.trim();
  if (line.length === 0) return null;

  for (const rule of LABEL_PREFIX_RULES) {
    const match = rule.pattern.exec(line);
    if (match !== null) {
      const remainder = (match[1] ?? "").trim();
      if (remainder.length === 0) return null;
      const title = truncateCodePoints(remainder, MAX_MEMORY_TITLE_CODE_POINTS);
      if (title.length === 0) return null;
      return {
        kind: rule.kind,
        title,
        body: truncateCodePoints(line, MAX_MEMORY_BODY_CODE_POINTS),
        confidence: rule.confidence,
      };
    }
  }

  if (BARE_STATEMENT_PREFIX_PATTERN.test(line)) {
    return null;
  }

  for (const rule of STATEMENT_PREFIX_RULES) {
    const match = rule.pattern.exec(line);
    if (match !== null) {
      const remainder = (match[1] ?? "").trim();
      if (remainder.length === 0) return null;
      const title = truncateCodePoints(line, MAX_MEMORY_TITLE_CODE_POINTS);
      if (title.length === 0) return null;
      return {
        kind: rule.kind,
        title,
        body: truncateCodePoints(line, MAX_MEMORY_BODY_CODE_POINTS),
        confidence: rule.confidence,
      };
    }
  }

  return null;
}

const NEGATIVE_POLARITY_PATTERN =
  /(?<![\p{L}\p{M}\p{N}_])(?:never|do not|don't|must not|no longer|not)(?![\p{L}\p{M}\p{N}_])/u;

const SUBJECT_STOPWORDS_PATTERN =
  /(?<![\p{L}\p{M}\p{N}_])(?:must not|do not|don't|no longer|always|never|must|not|do)(?![\p{L}\p{M}\p{N}_])/gu;

const NUMBER_TOKEN_PATTERN =
  /(?<![\p{L}\p{M}\p{N}_])\d+(?:\.\d+)?(?![\p{L}\p{M}\p{N}_])/gu;

function normalizeOfflineTitle(title: string): string {
  return normalizeMemorySearchKey(title).replace(/\s+/g, " ").trim();
}

function analyzeConflictTitle(title: string): {
  readonly polarity: "negative" | "positive";
  readonly subject: string;
} {
  const normalized = normalizeOfflineTitle(title);
  const polarity = NEGATIVE_POLARITY_PATTERN.test(normalized)
    ? "negative"
    : "positive";
  let text = normalized.replace(
    /^(?:decision|instruction|preference|procedure|steps|fact|note|fyi)\s*:\s*/,
    "",
  );
  text = text.replace(/^fyi\s+/, "");
  text = text.replace(SUBJECT_STOPWORDS_PATTERN, " ");
  text = text.replace(/[.,;:!?]+$/g, "");
  return {
    polarity,
    subject: text.replace(/\s+/g, " ").trim(),
  };
}

function extractNumbers(subject: string): readonly string[] {
  return subject.match(NUMBER_TOKEN_PATTERN) ?? [];
}

function computeNumericSkeleton(subject: string): string {
  return subject.replace(NUMBER_TOKEN_PATTERN, "#");
}

function isExtractCandidatesInput(
  value: unknown,
): value is ExtractCandidatesPromptInput {
  return (
    typeof value === "object" &&
    value !== null &&
    "messages" in value &&
    Array.isArray(value.messages) &&
    "maxCandidates" in value &&
    typeof value.maxCandidates === "number"
  );
}

function isDetectConflictsInput(
  value: unknown,
): value is DetectConflictsPromptInput {
  return (
    typeof value === "object" &&
    value !== null &&
    "candidates" in value &&
    Array.isArray(value.candidates) &&
    "neighbours" in value &&
    Array.isArray(value.neighbours)
  );
}

function runOfflineExtraction(input: ExtractCandidatesPromptInput): {
  readonly candidates: readonly {
    readonly kind: MemoryKind;
    readonly content: MemoryContent;
    readonly sourceMessageIds: readonly [string, ...string[]];
    readonly confidence: number;
  }[];
} {
  const sortedMessages = [...input.messages].sort((a, b) => {
    if (a.postedAt < b.postedAt) return -1;
    if (a.postedAt > b.postedAt) return 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const seenKeys = new Set<string>();
  const candidates: {
    readonly kind: MemoryKind;
    readonly content: MemoryContent;
    readonly sourceMessageIds: readonly [string, ...string[]];
    readonly confidence: number;
  }[] = [];

  for (const msg of sortedMessages) {
    const lines = msg.text.split(/\r?\n/);
    for (const rawLine of lines) {
      if (candidates.length >= input.maxCandidates) break;
      const extracted = extractLineCandidate(rawLine);
      if (extracted === null) continue;
      const dedupeKey = normalizeOfflineTitle(extracted.title);
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      candidates.push({
        kind: extracted.kind,
        content: {
          title: extracted.title,
          summary: null,
          body: extracted.body,
          tags: [],
          knowledgeDomains: [],
        },
        sourceMessageIds: [msg.id],
        confidence: extracted.confidence,
      });
    }
    if (candidates.length >= input.maxCandidates) break;
  }

  return { candidates };
}

function runOfflineConflictDetection(input: DetectConflictsPromptInput): {
  readonly findings: readonly {
    readonly candidateIndex: number;
    readonly memoryId: string;
    readonly verdict: MemoryConflictVerdict;
    readonly confidence: number;
  }[];
} {
  const findings: {
    readonly candidateIndex: number;
    readonly memoryId: string;
    readonly verdict: MemoryConflictVerdict;
    readonly confidence: number;
  }[] = [];

  for (
    let candidateIndex = 0;
    candidateIndex < input.candidates.length;
    candidateIndex += 1
  ) {
    const candidate = input.candidates[candidateIndex];
    if (candidate === undefined) continue;
    const { polarity: candPol, subject: candSubj } = analyzeConflictTitle(
      candidate.content.title,
    );
    if (candSubj.length === 0) continue;
    const candNums = extractNumbers(candSubj);
    const candSkel = computeNumericSkeleton(candSubj);

    for (const neighbour of input.neighbours) {
      if (neighbour.kind !== candidate.kind) continue;
      const { polarity: neighPol, subject: neighSubj } = analyzeConflictTitle(
        neighbour.title,
      );
      if (neighSubj.length === 0) continue;

      if (candSubj === neighSubj) {
        if (candPol !== neighPol) {
          findings.push({
            candidateIndex,
            memoryId: neighbour.memoryId,
            verdict: "contradicts",
            confidence: 0.9,
          });
        } else {
          findings.push({
            candidateIndex,
            memoryId: neighbour.memoryId,
            verdict: "duplicates",
            confidence: 0.95,
          });
        }
        continue;
      }

      if (candNums.length > 0) {
        const neighNums = extractNumbers(neighSubj);
        const neighSkel = computeNumericSkeleton(neighSubj);
        if (
          neighNums.length > 0 &&
          candSkel === neighSkel &&
          candNums.join(",") !== neighNums.join(",")
        ) {
          findings.push({
            candidateIndex,
            memoryId: neighbour.memoryId,
            verdict: "contradicts",
            confidence: 0.9,
          });
          continue;
        }
      }

      if (candSubj.length > neighSubj.length && candSubj.includes(neighSubj)) {
        findings.push({
          candidateIndex,
          memoryId: neighbour.memoryId,
          verdict: candPol !== neighPol ? "contradicts" : "refines",
          confidence: candPol !== neighPol ? 0.9 : 0.6,
        });
      }
    }
  }

  findings.sort((a, b) => {
    if (a.candidateIndex !== b.candidateIndex) {
      return a.candidateIndex - b.candidateIndex;
    }
    if (a.confidence !== b.confidence) {
      return b.confidence - a.confidence;
    }
    return a.memoryId < b.memoryId ? -1 : a.memoryId > b.memoryId ? 1 : 0;
  });

  return { findings: findings.slice(0, MAX_AI_CONFLICT_FINDINGS) };
}

export const offlineAiModelService: AiModelService = {
  provider: "offline",
  model: "deterministic-v1",
  generate: (request) => {
    const inputTokens = estimateTokens(request.prompt);
    switch (request.promptId) {
      case "memory.extract_candidates": {
        if (!isExtractCandidatesInput(request.input)) {
          return Effect.fail(
            new AiModelFailure({
              code: "provider_error",
              reason: "unexpected input shape for memory.extract_candidates",
            }),
          );
        }
        const output = runOfflineExtraction(request.input);
        return Effect.succeed({
          output,
          inputTokens,
          outputTokens: estimateTokens(JSON.stringify(output)),
        });
      }
      case "memory.detect_conflicts": {
        if (!isDetectConflictsInput(request.input)) {
          return Effect.fail(
            new AiModelFailure({
              code: "provider_error",
              reason: "unexpected input shape for memory.detect_conflicts",
            }),
          );
        }
        const output = runOfflineConflictDetection(request.input);
        return Effect.succeed({
          output,
          inputTokens,
          outputTokens: estimateTokens(JSON.stringify(output)),
        });
      }
      default: {
        const unhandled: never = request.promptId;
        return unhandled;
      }
    }
  },
};

export const OfflineAiModelLive: Layer.Layer<AiModel> = Layer.succeed(
  AiModel,
  offlineAiModelService,
);
