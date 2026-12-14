import {
  computeSha256Hex,
  parseMemoryId,
  parseMessageId,
  type MemoryId,
  type MessageId,
  type Result,
} from "@nech/auth";
import { Schema } from "effect";
import {
  countUnicodeCodePoints,
  isWellFormedUnicode,
  MAX_MEMORY_BODY_CODE_POINTS,
  MAX_MEMORY_KNOWLEDGE_DOMAINS,
  MAX_MEMORY_SOURCES,
  MAX_MEMORY_TAGS,
  MAX_MEMORY_TITLE_CODE_POINTS,
  MEMORY_EXTRACT_SCOPE_VALUES,
  MEMORY_KIND_VALUES,
  MemoryExtractScopeSchema,
  MemoryKindSchema,
  type MemoryContent,
  type MemoryExtractScope,
  type MemoryKind,
} from "./memory";
import {
  IsoUtcTimestampSchema,
  TagSchema,
  UuidStringSchema,
} from "./messaging";
import {
  normalizeTags,
  ParticipantKindSchema,
  type ParticipantKind,
} from "./participant-profiles";

export const AI_PROMPT_IDS = [
  "memory.extract_candidates",
  "memory.detect_conflicts",
] as const;
export type AiPromptId = (typeof AI_PROMPT_IDS)[number];

export type AiJsonSchemaObject = Readonly<Record<string, unknown>>;

export const MAX_AI_CONFLICT_FINDINGS = 50;
export const MAX_AI_CANDIDATE_SUMMARY_CODE_POINTS = 1_000;

export const MEMORY_CONFLICT_VERDICT_VALUES = [
  "contradicts",
  "duplicates",
  "refines",
] as const;
export const MemoryConflictVerdictSchema = Schema.Literals([
  ...MEMORY_CONFLICT_VERDICT_VALUES,
]);
export type MemoryConflictVerdict =
  (typeof MEMORY_CONFLICT_VERDICT_VALUES)[number];

export interface MemoryCandidate {
  readonly kind: MemoryKind;
  readonly content: MemoryContent;
  readonly sourceMessageIds: readonly [MessageId, ...MessageId[]];
  readonly confidence: number;
}

export interface MemoryConflictFinding {
  readonly candidateIndex: number;
  readonly memoryId: MemoryId;
  readonly verdict: MemoryConflictVerdict;
  readonly confidence: number;
}

export interface AiOutputError {
  readonly _tag: "InvalidAiOutput";
  readonly reason: string;
}

export interface ExtractCandidatesPromptInput {
  readonly scope: MemoryExtractScope;
  readonly maxCandidates: number;
  readonly messages: readonly {
    readonly id: string;
    readonly authorKind: ParticipantKind;
    readonly postedAt: string;
    readonly text: string;
  }[];
}

export interface ExtractCandidatesPromptOutput {
  readonly candidates: readonly MemoryCandidate[];
}

export interface DetectConflictsPromptInput {
  readonly candidates: readonly MemoryCandidate[];
  readonly neighbours: readonly {
    readonly memoryId: string;
    readonly kind: MemoryKind;
    readonly title: string;
    readonly summary: string | null;
    readonly body: string | null;
  }[];
}

export interface DetectConflictsPromptOutput {
  readonly findings: readonly MemoryConflictFinding[];
}

export interface AiPromptDefinition<Input, Output> {
  readonly id: AiPromptId;
  readonly version: number;
  readonly system: string;
  readonly template: string;
  readonly inputSchema: Schema.Codec<Input, unknown, never, never>;
  readonly outputSchema: Schema.Codec<Output, unknown, never, never>;
  readonly sha256: string;
}

export interface AiPromptHashInput {
  readonly id: AiPromptId;
  readonly version: number;
  readonly system: string;
  readonly template: string;
  readonly inputSchema: Schema.Top;
  readonly outputSchema: Schema.Top;
}

function isBrandedMessageId(value: string): value is MessageId {
  const parsed = parseMessageId(value);
  return parsed.ok && parsed.value === value;
}

function isBrandedMemoryId(value: string): value is MemoryId {
  const parsed = parseMemoryId(value);
  return parsed.ok && parsed.value === value;
}

