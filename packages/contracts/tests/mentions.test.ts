import { describe, expect, test } from "bun:test";
import {
  inlineMentionTokens,
  PG_SPACE_CODE_POINTS,
  scanInlineMentions,
} from "@nech/contracts";
import vectors from "./fixtures/inline-mention-vectors.v1.json";

describe("[control:b16-mention-vectors] SQL mention grammar and raw UTF-16 offsets", () => {
  test("the fixture pins the PostgreSQL space class", () => {
    expect(PG_SPACE_CODE_POINTS).toEqual(vectors.pgSpaceCodePoints);
    expect(vectors.cases.length).toBeGreaterThanOrEqual(80);
  });
  for (const vector of vectors.cases) {
    test(vector.name, () => {
      const scan = scanInlineMentions(vector.blocks);
      expect<readonly unknown[]>(
        inlineMentionTokens(scan, vector.limit),
      ).toEqual(vector.tokens);
      if (vector.spans !== undefined)
        expect<readonly unknown[]>(scan.spans).toEqual(vector.spans);
      for (const { blockIndex, start, end, token } of scan.spans) {
        const block = vector.blocks[blockIndex];
        if (
          typeof block !== "object" ||
          block === null ||
          !("text" in block) ||
          typeof block.text !== "string"
        )
          throw new Error(vector.name);
        expect(block.text.slice(start, end).toLowerCase()).toBe(
          token.kind === "id"
            ? `@[nech:p:${token.participantId}]`
            : `@${token.handle}`,
        );
      }
    });
  }
});
