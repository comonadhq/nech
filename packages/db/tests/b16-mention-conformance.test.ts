import { afterAll, describe, expect, test } from "bun:test";
import {
  inlineMentionTokens,
  PG_SPACE_CODE_POINTS,
  scanInlineMentions,
} from "@nech/contracts";
import postgres from "postgres";
import vectors from "../../contracts/tests/fixtures/inline-mention-vectors.v1.json";
import { ADMIN_URL } from "./test-env";

interface MentionCase {
  readonly name: string;
  readonly blocks: readonly unknown[];
  readonly limit: number;
}

function generatedCases(): readonly MentionCase[] {
  const fragments = [
    "```",
    "~~~ts",
    "\t",
    "    ",
    ">",
    "> ",
    "\n- ",
    "1. ",
    "`",
    "``",
    "\\",
    "\\\\",
    "[",
    "]",
    "(",
    ")",
    "](",
    "%",
    ".",
    "## ",
    "---",
    "https://host/",
    "HTTP://h",
    "<mailto:",
    "httpſ://",
    "<K",
    "ſ",
    "K",
    "\ufeff",
    "😀",
    "\r",
    "\n",
    "\r\n",
    "foo",
    " @bob",
    "@bob",
    "@Bob.",
    "@ALl",
    "@a-b",
    "@ca",
    "@carol",
    "@[nech:p:00000000-0000-0000-0000-000000000001]",
    ...vectors.pgSpaceCodePoints.map((cp) => String.fromCharCode(cp)),
  ];
  let seed = 0xb16;
  const next = (bound: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % bound;
  };
  return Array.from({ length: 2000 }, (_, i) => {
    const text =
      Array.from(
        { length: next(48) + 1 },
        () => fragments[next(fragments.length)],
      ).join("") + `@case${i}`;
    return { name: `seed-${i}`, blocks: [{ type: "text", text }], limit: 200 };
  });
}

function budgetCases(): readonly MentionCase[] {
  return ["x", "😀", "\r\n", "a\r", "你\u0301"].flatMap((prefix) =>
    Array.from({ length: 10 }, (_, i) => {
      const count = 65536 - i;
      const width = Array.from(prefix).length;
      return {
        name: `budget-${prefix}-${i}`,
        blocks: [
          { type: "file", text: "@ignored" },
          {
            type: "text",
            text:
              prefix.repeat(Math.floor(count / width)) +
              "x".repeat(count % width),
          },
          { type: "text", text: " @bo\r\n@cat" },
        ],
        limit: 50,
      };
    }),
  );
}

describe("[control:b16-mention-conformance] PostgreSQL and client mention tokens", () => {
  const sql = postgres(ADMIN_URL, { max: 1, prepare: false });
  afterAll(async () => {
    await sql.end();
  });

  test("probe every BMP character PostgreSQL text can represent", async () => {
    const rows = await sql`
      select cp from generate_series(1,65535) cp
      where case when cp between 55296 and 57343 then false else chr(cp) ~ $$\\s$$ end
      order by cp
    `;
    const spaces = rows.map((row) => row.cp);
    expect(spaces).toHaveLength(29);
    expect(spaces).toEqual(vectors.pgSpaceCodePoints);
    expect(PG_SPACE_CODE_POINTS).toEqual(spaces);
  });

  async function compare(cases: readonly MentionCase[]) {
    const rows = await sql`
      select (select coalesce(jsonb_agg(
        case when token_kind = 'id' then jsonb_build_object('kind',token_kind,'participantId',participant_id)
             else jsonb_build_object('kind',token_kind,'handle',handle) end order by ord
      ),'[]'::jsonb)
      from private.extract_inline_mention_tokens(item->'blocks',(item->>'limit')::int)) as tokens
      from jsonb_array_elements(${JSON.stringify(cases)}::text::jsonb) with ordinality as inputs(item,idx)
      order by idx
    `;
    expect(rows).toHaveLength(cases.length);
    for (const [i, vector] of cases.entries()) {
      expect(
        inlineMentionTokens(scanInlineMentions(vector.blocks), vector.limit),
        vector.name,
      ).toEqual(rows[i]?.tokens);
    }
  }
  test("all pinned vectors", () => compare(vectors.cases));
  test("2,000 seeded Markdown strings", async () => {
    const cases = generatedCases();
    expect(cases).toHaveLength(2000);
    await compare(cases);
  });
  test("50 raw multi-block budget boundaries", async () => {
    const cases = budgetCases();
    expect(cases).toHaveLength(50);
    await compare(cases);
  });
});
