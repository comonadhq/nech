import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { parseMemoryId, parseMessageId } from "@nech/auth";
import {
  MAX_AI_CONFLICT_FINDINGS,
  type MemoryCandidate,
  type MemoryConflictVerdict,
  type MemoryKind,
  type ParticipantKind,
} from "@nech/domain";
import { Effect, Layer } from "effect";
import {
  AiModel,
  AiModelFailure,
  AiPolicy,
  DEFAULT_AI_POLICY,
  InternalAiLive,
  InternalAiPort,
  OfflineAiModelLive,
  type AiModelRequest,
  type AiModelService,
} from "../src/ai";

interface ExtractionFixtureCase {
  readonly id: string;
  readonly messages: readonly {
    readonly id: string;
    readonly authorKind: ParticipantKind;
    readonly postedAt: string;
    readonly text: string;
  }[];
  readonly expected: readonly {
    readonly kind: MemoryKind;
    readonly title: string;
  }[];
}

interface ConflictFixtureCase {
  readonly id: string;
  readonly candidate: {
    readonly kind: MemoryKind;
    readonly title: string;
  };
  readonly neighbour: {
    readonly kind: MemoryKind;
    readonly title: string;
  };
  readonly expected: MemoryConflictVerdict | null;
}

function must<T>(
  res:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

const FIXTURES_DIR = join(import.meta.dir, "fixtures", "ai-evals");
const EXTRACTION_CASES: readonly ExtractionFixtureCase[] = JSON.parse(
  readFileSync(join(FIXTURES_DIR, "memory-extraction.v1.json"), "utf8"),
);
const CONFLICT_CASES: readonly ConflictFixtureCase[] = JSON.parse(
  readFileSync(join(FIXTURES_DIR, "memory-conflicts.v1.json"), "utf8"),
);

function makeOfflinePortLayer(timeoutMs: number = DEFAULT_AI_POLICY.timeoutMs) {
  return Layer.provide(
    InternalAiLive,
    Layer.merge(
      OfflineAiModelLive,
      Layer.succeed(AiPolicy, { timeoutMs, maxCandidates: 10 }),
    ),
  );
}

function makeCustomPortLayer(model: AiModelService, timeoutMs: number = 500) {
  return Layer.provide(
    InternalAiLive,
    Layer.merge(
      Layer.succeed(AiModel, model),
      Layer.succeed(AiPolicy, { timeoutMs, maxCandidates: 10 }),
    ),
  );
}

describe("InternalAiPort deterministic offline evals and fail-open contract", () => {
  test("[control:b15-ai-evals] golden extraction (26 cases) and conflict (18 pairs) evals achieve 1.0 precision/recall, preserve polarity, and are order-invariant", async () => {
    expect(EXTRACTION_CASES).toHaveLength(26);
    expect(CONFLICT_CASES).toHaveLength(18);

    const layer = makeOfflinePortLayer();
    let truePositives = 0;
    let falsePositives = 0;
    let falseNegatives = 0;

    for (const item of EXTRACTION_CASES) {
      const outcome = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          return yield* ai.extractMemoryCandidates({
            scope: "conversation",
            messages: item.messages.map((m) => ({
              id: must(parseMessageId(m.id)),
              authorKind: m.authorKind,
              postedAt: m.postedAt,
              text: m.text,
            })),
          });
        }).pipe(Effect.provide(layer)),
      );
      expect(outcome._tag).toBe("Completed");
      const actual = outcome.output.map((c) => `${c.kind}::${c.content.title}`);
      const expected = item.expected.map((e) => `${e.kind}::${e.title}`);
      for (const a of actual) {
        if (expected.includes(a)) truePositives += 1;
        else falsePositives += 1;
      }
      for (const e of expected) {
        if (!actual.includes(e)) falseNegatives += 1;
      }
      expect(actual).toEqual(expected);
    }

    const extractPrecision = truePositives / (truePositives + falsePositives);
    const extractRecall = truePositives / (truePositives + falseNegatives);
    expect(extractPrecision).toBe(1);
    expect(extractRecall).toBe(1);

    let confTp = 0;
    let confFp = 0;
    let confFn = 0;
    const msgId = must(parseMessageId("20000000-0000-4000-8000-000000000001"));
    for (const pair of CONFLICT_CASES) {
      const neighbourId = must(parseMemoryId(randomUUID()));
      const candidate: MemoryCandidate = {
        kind: pair.candidate.kind,
        content: {
          title: pair.candidate.title,
          summary: null,
          body: pair.candidate.title,
          tags: [],
          knowledgeDomains: [],
        },
        sourceMessageIds: [msgId],
        confidence: 0.9,
      };
      const outcome = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          return yield* ai.detectMemoryConflicts({
            candidates: [candidate],
            neighbours: {
              _tag: "Found",
              rows: [
                {
                  memoryId: neighbourId,
                  kind: pair.neighbour.kind,
                  version: 1,
                  content: {
                    title: pair.neighbour.title,
                    summary: null,
                    body: pair.neighbour.title,
                    tags: [],
                    knowledgeDomains: [],
                  },
                },
              ],
            },
          });
        }).pipe(Effect.provide(layer)),
      );
      expect(outcome._tag).toBe("Completed");
      const verdict = outcome.output[0]?.verdict ?? null;
      if (pair.expected !== null) {
        if (verdict === pair.expected) confTp += 1;
        else confFn += 1;
      } else if (verdict !== null) {
        confFp += 1;
      }
      expect(verdict).toBe(pair.expected);
    }
    expect(confTp / (confTp + confFp)).toBe(1);
    expect(confTp / (confTp + confFn)).toBe(1);

    for (const direction of [
      { extractText: "Never run backups", activeTitle: "Always run backups" },
      { extractText: "Always run backups", activeTitle: "Never run backups" },
    ]) {
      const activeId = must(parseMemoryId(randomUUID()));
      const res = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          const extracted = yield* ai.extractMemoryCandidates({
            scope: "conversation",
            messages: [
              {
                id: msgId,
                authorKind: "human",
                postedAt: "2026-12-15T12:00:00.000Z",
                text: direction.extractText,
              },
            ],
          });
          const detected = yield* ai.detectMemoryConflicts({
            candidates: extracted.output,
            neighbours: {
              _tag: "Found",
              rows: [
                {
                  memoryId: activeId,
                  kind: "instruction",
                  version: 1,
                  content: {
                    title: direction.activeTitle,
                    summary: null,
                    body: direction.activeTitle,
                    tags: [],
                    knowledgeDomains: [],
                  },
                },
              ],
            },
          });
          return { extracted, detected };
        }).pipe(Effect.provide(layer)),
      );
      expect(res.extracted._tag).toBe("Completed");
      expect(res.extracted.output).toHaveLength(1);
      expect(res.detected._tag).toBe("Completed");
      expect(res.detected.output).toHaveLength(1);
      expect(res.detected.output[0]?.verdict).toBe("contradicts");
      expect(res.detected.output[0]?.memoryId).toBe(activeId);
    }

    const capturedPrompts: string[] = [];
    const spyLayer = makeCustomPortLayer({
      provider: "spy",
      model: "spy-v1",
      generate: (req: AiModelRequest) => {
        capturedPrompts.push(`${req.system}\n---\n${req.prompt}`);
        return Effect.succeed({
          output: { candidates: [] },
          inputTokens: 10,
          outputTokens: 2,
        });
      },
    });
    const mA = {
      id: must(parseMessageId("30000000-0000-4000-8000-000000000001")),
      authorKind: "human" as const,
      postedAt: "2026-12-15T10:00:00.000Z",
      text: "Always run backups",
    };
    const mB = {
      id: must(parseMessageId("30000000-0000-4000-8000-000000000002")),
      authorKind: "human" as const,
      postedAt: "2026-12-15T10:05:00.000Z",
      text: "Never run backups",
    };
    await Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        yield* ai.extractMemoryCandidates({
          scope: "conversation",
          messages: [mA, mB],
        });
        yield* ai.extractMemoryCandidates({
          scope: "conversation",
          messages: [mB, mA],
        });
      }).pipe(Effect.provide(spyLayer)),
    );
    expect(capturedPrompts).toHaveLength(2);
    expect(capturedPrompts[0]).toBe(capturedPrompts[1]);
  });

  test("[control:b15-ai-port] [control:b15-ai-fail-open] provider_error, timeout, parser rejections, mixed-kind swap (M15a), 50/51/60 caps (M15b), and SearchFailed all fail open", async () => {
    const m1 = must(parseMessageId("40000000-0000-4000-8000-000000000001"));
    const baseInput = {
      scope: "conversation" as const,
      messages: [
        {
          id: m1,
          authorKind: "human" as const,
          postedAt: "2026-12-15T10:00:00.000Z",
          text: "Decision: Test fail open",
        },
      ],
    };

    const providerFailLayer = makeCustomPortLayer({
      provider: "fake-provider",
      model: "fake-err",
      generate: () =>
        Effect.fail(
          new AiModelFailure({
            code: "provider_error",
            reason: "upstream 503",
          }),
        ),
    });
    const provOut = await Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        return yield* ai.extractMemoryCandidates(baseInput);
      }).pipe(Effect.provide(providerFailLayer)),
    );
    expect(provOut._tag).toBe("FellBack");
    if (provOut._tag === "FellBack") {
      expect(provOut.errorCode).toBe("provider_error");
      expect(provOut.output).toEqual([]);
      expect(provOut.usage.provider).toBe("fake-provider");
      expect(provOut.usage.model).toBe("fake-err");
    }

    const timeoutLayer = makeCustomPortLayer(
      {
        provider: "fake-slow",
        model: "slow-v1",
        generate: () =>
          Effect.sleep("150 millis").pipe(
            Effect.as({
              output: { candidates: [] },
              inputTokens: 1,
              outputTokens: 1,
            }),
          ),
      },
      25,
    );
    const timeoutOut = await Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        return yield* ai.extractMemoryCandidates(baseInput);
      }).pipe(Effect.provide(timeoutLayer)),
    );
    expect(timeoutOut._tag).toBe("FellBack");
    if (timeoutOut._tag === "FellBack") {
      expect(timeoutOut.errorCode).toBe("timeout");
      expect(timeoutOut.output).toEqual([]);
      expect(timeoutOut.usage.inputTokens).toBe(0);
    }

    const badExtractionPayloads: readonly {
      readonly label: string;
      readonly output: unknown;
    }[] = [
      { label: "malformed-not-object", output: "not json object" },
      {
        label: "21-cited-ids",
        output: {
          candidates: [
            {
              kind: "fact",
              content: {
                title: "Too many sources",
                summary: null,
                body: null,
                tags: [],
                knowledgeDomains: [],
              },
              sourceMessageIds: Array.from({ length: 21 }, () => m1),
              confidence: 0.9,
            },
          ],
        },
      },
      {
        label: "duplicate-source-ids",
        output: {
          candidates: [
            {
              kind: "fact",
              content: {
                title: "Duplicate citations",
                summary: null,
                body: null,
                tags: [],
                knowledgeDomains: [],
              },
              sourceMessageIds: [m1, m1],
              confidence: 0.9,
            },
          ],
        },
      },
      {
        label: "invalid-tag-space",
        output: {
          candidates: [
            {
              kind: "fact",
              content: {
                title: "Bad tag",
                summary: null,
                body: null,
                tags: ["infra team"],
                knowledgeDomains: [],
              },
              sourceMessageIds: [m1],
              confidence: 0.9,
            },
          ],
        },
      },
      {
        label: "blank-trimmed-title",
        output: {
          candidates: [
            {
              kind: "fact",
              content: {
                title: "   ",
                summary: null,
                body: null,
                tags: [],
                knowledgeDomains: [],
              },
              sourceMessageIds: [m1],
              confidence: 0.9,
            },
          ],
        },
      },
    ];

    for (const bad of badExtractionPayloads) {
      const badLayer = makeCustomPortLayer({
        provider: "fake-bad",
        model: bad.label,
        generate: () =>
          Effect.succeed({
            output: bad.output,
            inputTokens: 42,
            outputTokens: 17,
          }),
      });
      const out = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          return yield* ai.extractMemoryCandidates(baseInput);
        }).pipe(Effect.provide(badLayer)),
      );
      expect(out._tag).toBe("FellBack");
      if (out._tag === "FellBack") {
        expect(out.errorCode).toBe("invalid_output");
        expect(out.output).toEqual([]);
        expect(out.usage.inputTokens).toBe(42);
        expect(out.usage.outputTokens).toBe(17);
      }
    }

    const factMemId = must(parseMemoryId(randomUUID()));
    const instrMemId = must(parseMemoryId(randomUUID()));
    const mixedCandidates: readonly MemoryCandidate[] = [
      {
        kind: "fact",
        content: {
          title: "Fact A",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sourceMessageIds: [m1],
        confidence: 0.9,
      },
      {
        kind: "instruction",
        content: {
          title: "Always run backups",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sourceMessageIds: [m1],
        confidence: 0.9,
      },
    ];
    const mixedNeighbours = {
      _tag: "Found" as const,
      rows: [
        {
          memoryId: factMemId,
          kind: "fact" as const,
          version: 1,
          content: {
            title: "Fact B",
            summary: null,
            body: null,
            tags: [],
            knowledgeDomains: [],
          },
        },
        {
          memoryId: instrMemId,
          kind: "instruction" as const,
          version: 1,
          content: {
            title: "Never run backups",
            summary: null,
            body: null,
            tags: [],
            knowledgeDomains: [],
          },
        },
      ],
    };

    const crossKindLayer = makeCustomPortLayer({
      provider: "fake-mixed",
      model: "cross-kind",
      generate: () =>
        Effect.succeed({
          output: {
            findings: [
              {
                candidateIndex: 0,
                memoryId: instrMemId,
                verdict: "contradicts",
                confidence: 0.9,
              },
            ],
          },
          inputTokens: 20,
          outputTokens: 10,
        }),
    });
    const crossKindOut = await Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        return yield* ai.detectMemoryConflicts({
          candidates: mixedCandidates,
          neighbours: mixedNeighbours,
        });
      }).pipe(Effect.provide(crossKindLayer)),
    );
    expect(crossKindOut._tag).toBe("FellBack");
    if (crossKindOut._tag === "FellBack") {
      expect(crossKindOut.errorCode).toBe("invalid_output");
      expect(crossKindOut.output).toEqual([]);
    }

    const sixtyNeighbours = Array.from({ length: 60 }, (_, idx) => ({
      memoryId: must(parseMemoryId(randomUUID())),
      kind: "instruction" as const,
      version: 1,
      content: {
        title: `Always run backups`,
        summary: `Neighbour ${idx}`,
        body: null,
        tags: [],
        knowledgeDomains: [],
      },
    }));
    const singleCandidate: readonly MemoryCandidate[] = [
      {
        kind: "instruction",
        content: {
          title: "Never run backups",
          summary: null,
          body: null,
          tags: [],
          knowledgeDomains: [],
        },
        sourceMessageIds: [m1],
        confidence: 0.9,
      },
    ];

    const offlineCapped = await Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        return yield* ai.detectMemoryConflicts({
          candidates: singleCandidate,
          neighbours: { _tag: "Found", rows: sixtyNeighbours },
        });
      }).pipe(Effect.provide(makeOfflinePortLayer())),
    );
    expect(offlineCapped._tag).toBe("Completed");
    expect(offlineCapped.output).toHaveLength(MAX_AI_CONFLICT_FINDINGS);

    for (const count of [50, 51, 60] as const) {
      const capLayer = makeCustomPortLayer({
        provider: "fake-cap",
        model: `cap-${count}`,
        generate: () =>
          Effect.succeed({
            output: {
              findings: sixtyNeighbours.slice(0, count).map((n) => ({
                candidateIndex: 0,
                memoryId: n.memoryId,
                verdict: "contradicts",
                confidence: 0.9,
              })),
            },
            inputTokens: 50,
            outputTokens: count,
          }),
      });
      const out = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          return yield* ai.detectMemoryConflicts({
            candidates: singleCandidate,
            neighbours: { _tag: "Found", rows: sixtyNeighbours },
          });
        }).pipe(Effect.provide(capLayer)),
      );
      if (count === 50) {
        expect(out._tag).toBe("Completed");
        expect(out.output).toHaveLength(50);
      } else {
        expect(out._tag).toBe("FellBack");
        if (out._tag === "FellBack") {
          expect(out.errorCode).toBe("invalid_output");
          expect(out.output).toEqual([]);
        }
      }
    }

    let generateCalls = 0;
    const searchFailedLayer = makeCustomPortLayer({
      provider: "fake-no-call",
      model: "no-call-v1",
      generate: () => {
        generateCalls += 1;
        return Effect.succeed({
          output: { findings: [] },
          inputTokens: 1,
          outputTokens: 1,
        });
      },
    });
    const sfOut = await Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        return yield* ai.detectMemoryConflicts({
          candidates: singleCandidate,
          neighbours: { _tag: "SearchFailed" },
        });
      }).pipe(Effect.provide(searchFailedLayer)),
    );
    expect(generateCalls).toBe(0);
    expect(sfOut._tag).toBe("FellBack");
    if (sfOut._tag === "FellBack") {
      expect(sfOut.errorCode).toBe("provider_error");
      expect(sfOut.output).toEqual([]);
      expect(sfOut.usage.latencyMs).toBe(0);
    }
  });

  test("normalizes Unicode forms when detecting offline contradictions and deduplicating candidates", async () => {
    const m1 = must(parseMessageId(randomUUID()));
    const pairs: readonly {
      readonly neighbourTitle: string;
      readonly candidateTitle: string;
    }[] = [
      { neighbourTitle: "Always J\u030C", candidateTitle: "Never \u01F0" },
      { neighbourTitle: "Always \u01F0", candidateTitle: "Never J\u030C" },
      { neighbourTitle: "Always H\u0331", candidateTitle: "Never \u1E96" },
      { neighbourTitle: "Always cafe\u0301", candidateTitle: "Never café" },
      {
        neighbourTitle: "Always \uAC00",
        candidateTitle: "Never \u1100\u1161",
      },
      {
        neighbourTitle: "Always İYI\u0307",
        candidateTitle: "Never iyi",
      },
    ];

    for (const pair of pairs) {
      const memId = must(parseMemoryId(randomUUID()));
      const out = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          return yield* ai.detectMemoryConflicts({
            candidates: [
              {
                kind: "instruction",
                content: {
                  title: pair.candidateTitle,
                  summary: null,
                  body: pair.candidateTitle,
                  tags: [],
                  knowledgeDomains: [],
                },
                sourceMessageIds: [m1],
                confidence: 0.9,
              },
            ],
            neighbours: {
              _tag: "Found",
              rows: [
                {
                  memoryId: memId,
                  kind: "instruction",
                  version: 1,
                  content: {
                    title: pair.neighbourTitle,
                    summary: null,
                    body: pair.neighbourTitle,
                    tags: [],
                    knowledgeDomains: [],
                  },
                },
              ],
            },
          });
        }).pipe(Effect.provide(makeOfflinePortLayer())),
      );
      expect(out._tag).toBe("Completed");
      expect(out.output).toEqual([
        {
          candidateIndex: 0,
          memoryId: memId,
          verdict: "contradicts",
          confidence: 0.9,
        },
      ]);
    }

    const dedupeOut = await Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        return yield* ai.extractMemoryCandidates({
          scope: "conversation",
          messages: [
            {
              id: m1,
              authorKind: "human",
              postedAt: "2026-12-15T12:00:00.000Z",
              text: "Never J\u030C\nNever \u01F0",
            },
          ],
        });
      }).pipe(Effect.provide(makeOfflinePortLayer())),
    );
    expect(dedupeOut._tag).toBe("Completed");
    expect(dedupeOut.output).toHaveLength(1);
  });

  test("uses Unicode word boundaries on normalized titles so accented words containing polarity prefixes do not flip polarity", async () => {
    const m1 = must(parseMessageId(randomUUID()));
    const cases: readonly {
      readonly neighbourTitle: string;
      readonly candidateTitle: string;
      readonly expectedVerdict: "duplicates" | "contradicts";
    }[] = [
      {
        neighbourTitle: "Always archive notícias",
        candidateTitle: "Always archive noti\u0301cias",
        expectedVerdict: "duplicates",
      },
      {
        neighbourTitle: "Always archive notícias",
        candidateTitle: "Never archive noti\u0301cias",
        expectedVerdict: "contradicts",
      },
      {
        neighbourTitle: "Always archive noti\u0301cias",
        candidateTitle: "Always archive notícias",
        expectedVerdict: "duplicates",
      },
      {
        neighbourTitle: "Always archive noti\u0301cias",
        candidateTitle: "Never archive notícias",
        expectedVerdict: "contradicts",
      },
      {
        neighbourTitle: "Always track dólares",
        candidateTitle: "Never track do\u0301lares",
        expectedVerdict: "contradicts",
      },
      {
        neighbourTitle: "Always keep not\u0308",
        candidateTitle: "Always keep not\u0308",
        expectedVerdict: "duplicates",
      },
    ];

    for (const c of cases) {
      const memId = must(parseMemoryId(randomUUID()));
      const out = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          return yield* ai.detectMemoryConflicts({
            candidates: [
              {
                kind: "instruction",
                content: {
                  title: c.candidateTitle,
                  summary: null,
                  body: c.candidateTitle,
                  tags: [],
                  knowledgeDomains: [],
                },
                sourceMessageIds: [m1],
                confidence: 0.9,
              },
            ],
            neighbours: {
              _tag: "Found",
              rows: [
                {
                  memoryId: memId,
                  kind: "instruction",
                  version: 1,
                  content: {
                    title: c.neighbourTitle,
                    summary: null,
                    body: c.neighbourTitle,
                    tags: [],
                    knowledgeDomains: [],
                  },
                },
              ],
            },
          });
        }).pipe(Effect.provide(makeOfflinePortLayer())),
      );
      expect(out._tag).toBe("Completed");
      expect(out.output).toHaveLength(1);
      expect(out.output[0]?.verdict).toBe(c.expectedVerdict);
    }
  });

  test("collapses repeated and non-breaking spaces before polarity and subject matching in both line orders", async () => {
    const m1 = must(parseMessageId(randomUUID()));
    const variants = [
      "No longer support",
      "No  longer support",
      "No\u00A0longer support",
      "Do  not deploy",
      "Must\u00A0not deploy",
    ];
    const seedPairs: readonly {
      readonly seed: string;
      readonly cand: string;
      readonly expected: "duplicates" | "contradicts";
    }[] = [
      {
        seed: "No longer support",
        cand: "No  longer support",
        expected: "duplicates",
      },
      {
        seed: "No longer support",
        cand: "No\u00A0longer support",
        expected: "duplicates",
      },
      {
        seed: "Always support",
        cand: "No  longer support",
        expected: "contradicts",
      },
      {
        seed: "Always support",
        cand: "No\u00A0longer support",
        expected: "contradicts",
      },
      {
        seed: "Do not deploy",
        cand: "Do  not deploy",
        expected: "duplicates",
      },
      {
        seed: "Must not deploy",
        cand: "Must\u00A0not deploy",
        expected: "duplicates",
      },
    ];

    for (const pair of seedPairs) {
      const memId = must(parseMemoryId(randomUUID()));
      const out = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          return yield* ai.detectMemoryConflicts({
            candidates: [
              {
                kind: "instruction",
                content: {
                  title: pair.cand,
                  summary: null,
                  body: pair.cand,
                  tags: [],
                  knowledgeDomains: [],
                },
                sourceMessageIds: [m1],
                confidence: 0.9,
              },
            ],
            neighbours: {
              _tag: "Found",
              rows: [
                {
                  memoryId: memId,
                  kind: "instruction",
                  version: 1,
                  content: {
                    title: pair.seed,
                    summary: null,
                    body: pair.seed,
                    tags: [],
                    knowledgeDomains: [],
                  },
                },
              ],
            },
          });
        }).pipe(Effect.provide(makeOfflinePortLayer())),
      );
      expect(out._tag).toBe("Completed");
      expect(out.output).toHaveLength(1);
      expect(out.output[0]?.verdict).toBe(pair.expected);
    }

    for (const text of [
      "Instruction: No longer support\nInstruction: No  longer support\nInstruction: No\u00A0longer support",
      "Instruction: No\u00A0longer support\nInstruction: No  longer support\nInstruction: No longer support",
    ]) {
      const out = await Effect.runPromise(
        Effect.gen(function* () {
          const ai = yield* InternalAiPort;
          return yield* ai.extractMemoryCandidates({
            scope: "conversation",
            messages: [
              {
                id: m1,
                authorKind: "human",
                postedAt: "2026-12-15T12:00:00.000Z",
                text,
              },
            ],
          });
        }).pipe(Effect.provide(makeOfflinePortLayer())),
      );
      expect(out._tag).toBe("Completed");
      expect(out.output).toHaveLength(1);
    }

    const multiSpaceOut = await Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        return yield* ai.extractMemoryCandidates({
          scope: "conversation",
          messages: [
            {
              id: m1,
              authorKind: "human",
              postedAt: "2026-12-15T12:00:00.000Z",
              text: `${variants[3]}\n${variants[4]}`,
            },
          ],
        });
      }).pipe(Effect.provide(makeOfflinePortLayer())),
    );
    expect(multiSpaceOut._tag).toBe("Completed");
    expect(multiSpaceOut.output).toHaveLength(2);
  });
});
