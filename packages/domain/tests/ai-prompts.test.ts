import { randomUUID } from "node:crypto";
import { parseMessageId } from "@nech/auth";
import { describe, expect, test } from "bun:test";
import {
  AI_PROMPT_HISTORY,
  AI_PROMPT_IDS,
  AI_PROMPT_REGISTRY,
  canonicalJsonStringify,
  computeAiPromptSha256,
  MAX_AI_CANDIDATE_SUMMARY_CODE_POINTS,
  MAX_AI_CONFLICT_FINDINGS,
  MEMORY_CONFLICT_PROMPT_V1,
  MEMORY_EXTRACTION_PROMPT_V1,
  parseMemoryCandidates,
  parseMemoryConflictFindings,
  renderAiPrompt,
  type MemoryKind,
} from "../src";

describe("B15 AI prompt registry pinning and output trust boundary", () => {
  test("[control:b15-prompt-pinning] pins prompt SHA-256 hashes, history monotonicity, render determinism, and strict parser rejections", () => {
    for (const id of AI_PROMPT_IDS) {
      const prompt = AI_PROMPT_REGISTRY[id];
      const recomputed = computeAiPromptSha256(prompt);
      expect(recomputed).toBe(prompt.sha256);

      const historyForId = AI_PROMPT_HISTORY.filter((h) => h.id === id);
      expect(historyForId.length).toBeGreaterThanOrEqual(1);
      const latest = historyForId[historyForId.length - 1];
      expect(latest).toEqual({
        id: prompt.id,
        version: prompt.version,
        sha256: prompt.sha256,
      });

      const mutated = {
        ...prompt,
        template: `${prompt.template}\nExtra unversioned line`,
      };
      expect(computeAiPromptSha256(mutated)).not.toBe(prompt.sha256);
    }

    const msgIdA = randomUUID();
    const msgIdB = randomUUID();
    const render1 = renderAiPrompt(MEMORY_EXTRACTION_PROMPT_V1, {
      scope: "conversation",
      maxCandidates: 10,
      messages: [
        {
          id: msgIdA,
          authorKind: "human",
          postedAt: "2026-12-15T10:00:00.000Z",
          text: "Always run backups",
        },
      ],
    });
    const render2 = renderAiPrompt(MEMORY_EXTRACTION_PROMPT_V1, {
      messages: [
        {
          text: "Always run backups",
          postedAt: "2026-12-15T10:00:00.000Z",
          authorKind: "human",
          id: msgIdA,
        },
      ],
      maxCandidates: 10,
      scope: "conversation",
    });
    expect(render1).toEqual(render2);
    expect(render1.system).toBe(MEMORY_EXTRACTION_PROMPT_V1.system);

    const allowed = new Set<string>([msgIdA, msgIdB]);
    const validCandidate = {
      kind: "instruction",
      content: {
        title: "Always run backups",
        summary: "Daily policy",
        body: "Always run backups at 02:00 UTC.",
        tags: ["Ops", "backup"],
        knowledgeDomains: ["Infra"],
      },
      sourceMessageIds: [msgIdA],
      confidence: 0.9,
    };

    const okParsed = parseMemoryCandidates(
      { candidates: [validCandidate] },
      allowed,
      10,
    );
    expect(okParsed.ok).toBe(true);
    if (okParsed.ok) {
      expect(okParsed.value[0]?.content.tags).toEqual(["backup", "ops"]);
      expect(okParsed.value[0]?.content.knowledgeDomains).toEqual(["infra"]);
    }

    expect(
      parseMemoryCandidates(
        {
          candidates: [{ ...validCandidate, sourceMessageIds: [randomUUID()] }],
        },
        allowed,
        10,
      ).ok,
    ).toBe(false);

    expect(
      parseMemoryCandidates(
        {
          candidates: [
            { ...validCandidate, sourceMessageIds: [msgIdA, msgIdA] },
          ],
        },
        allowed,
        10,
      ).ok,
    ).toBe(false);

    const twentyOneIds = Array.from({ length: 21 }, () => randomUUID());
    const allowed21 = new Set<string>(twentyOneIds);
    expect(
      parseMemoryCandidates(
        {
          candidates: [{ ...validCandidate, sourceMessageIds: twentyOneIds }],
        },
        allowed21,
        10,
      ).ok,
    ).toBe(false);

    expect(
      parseMemoryCandidates(
        {
          candidates: [
            {
              ...validCandidate,
              content: { ...validCandidate.content, tags: ["infra team"] },
            },
          ],
        },
        allowed,
        10,
      ).ok,
    ).toBe(false);

    expect(
      parseMemoryCandidates(
        {
          candidates: [
            {
              ...validCandidate,
              content: {
                ...validCandidate.content,
                tags: Array.from({ length: 17 }, (_, i) => `tag-${i}`),
              },
            },
          ],
        },
        allowed,
        10,
      ).ok,
    ).toBe(false);

    expect(
      parseMemoryCandidates(
        {
          candidates: [
            {
              ...validCandidate,
              content: {
                ...validCandidate.content,
                knowledgeDomains: Array.from(
                  { length: 9 },
                  (_, i) => `dom-${i}`,
                ),
              },
            },
          ],
        },
        allowed,
        10,
      ).ok,
    ).toBe(false);

    expect(
      parseMemoryCandidates(
        {
          candidates: [
            {
              ...validCandidate,
              content: { ...validCandidate.content, title: "   " },
            },
          ],
        },
        allowed,
        10,
      ).ok,
    ).toBe(false);

    expect(
      parseMemoryCandidates(
        {
          candidates: [
            {
              ...validCandidate,
              content: {
                ...validCandidate.content,
                summary: "s".repeat(MAX_AI_CANDIDATE_SUMMARY_CODE_POINTS + 1),
              },
            },
          ],
        },
        allowed,
        10,
      ).ok,
    ).toBe(false);

    expect(
      parseMemoryCandidates(
        { candidates: [validCandidate, validCandidate] },
        allowed,
        1,
      ).ok,
    ).toBe(false);

    const factMemId = randomUUID();
    const instrMemId = randomUUID();
    const candidateKinds: readonly MemoryKind[] = ["fact", "instruction"];
    const neighbourKindsById = new Map<string, MemoryKind>([
      [factMemId, "fact"],
      [instrMemId, "instruction"],
    ]);

    const okFindings = parseMemoryConflictFindings(
      {
        findings: [
          {
            candidateIndex: 0,
            memoryId: factMemId,
            verdict: "contradicts",
            confidence: 0.9,
          },
          {
            candidateIndex: 1,
            memoryId: instrMemId,
            verdict: "refines",
            confidence: 0.6,
          },
        ],
      },
      candidateKinds,
      neighbourKindsById,
    );
    expect(okFindings.ok).toBe(true);

    expect(
      parseMemoryConflictFindings(
        {
          findings: [
            {
              candidateIndex: 0,
              memoryId: instrMemId,
              verdict: "contradicts",
              confidence: 0.9,
            },
          ],
        },
        candidateKinds,
        neighbourKindsById,
      ).ok,
    ).toBe(false);

    expect(
      parseMemoryConflictFindings(
        {
          findings: [
            {
              candidateIndex: 0,
              memoryId: randomUUID(),
              verdict: "contradicts",
              confidence: 0.9,
            },
          ],
        },
        candidateKinds,
        neighbourKindsById,
      ).ok,
    ).toBe(false);

    const fiftyFindings = Array.from(
      { length: MAX_AI_CONFLICT_FINDINGS },
      () => ({
        candidateIndex: 0,
        memoryId: factMemId,
        verdict: "contradicts" as const,
        confidence: 0.9,
      }),
    );
    expect(
      parseMemoryConflictFindings(
        { findings: fiftyFindings },
        candidateKinds,
        neighbourKindsById,
      ).ok,
    ).toBe(true);

    expect(
      parseMemoryConflictFindings(
        {
          findings: [
            ...fiftyFindings,
            {
              candidateIndex: 0,
              memoryId: factMemId,
              verdict: "contradicts",
              confidence: 0.9,
            },
          ],
        },
        candidateKinds,
        neighbourKindsById,
      ).ok,
    ).toBe(false);

    const conflictRender = renderAiPrompt(MEMORY_CONFLICT_PROMPT_V1, {
      candidates: [],
      neighbours: [],
    });
    expect(conflictRender.prompt).toContain('"candidates":[]');
  });

  test("preserves literal dollar replacement patterns in rendered prompt JSON without amplification", () => {
    const parsedMsgId = parseMessageId(randomUUID());
    if (!parsedMsgId.ok) {
      throw new Error("expected valid UUID");
    }
    const msgId = parsedMsgId.value;
    const specialText = "Price is $$5; see $& and $` and $' and $1";
    const extractInput = {
      scope: "conversation" as const,
      maxCandidates: 10,
      messages: [
        {
          id: msgId,
          authorKind: "human" as const,
          postedAt: "2026-12-15T10:00:00.000Z",
          text: specialText,
        },
      ],
    };
    const extractRendered = renderAiPrompt(
      MEMORY_EXTRACTION_PROMPT_V1,
      extractInput,
    );
    const extractPrefix = MEMORY_EXTRACTION_PROMPT_V1.template.slice(
      0,
      MEMORY_EXTRACTION_PROMPT_V1.template.indexOf("{{inputJson}}"),
    );
    expect(extractRendered.prompt.startsWith(extractPrefix)).toBe(true);
    const embeddedExtractJson = extractRendered.prompt.slice(
      extractPrefix.length,
    );
    expect(embeddedExtractJson).toBe(canonicalJsonStringify(extractInput));
    expect(JSON.parse(embeddedExtractJson)).toEqual(extractInput);

    const repeatedBacktick = "$`".repeat(5_000);
    const largeInput = {
      scope: "conversation" as const,
      maxCandidates: 10,
      messages: [
        {
          id: msgId,
          authorKind: "human" as const,
          postedAt: "2026-12-15T10:00:00.000Z",
          text: repeatedBacktick,
        },
      ],
    };
    const largeRendered = renderAiPrompt(
      MEMORY_EXTRACTION_PROMPT_V1,
      largeInput,
    );
    const expectedLargeLength =
      MEMORY_EXTRACTION_PROMPT_V1.template.length -
      "{{inputJson}}".length +
      canonicalJsonStringify(largeInput).length;
    expect(largeRendered.prompt.length).toBe(expectedLargeLength);
    expect(
      JSON.parse(largeRendered.prompt.slice(extractPrefix.length)),
    ).toEqual(largeInput);

    const conflictInput = {
      candidates: [
        {
          kind: "fact" as const,
          content: {
            title: specialText,
            summary: null,
            body: repeatedBacktick,
            tags: [],
            knowledgeDomains: [],
          },
          sourceMessageIds: [msgId] as const,
          confidence: 0.9,
        },
      ],
      neighbours: [],
    };
    const conflictRendered = renderAiPrompt(
      MEMORY_CONFLICT_PROMPT_V1,
      conflictInput,
    );
    const conflictPrefix = MEMORY_CONFLICT_PROMPT_V1.template.slice(
      0,
      MEMORY_CONFLICT_PROMPT_V1.template.indexOf("{{inputJson}}"),
    );
    expect(conflictRendered.prompt.startsWith(conflictPrefix)).toBe(true);
    const embeddedConflictJson = conflictRendered.prompt.slice(
      conflictPrefix.length,
    );
    expect(embeddedConflictJson).toBe(canonicalJsonStringify(conflictInput));
    expect(JSON.parse(embeddedConflictJson)).toEqual(conflictInput);
  });
});