const MessageIdSchema = UuidStringSchema.pipe(
  Schema.refine(isBrandedMessageId),
);

const MemoryIdSchema = UuidStringSchema.pipe(Schema.refine(isBrandedMemoryId));

const MemoryContentPromptSchema = Schema.Struct({
  title: Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(MAX_MEMORY_TITLE_CODE_POINTS),
  ),
  summary: Schema.NullOr(
    Schema.String.check(
      Schema.isMinCodePoints(1),
      Schema.isMaxCodePoints(MAX_AI_CANDIDATE_SUMMARY_CODE_POINTS),
    ),
  ),
  body: Schema.NullOr(
    Schema.String.check(
      Schema.isMinCodePoints(1),
      Schema.isMaxCodePoints(MAX_MEMORY_BODY_CODE_POINTS),
    ),
  ),
  tags: Schema.Array(TagSchema).check(Schema.isMaxLength(MAX_MEMORY_TAGS)),
  knowledgeDomains: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_MEMORY_KNOWLEDGE_DOMAINS),
  ),
});

const MemoryCandidatePromptSchema = Schema.Struct({
  kind: MemoryKindSchema,
  content: MemoryContentPromptSchema,
  sourceMessageIds: Schema.NonEmptyArray(MessageIdSchema).check(
    Schema.isMaxLength(MAX_MEMORY_SOURCES),
  ),
  confidence: Schema.Finite.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(1),
  ),
});

const ExtractCandidatesPromptInputSchema = Schema.Struct({
  scope: MemoryExtractScopeSchema,
  maxCandidates: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(50),
  ),
  messages: Schema.Array(
    Schema.Struct({
      id: UuidStringSchema,
      authorKind: ParticipantKindSchema,
      postedAt: IsoUtcTimestampSchema,
      text: Schema.String,
    }),
  ),
});

const ExtractCandidatesPromptOutputSchema = Schema.Struct({
  candidates: Schema.Array(MemoryCandidatePromptSchema),
});

const DetectConflictsPromptInputSchema = Schema.Struct({
  candidates: Schema.Array(MemoryCandidatePromptSchema),
  neighbours: Schema.Array(
    Schema.Struct({
      memoryId: UuidStringSchema,
      kind: MemoryKindSchema,
      title: Schema.String,
      summary: Schema.NullOr(Schema.String),
      body: Schema.NullOr(Schema.String),
    }),
  ),
});

const MemoryConflictFindingPromptSchema = Schema.Struct({
  candidateIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  memoryId: MemoryIdSchema,
  verdict: MemoryConflictVerdictSchema,
  confidence: Schema.Finite.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(1),
  ),
});

const DetectConflictsPromptOutputSchema = Schema.Struct({
  findings: Schema.Array(MemoryConflictFindingPromptSchema).check(
    Schema.isMaxLength(MAX_AI_CONFLICT_FINDINGS),
  ),
});

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const out: Record<string, unknown> = {};
    for (const [key, item] of entries) {
      if (item !== undefined) {
        out[key] = canonicalizeJsonValue(item);
      }
    }
    return out;
  }
  return value;
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeJsonValue(value));
}

export function toAiJsonSchema(schema: Schema.Top): AiJsonSchemaObject {
  const doc = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
  });
  const base: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...doc.schema,
  };
  if (Object.keys(doc.definitions).length > 0) {
    base.$defs = doc.definitions;
  }
  return Object.freeze(base);
}

export function computeAiPromptSha256(prompt: AiPromptHashInput): string {
  const payload = canonicalJsonStringify({
    id: prompt.id,
    version: prompt.version,
    system: prompt.system,
    template: prompt.template,
    inputJsonSchema: toAiJsonSchema(prompt.inputSchema),
    outputJsonSchema: toAiJsonSchema(prompt.outputSchema),
  });
  return computeSha256Hex(Buffer.from(payload, "utf8"));
}

export function renderAiPrompt<Input, Output>(
  prompt: AiPromptDefinition<Input, Output>,
  input: Input,
): { readonly system: string; readonly prompt: string } {
  const inputJson = canonicalJsonStringify(input);
  const rendered = prompt.template.replace("{{inputJson}}", () => inputJson);
  return { system: prompt.system, prompt: rendered };
}

