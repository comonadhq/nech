import {
  findReportStart,
  isMarkClosed,
  readPlainName,
} from "../src/report-start";
import { describe, expect, test } from "bun:test";
import {
  buildProjectInstructions,
  DEFAULT_WORKSPACE_ORIGINS,
  parseRichMessageBlocks,
  readAgentReport,
  readReportTag,
  REPORT_TAGS,
  summarizeAgentReport,
  WORKFLOW_STATUS_TAGS,
} from "@nech/contracts";

function summarize(...texts: string[]) {
  return summarizeAgentReport({
    blocks: texts.map((text) => ({ type: "text", text })),
  });
}

function read(text: string) {
  return readAgentReport(
    parseRichMessageBlocks([
      {
        text,
        policy: {
          allowInternalWorkspaceLinks: false,
          workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
        },
      },
    ]),
  );
}

describe("agent report reader", () => {
  test("[control:b02-report-tag] reads each tag only as the first text of a Message", () => {
    for (const tag of WORKFLOW_STATUS_TAGS) {
      expect(summarize(`[${tag}] Ship it`)).toEqual({
        tag,
        stepName: null,
        title: "Ship it",
        nextAction: null,
        pullRequest: null,
      });
    }
    expect(summarize("**[DONE]** shipped").tag).toBe("DONE");
    expect(summarize("> [DONE] old text\n\nNot done").tag).toBeNull();
    expect(summarize("- [CI] green").tag).toBe("CI");
    expect(summarize("| [CI] green | b |\n|---|---|\n| 1 | 2 |").tag).toBe(
      "CI",
    );
    expect(summarize("Note [START] later").tag).toBeNull();
    expect(summarize("`[START]` later").tag).toBeNull();
    expect(summarize("[start] lower case").tag).toBeNull();
  });

  test("[control:b22-step-name] the tag STEP gives a step its own name of 20 characters at most", () => {
    const step = (text: string) => {
      const { tag, stepName, title } = summarize(text);
      return [tag, stepName, title];
    };
    expect(step("[STEP] Offers: two came in")).toEqual([
      "STEP",
      "Offers",
      "Offers: two came in",
    ]);
    expect(step("**[STEP]** Booked")).toEqual(["STEP", "Booked", "Booked"]);
    expect(step("[STEP] 予約: ホテル")[1]).toBe("予約");
    expect(step(`[STEP] ${"x".repeat(20)}: ok`)[1]).toBe("x".repeat(20));
    expect(step(`[STEP] ${"x".repeat(21)}: ok`)[1]).toBeNull();
    expect(step("[STEP] Meet at 10:30")[1]).toBe("Meet at 10:30");
    expect(step("[STEP]")[1]).toBeNull();
    expect(step("[PLAN] Offers: two came in")[1]).toBeNull();
  });

  test("[control:b22-short-way] each normal form of a report gives the same tag and name without the parser", () => {
    const names = [
      "Offers",
      "Offers: two came in",
      "PR #12: open",
      "Draft 80%: ready",
      "Who pays?",
      "Meet at 10:30",
      "Cost $20 & tax",
      '"Quoted" name',
      "**Booked**: yes",
      "`bun test` is green",
      "[the run](https://ci.example.com/1): green",
      "snake_case_name: ok",
      "予約：ホテル",
      "🎉 Shipped",
      "`a ** b`: ok",
      "`bun``test`",
      "https://nech.ai/x: read",
      "— Offers",
      "x".repeat(21),
      "✈️ Flights: two",
      "Rome – hotel: two",
      "Don’t forget: two",
      "Q&A: two",
      "Offers ##",
      "**b**",
      "é--:: x",
      "Offers:",
      "Offers:: two",
    ];
    const rests = ["", "\nNext action: pay", "\n\n- **one**\n- `two`"];
    let checked = 0;
    for (const tag of ["START", "CI", "STEP"] as const)
      for (const name of names)
        for (const rest of rests)
          for (const lead of ["", "# ", "- ", "2. "])
            for (const mark of ["", "**", "*", "_", "~~"])
              for (const line of [
                `${mark}[${tag}]${mark} ${name}`,
                ...(mark === "" ? [] : [`${mark}[${tag}] ${name}${mark}`]),
              ]) {
                const text = `${lead}${line}${rest}`;
                const { tag: known, stepName } = summarize(text);
                expect([text, readReportTag(text)]).toEqual([
                  text,
                  { tag: known, stepName },
                ]);
                if (!line.endsWith(mark)) expect(known).toBe(tag);
                checked += 1;
              }
    expect(checked).toBeGreaterThan(4_000);
  });

  test("[control:b22-lost-tag] a report of a coding AI keeps its tag with code, a file name, a Windows line end or a very long link", () => {
    const link = `https://files.example.com/${"x".repeat(2_049)}`;
    expect(
      [
        "**[CI] `bun test` is green**",
        "**[PR] #143: `packages/ui` list parts**",
        "**[DONE] Renamed snake_case_name**",
        "[CI]\r\ngreen",
        "\n\n[CI] green",
        `[DONE] Report is ready: ${link}`,
        `**[DONE]** Report is ready: ${link}`,
      ].map((text) => [readReportTag(text).tag, summarize(text).tag]),
    ).toEqual([
      ["CI", "CI"],
      ["PR", "PR"],
      ["DONE", "DONE"],
      ["CI", "CI"],
      ["CI", "CI"],
      ["DONE", "DONE"],
      ["DONE", "DONE"],
    ]);
  });

  test("[control:b22-no-parser] a usual first line of a report needs no full parser, also in bold with code or a file name", () => {
    const needsParser = (text: string) => {
      const start = findReportStart(text);
      return start === null || !isMarkClosed(start);
    };
    expect(
      [
        "[CI] `bun test` is green",
        "**[CI]** `bun test` is green",
        "**[CI] Tests are green**",
        "**[CI] `bun test` is green**",
        "**[PR] #143: `packages/ui` and `apps/app`**",
        "**[DONE] Renamed snake_case_name**",
        "_[STEP] Offers: `two` came in_",
        "**[CI] `a ** b` is green**",
      ].filter(needsParser),
    ).toEqual([]);
    expect(
      [
        "**[CI] an open ` mark**",
        "**[CI] *two* marks**",
        "**[CI] no end",
        "**[CI] https://nech.ai/x**.",
        "**[CI] `a``b` is green**",
      ].filter(needsParser),
    ).toHaveLength(5);
  });

  test("[control:b22-usual-name] the name of a step needs no full parser with an emoji, a dash, an apostrophe or an ampersand", () => {
    const plainName = (text: string) => {
      const start = findReportStart(text);
      return start === null ? null : readPlainName(start);
    };
    const names = [
      "✈️ Flights",
      "Rome – hotel",
      "Don’t forget",
      "Q&A",
      "20 °C",
    ];
    for (const name of names)
      expect([
        plainName(`[STEP] ${name}: two`),
        plainName(`**[STEP]** ${name}`),
        plainName(`**[STEP] ${name}**: two`),
      ]).toEqual([name, name, name]);
    expect(
      ["a **b**", "A&amp;B", "@bob", "[x](https://nech.ai)", "Offers #"].map(
        (name) => plainName(`[STEP] ${name}`),
      ),
    ).toEqual([null, null, null, null, null]);
  });

  test("[control:b22-unusual-start] a tag after a tab, in a table or in a very long bold line is the same as in the parser", () => {
    const long = `**[DONE] ${"word ".repeat(80)}ends**`;
    const cut = Array.from(long).slice(0, 300).join("");
    expect(summarize(long).tag).toBe("DONE");
    expect(readReportTag(cut)).toEqual({ tag: "DONE", stepName: null });
    for (const text of [
      "\t[DONE] ok",
      "    [DONE] ok",
      "-\t[DONE] ok",
      "- - [DONE] ok",
      "\u00A0[DONE] ok",
      "\uFEFF[DONE] ok",
      "| [DONE] | ok |\n|---|---|",
      "```\n[DONE] ok\n```",
      "**[DONE] no end",
    ])
      expect([text, readReportTag(text).tag]).toEqual([
        text,
        summarize(text).tag,
      ]);
    expect(readReportTag("\t[DONE] ok").tag).toBe("DONE");
  });

  test("[control:b22-no-false-tag] no text gets a tag that the parser does not see", () => {
    const pieces = [
      ...REPORT_TAGS.map((tag) => `[${tag}]`),
      "Offers",
      ": two",
      " ",
      " ",
      "\n",
      "\n\n",
      "**",
      "*",
      "_",
      "`",
      "~~",
      "~",
      `https://nech.ai/${"y".repeat(2_049)}`,
      "- ",
      "> ",
      "# ",
      "    ",
      "| a | b |\n|---|---|",
      "```",
      "\\",
      "(https://nech.ai)",
      "https://nech.ai",
      "&amp;",
      "`a ** b`",
      "`a ** b`",
      "_x",
      "snake_case",
      "x",
      "1. ",
      "<b>",
    ];
    let seed = 11;
    const pick = () => {
      seed = (seed * 48_271) % 2_147_483_647;
      return pieces[seed % pieces.length] ?? "";
    };
    const wrong: string[] = [];
    let tagged = 0;
    for (let run = 0; run < 20_000; run += 1) {
      const tag = REPORT_TAGS[run % REPORT_TAGS.length] ?? "";
      const start =
        [`[${tag}] `, `**[${tag}]** `, `# [${tag}] `, `- [${tag}] `][run % 7] ??
        [`_[${tag}] `, `**[${tag}] `, ""][run % 3] ??
        "";
      const text = start + Array.from({ length: 2 + (run % 5) }, pick).join("");
      const read = readReportTag(text);
      if (read.tag === null) continue;
      tagged += 1;
      const { tag: known, stepName } = summarize(text);
      if (known !== read.tag || stepName !== read.stepName) wrong.push(text);
    }
    expect(wrong).toEqual([]);
    expect(tagged).toBeGreaterThan(10_000);
  });

  test("[control:b22-step-label] the name of a step can always be seen, and it never names a person wrongly", () => {
    const name = (text: string) => readReportTag(text).stepName;
    expect(name("[STEP]\nOffers")).toBe("Offers");
    expect(name("[STEP] —\n\nOffers")).toBe("Offers");
    expect(name("[STEP]\nRisk: low")).toBeNull();
    for (const hidden of ["\u2060", "\u200B", "\u3164", "\u2800", "\uFE0F"])
      expect([
        name(`[STEP] ${hidden}`),
        summarize(`[STEP] ${hidden}`).stepName,
      ]).toEqual([null, null]);
    expect(
      name("[STEP] @[nech:p:70c4c489-8978-49eb-9ca0-a699c96aeeb4] checks"),
    ).toBeNull();
    expect(
      name("[STEP] Ask nech:p:70c4c489-8978-49eb-9ca0-a699c96aeeb4"),
    ).toBeNull();
    const mention = "@[nech:p:70c4c489-8978-49eb-9ca0-a699c96aeeb4]";
    for (const [text, expected] of [
      ["[STEP] @alice to pick: A or B", null],
      [`[STEP] ${mention} picks: A`, null],
      [`[STEP] Offers: ${mention} picks one`, "Offers"],
      ["[STEP] Offers: ask @alice", "Offers"],
      ["[STEP] Mail to a@b.example: sent", "Mail to a@b.example"],
    ] as const)
      expect([text, name(text), summarize(text).stepName]).toEqual([
        text,
        expected,
        expected,
      ]);
  });

  test("[control:b02-report-title] takes the title from the line of the tag, and else from the next line without a label", () => {
    expect(
      summarize("[START] Expand content: add /terms\nRisk: low").title,
    ).toBe("Expand content: add /terms");
    expect(summarize("[CI]\nAll checks passed").title).toBe(
      "All checks passed",
    );
    expect(summarize("[PLAN]\nRisk: low\nmore text").title).toBe(
      "Risk: low more text",
    );
    expect(summarize("[PLAN]", "Second block").title).toBe("Second block");
    expect(
      Array.from(summarize("[PLAN] " + "x".repeat(500)).title),
    ).toHaveLength(160);
  });

  test("[control:b02-report-labels] splits a report into facts, next action and pull request", () => {
    const report = read(
      [
        "[START] Rich messages",
        "PR: https://github.com/acme/shop/pull/62 (commit `5bb7d8d4`)",
        "Evidence: 12 tests pass",
        "and one more line",
        "**Not checked:** a real phone",
        "Next action: wait for `web-e2e`",
        "",
        "A last remark.",
      ].join("\n"),
    );
    expect(report.facts.map(({ label }) => label)).toEqual([
      "PR",
      "Evidence",
      "Not checked",
    ]);
    expect(report.facts[1]?.blocks).toEqual([
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "12 tests pass" },
          { kind: "text", text: "\n" },
          { kind: "text", text: "and one more line" },
        ],
      },
    ]);
    expect(report.nextAction).toEqual({
      label: "Next action",
      blocks: [
        {
          kind: "paragraph",
          children: [
            { kind: "text", text: "wait for " },
            { kind: "code", text: "web-e2e" },
          ],
        },
      ],
    });
    expect(report.pullRequest).toEqual({
      href: "https://github.com/acme/shop/pull/62",
      label: "github.com/acme/shop#62",
    });
    expect(report.lead).toEqual([
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "A last remark." }],
      },
    ]);
  });

  test("[control:b02-report-label-list] reads labels in a list, and a list below a label", () => {
    const labelled = read(
      "[CI] Green\n\n- **Evidence**: all pass\n- Next step: merge",
    );
    expect(labelled.facts.map(({ label }) => label)).toEqual(["Evidence"]);
    expect(labelled.nextAction?.label).toBe("Next step");
    const below = read("[CI] Green\n\nRisk:\n\n- one\n- two");
    expect(below.facts).toHaveLength(1);
    expect(below.facts[0]?.blocks.map(({ kind }) => kind)).toEqual(["list"]);
  });

  test("[control:b02-report-no-label] leaves text without labels whole, and never reads an address or a time as a label", () => {
    const report = read(
      "[CI] Done\nSee https://acme.test/x\nat 12:30 we shipped\nplease wait: soon",
    );
    expect(report.facts).toEqual([]);
    expect(report.nextAction).toBeNull();
    expect(report.lead).toHaveLength(1);
  });

  test("[control:b02-report-mentions] shows the handle of a mentioned person and never the raw ID", () => {
    const id = "70c4c489-8978-49eb-9ca0-a699c96aeeb4";
    expect(
      summarizeAgentReport({
        blocks: [
          {
            type: "text",
            text: `[QUESTION] Ask\nNext action: @[nech:p:${id}] decides`,
          },
        ],
        mentions: [
          { participantId: id, displayName: "Alice", handle: "alice" },
        ],
      }).nextAction,
    ).toBe("@alice decides");
  });

  test("[control:b02-mention-rule] every project file tells an agent to mention the person who must act", () => {
    for (const target of [
      "claude-md",
      "agents-md",
      "gemini-md",
      "cursor-mdc",
    ] as const) {
      const text = buildProjectInstructions({
        target,
        workspaceSlug: "acme",
        workspaceId: "workspace-1",
        channelSlug: "launch",
      });
      expect(text).toContain(
        "When a task waits for a person, mention that person in messages_send",
      );
      for (const tag of WORKFLOW_STATUS_TAGS)
        expect(text).toContain(`[${tag}]`);
    }
  });

  test("[control:b02-report-linear] reads a Message of the maximum size in linear time", () => {
    const lines = "A\n".repeat(7_990);
    const startedAt = performance.now();
    const summary = summarize(
      `[START] Big\n${lines}`,
      ...Array.from({ length: 63 }, () => lines),
      "Next action: stop",
    );
    expect(performance.now() - startedAt).toBeLessThan(8_000);
    expect(summary).toMatchObject({ title: "Big", nextAction: "stop" });
  }, 30_000);

  test("[control:b02-report-fact-ends] a heading without a label ends the fact, so a later list is not the next action", () => {
    const report = summarize(
      "[PR] Ready\n\nNext action: @bob merges\n\nWhat I did not do\n\n- delete the table",
    );
    expect(report.nextAction).toBe("@bob merges");
    expect(
      read(
        "[PR] Ready\n\nRisk: low\n\n## Changes\n\n- removed the cache",
      ).lead.map(({ kind }) => kind),
    ).toEqual(["paragraph", "list"]);
  });

  test("[control:b02-report-pull-request] the label PR wins over a pull request that the text only names", () => {
    expect(
      summarize(
        "[REVIEW] Same defect as https://github.com/a/b/pull/80\nPR: https://github.com/a/b/pull/89",
      ).pullRequest?.label,
    ).toBe("github.com/a/b#89");
  });

  test("[control:b02-report-next-forms] a next action in a code block, a quote or a table stays a next action", () => {
    for (const [form, expected] of [
      ["```\ngh pr merge 12\n```", "gh pr merge 12"],
      ["> approve it", "approve it"],
      ["\n| Who | What |\n|---|---|\n| Bob | merge |", "Who What Bob merge"],
    ])
      expect(
        summarize(`[BLOCKED] Need key\nNext action:\n${form}`).nextAction,
      ).toBe(expected ?? "");
  });

  test("[control:b02-report-invisible] invisible and reversing characters never reach a title or a next action", () => {
    expect(summarize("[START] \u200B\nReal title").title).toBe("Real title");
    expect(summarize("[START] \u200B").title).toBe("Task without a title");
    expect(
      summarize("[START] Pay \u202Eevil\u202C now\nNext action: a\u202Eb"),
    ).toMatchObject({ title: "Pay evil now", nextAction: "ab" });
  });

  test("[control:b02-report-mixed-list] one item without a label, or with the tag, keeps the labels of the other items", () => {
    expect(
      summarize("- [CI] green\n- Evidence: x\n- Next action: merge"),
    ).toMatchObject({ tag: "CI", title: "green", nextAction: "merge" });
    const mixed = read(
      "[CI] g\n\n- Evidence: x\n- plain\n- Next action: merge",
    );
    expect(mixed.facts.map(({ label }) => label)).toEqual(["Evidence"]);
    expect(mixed.nextAction).not.toBeNull();
    expect(mixed.lead).toHaveLength(1);
  });

  test("[control:b02-report-title-link] the line of the tag keeps its link", () => {
    expect(
      read(
        "[DONE] Released [notes](https://x.test/notes)\nEvidence: ok",
      ).titleLine.map(({ kind }) => kind),
    ).toEqual(["text", "external_link"]);
  });

  test("[control:b02-report-list-value] a list below a label stays whole, also when one item looks like a label", () => {
    expect(
      summarize(
        "[PR] Ready\nNext action:\n- Wait for CI\n- Merge\n- Note: use squash",
      ).nextAction,
    ).toBe("Wait for CI Merge Note: use squash");
  });
});