export const MEMORY_EXTRACTION_PROMPT_V1: AiPromptDefinition<
  ExtractCandidatesPromptInput,
  ExtractCandidatesPromptOutput
> = {
  id: "memory.extract_candidates",
  version: 1,
  system:
    "Extract proposed Nech memory candidates from the supplied conversation messages. Preserve polarity words in titles, cite only supplied message IDs, and return strict JSON matching the output schema.",
  template:
    "Extract at most maxCandidates proposed memory records for the requested scope from this JSON input:\n{{inputJson}}",
  inputSchema: ExtractCandidatesPromptInputSchema,
  outputSchema: ExtractCandidatesPromptOutputSchema,
  sha256: "8ab48369d2551c7fde03932160aaa12df13387e042c1e3c0acd1d992fd2ff2e8",
};

export const MEMORY_CONFLICT_PROMPT_V1: AiPromptDefinition<
  DetectConflictsPromptInput,
  DetectConflictsPromptOutput
> = {
  id: "memory.detect_conflicts",
  version: 1,
  system:
    "Compare proposed Nech memory candidates against existing active neighbours of the exact same kind. Emit contradicts, duplicates, or refines findings as strict JSON matching the output schema.",
  template:
    "Detect conflicts between candidates and same-kind active neighbours from this JSON input:\n{{inputJson}}",
  inputSchema: DetectConflictsPromptInputSchema,
  outputSchema: DetectConflictsPromptOutputSchema,
  sha256: "f348f799f8800406fa3ae3f46f84cfe4921e74bd3f42f71827ff3f409da23a1c",
};

export const AI_PROMPT_REGISTRY = {
  "memory.extract_candidates": MEMORY_EXTRACTION_PROMPT_V1,
  "memory.detect_conflicts": MEMORY_CONFLICT_PROMPT_V1,
} as const;

export const AI_PROMPT_HISTORY: readonly {
  readonly id: AiPromptId;
  readonly version: number;
  readonly sha256: string;
}[] = [
  {
    id: MEMORY_EXTRACTION_PROMPT_V1.id,
    version: MEMORY_EXTRACTION_PROMPT_V1.version,
    sha256: MEMORY_EXTRACTION_PROMPT_V1.sha256,
  },
  {
    id: MEMORY_CONFLICT_PROMPT_V1.id,
    version: MEMORY_CONFLICT_PROMPT_V1.version,
    sha256: MEMORY_CONFLICT_PROMPT_V1.sha256,
  },
];

function isPlainRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidOutput(reason: string): Result<never, AiOutputError> {
  return { ok: false, error: { _tag: "InvalidAiOutput", reason } };
}

function isMemoryKindValue(value: unknown): value is MemoryKind {
  return (
    typeof value === "string" &&
    MEMORY_KIND_VALUES.some((candidate) => candidate === value)
  );
}

function isMemoryConflictVerdictValue(
  value: unknown,
): value is MemoryConflictVerdict {
  return (
    typeof value === "string" &&
    MEMORY_CONFLICT_VERDICT_VALUES.some((candidate) => candidate === value)
  );
}

function parseCandidateLabels(
  raw: unknown,
  max: number,
  field: string,
): Result<readonly string[], AiOutputError> {
  if (!Array.isArray(raw)) {
    return invalidOutput(`${field} must be an array`);
  }
  if (raw.length > max) {
    return invalidOutput(`${field} exceeds ${max} items`);
  }
  const strings: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      return invalidOutput(`${field} entries must be strings`);
    }
    strings.push(item);
  }
  const normalized = normalizeTags(strings, max, field);
  if (!normalized.ok) {
    return invalidOutput(normalized.error);
  }
  return { ok: true, value: normalized.value };
}

export function parseMemoryCandidates(
  raw: unknown,
  allowedMessageIds: ReadonlySet<string>,
  maxCandidates: number,
): Result<readonly MemoryCandidate[], AiOutputError> {
  if (!isPlainRecord(raw)) {
    return invalidOutput("extraction output must be an object");
  }
  const topKeys = Object.keys(raw);
  if (topKeys.length !== 1 || topKeys[0] !== "candidates") {
    return invalidOutput("extraction output must contain only candidates");
  }
  const rawCandidates = raw.candidates;
  if (!Array.isArray(rawCandidates)) {
    return invalidOutput("candidates must be an array");
  }
  if (rawCandidates.length > maxCandidates) {
    return invalidOutput(`candidates exceeds maximum of ${maxCandidates}`);
  }

  const parsed: MemoryCandidate[] = [];
  for (const item of rawCandidates) {
    if (!isPlainRecord(item)) {
      return invalidOutput("candidate must be an object");
    }
    const keys = Object.keys(item);
    if (
      keys.length !== 4 ||
      !("kind" in item) ||
      !("content" in item) ||
      !("sourceMessageIds" in item) ||
      !("confidence" in item)
    ) {
      return invalidOutput("candidate has unexpected keys");
    }
    if (!isMemoryKindValue(item.kind)) {
      return invalidOutput("candidate kind is invalid");
    }
    const confidence = item.confidence;
    if (
      typeof confidence !== "number" ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1
    ) {
      return invalidOutput("candidate confidence must be in [0, 1]");
    }

    const rawContent = item.content;
    if (!isPlainRecord(rawContent)) {
      return invalidOutput("candidate content must be an object");
    }
    const contentKeys = Object.keys(rawContent);
    if (
      contentKeys.length !== 5 ||
      !("title" in rawContent) ||
      !("summary" in rawContent) ||
      !("body" in rawContent) ||
      !("tags" in rawContent) ||
      !("knowledgeDomains" in rawContent)
    ) {
      return invalidOutput("candidate content has unexpected keys");
    }
    if (typeof rawContent.title !== "string") {
      return invalidOutput("candidate title must be a string");
    }
    if (
      rawContent.title.includes("\u0000") ||
      !isWellFormedUnicode(rawContent.title)
    ) {
      return invalidOutput(
        "candidate title must contain well-formed Unicode without NUL characters",
      );
    }
    const title = rawContent.title.trim();
    const titleLen = countUnicodeCodePoints(title);
    if (titleLen < 1 || titleLen > MAX_MEMORY_TITLE_CODE_POINTS) {
      return invalidOutput("candidate title length out of bounds");
    }

    let summary: string | null = null;
    if (rawContent.summary !== null) {
      if (typeof rawContent.summary !== "string") {
        return invalidOutput("candidate summary must be a string or null");
      }
      if (
        rawContent.summary.includes("\u0000") ||
        !isWellFormedUnicode(rawContent.summary)
      ) {
        return invalidOutput(
          "candidate summary must contain well-formed Unicode without NUL characters",
        );
      }
      const trimmed = rawContent.summary.trim();
      const len = countUnicodeCodePoints(trimmed);
      if (len < 1 || len > MAX_AI_CANDIDATE_SUMMARY_CODE_POINTS) {
        return invalidOutput("candidate summary length out of bounds");
      }
      summary = trimmed;
    }

    let body: string | null = null;
    if (rawContent.body !== null) {
      if (typeof rawContent.body !== "string") {
        return invalidOutput("candidate body must be a string or null");
      }
      if (
        rawContent.body.includes("\u0000") ||
        !isWellFormedUnicode(rawContent.body)
      ) {
        return invalidOutput(
          "candidate body must contain well-formed Unicode without NUL characters",
        );
      }
      const trimmed = rawContent.body.trim();
      const len = countUnicodeCodePoints(trimmed);
      if (len < 1 || len > MAX_MEMORY_BODY_CODE_POINTS) {
        return invalidOutput("candidate body length out of bounds");
      }
      body = trimmed;
    }

    const tags = parseCandidateLabels(rawContent.tags, MAX_MEMORY_TAGS, "tags");
    if (!tags.ok) return tags;
    const domains = parseCandidateLabels(
      rawContent.knowledgeDomains,
      MAX_MEMORY_KNOWLEDGE_DOMAINS,
      "knowledgeDomains",
    );
    if (!domains.ok) return domains;

    const rawSources = item.sourceMessageIds;
    if (
      !Array.isArray(rawSources) ||
      rawSources.length < 1 ||
      rawSources.length > MAX_MEMORY_SOURCES
    ) {
      return invalidOutput(
        `sourceMessageIds must contain 1..${MAX_MEMORY_SOURCES} entries`,
      );
    }
    const sourceMessageIds: MessageId[] = [];
    const seenSourceIds = new Set<string>();
    for (const rawSrc of rawSources) {
      if (typeof rawSrc !== "string") {
        return invalidOutput("sourceMessageId must be a string");
      }
      const parsedId = parseMessageId(rawSrc);
      if (!parsedId.ok || parsedId.value !== rawSrc) {
        return invalidOutput("sourceMessageId must be a lowercase UUID");
      }
      if (
        seenSourceIds.has(parsedId.value) ||
        !allowedMessageIds.has(parsedId.value)
      ) {
        return invalidOutput(
          "sourceMessageId must be unique and inside captured messages",
        );
      }
      seenSourceIds.add(parsedId.value);
      sourceMessageIds.push(parsedId.value);
    }
    const firstSource = sourceMessageIds[0];
    if (firstSource === undefined) {
      return invalidOutput("sourceMessageIds cannot be empty");
    }

    parsed.push({
      kind: item.kind,
      content: {
        title,
        summary,
        body,
        tags: tags.value,
        knowledgeDomains: domains.value,
      },
      sourceMessageIds: [firstSource, ...sourceMessageIds.slice(1)],
      confidence,
    });
  }

  return { ok: true, value: parsed };
}

export function parseMemoryConflictFindings(
  raw: unknown,
  candidateKinds: readonly MemoryKind[],
  neighbourKindsById: ReadonlyMap<string, MemoryKind>,
  maxFindings = MAX_AI_CONFLICT_FINDINGS,
): Result<readonly MemoryConflictFinding[], AiOutputError> {
  if (!isPlainRecord(raw)) {
    return invalidOutput("conflict detection output must be an object");
  }
  const topKeys = Object.keys(raw);
  if (topKeys.length !== 1 || topKeys[0] !== "findings") {
    return invalidOutput(
      "conflict detection output must contain only findings",
    );
  }
  const rawFindings = raw.findings;
  if (!Array.isArray(rawFindings)) {
    return invalidOutput("findings must be an array");
  }
  if (rawFindings.length > maxFindings) {
    return invalidOutput(`findings exceeds maximum of ${maxFindings}`);
  }

  const parsed: MemoryConflictFinding[] = [];
  for (const item of rawFindings) {
    if (!isPlainRecord(item)) {
      return invalidOutput("finding must be an object");
    }
    const keys = Object.keys(item);
    if (
      keys.length !== 4 ||
      !("candidateIndex" in item) ||
      !("memoryId" in item) ||
      !("verdict" in item) ||
      !("confidence" in item)
    ) {
      return invalidOutput("finding has unexpected keys");
    }
    const candidateIndex = item.candidateIndex;
    if (
      typeof candidateIndex !== "number" ||
      !Number.isSafeInteger(candidateIndex) ||
      candidateIndex < 0 ||
      candidateIndex >= candidateKinds.length
    ) {
      return invalidOutput("finding candidateIndex out of range");
    }
    const candidateKind = candidateKinds[candidateIndex];
    if (candidateKind === undefined) {
      return invalidOutput("finding candidateIndex out of range");
    }
    const rawMemoryId = item.memoryId;
    if (typeof rawMemoryId !== "string") {
      return invalidOutput("finding memoryId must be a string");
    }
    const memoryId = parseMemoryId(rawMemoryId);
    if (!memoryId.ok || memoryId.value !== rawMemoryId) {
      return invalidOutput("finding memoryId must be a lowercase UUID");
    }
    const neighbourKind = neighbourKindsById.get(memoryId.value);
    if (neighbourKind === undefined || neighbourKind !== candidateKind) {
      return invalidOutput(
        "finding memoryId must reference a same-kind supplied neighbour",
      );
    }
    if (!isMemoryConflictVerdictValue(item.verdict)) {
      return invalidOutput("finding verdict is invalid");
    }
    const confidence = item.confidence;
    if (
      typeof confidence !== "number" ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1
    ) {
      return invalidOutput("finding confidence must be in [0, 1]");
    }
    parsed.push({
      candidateIndex,
      memoryId: memoryId.value,
      verdict: item.verdict,
      confidence,
    });
  }

  return { ok: true, value: parsed };
}

export { MEMORY_EXTRACT_SCOPE_VALUES };
