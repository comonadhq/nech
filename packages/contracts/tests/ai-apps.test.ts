import { expect, test } from "bun:test";
import {
  AI_APP_SLUGS,
  AI_SETUP_FAILURES,
  describeAppSetupFailure,
  listAiApps,
  type AiApp,
  type AiAppSources,
} from "../src";

const MCP_URL = "https://api.nech.ai/mcp";
const APPS = listAiApps(MCP_URL);

function wordsOf(app: AiApp): string {
  const texts = app.connects
    ? [
        app.device,
        app.plan,
        app.open.label,
        app.byItself.plan,
        ...[...app.steps, ...app.byItself.steps].map(({ text }) => text),
        ...(["nothing_yet", "tools_missing"] as const).flatMap((id) =>
          Object.values(describeAppSetupFailure(id, app.name)),
        ),
      ]
    : [app.headline, app.reason, app.otherWay];
  return texts.join(" ").replace(/“[^”]*”/g, "");
}

test("[control:apps-one-record] each app and each timer has a page of its vendor and a day", () => {
  expect(APPS.map(({ slug }) => slug)).toEqual([...AI_APP_SLUGS]);
  const sources = APPS.flatMap((app): readonly AiAppSources[] =>
    app.connects ? [app, app.byItself] : [app],
  );
  expect(sources).toHaveLength(12);
  for (const { pages, checkedOn } of sources) {
    expect(checkedOn).toMatch(/^2\d{3}-\d{2}-\d{2}$/);
    expect(pages.length).toBeGreaterThanOrEqual(1);
    for (const { url } of pages) {
      expect(new URL(url).protocol).toBe("https:");
    }
  }
});

test("[control:apps-own-help] an app that waits gets a next step with its own name, and no prompt that it never had", () => {
  expect(describeAppSetupFailure("tools_missing", "Claude")).toEqual({
    title: "Claude is connected and waits for your sentence",
    nextStep:
      "Start a new chat in Claude and send the sentence of the last step. If you did this already, send it one more time.",
  });
  expect(describeAppSetupFailure("sign_in_stopped", "Claude")).toEqual(
    AI_SETUP_FAILURES.sign_in_stopped,
  );
});

test("[control:apps-plain-words] a word of software stands only in the exact name of a button", () => {
  for (const app of APPS) {
    expect(wordsOf(app), app.slug).not.toMatch(
      /\b(?:MCP|OAuth|server|endpoint|URL|API|token|plugin(?!\s+Nech)|connector|transport)\b/i,
    );
  }
});

test("[control:apps-address] each app that connects gives the address one time or fills it in", () => {
  for (const app of APPS) {
    if (!app.connects) continue;
    const places = [
      app.open.url.includes(encodeURIComponent(MCP_URL)),
      app.steps.some((step) => step.kind === "address"),
      app.steps.some(
        (step) => step.kind === "say" && step.sentence.includes(MCP_URL),
      ),
    ];
    expect(places.some(Boolean), app.slug).toBe(true);
  }
});

test("[control:apps-check-rule] the check answers the own AIs, lets Nech hold an answer for somebody else, and shows each other question", () => {
  for (const app of APPS) {
    if (!app.connects) continue;
    const sentences = app.byItself.steps.flatMap((step) =>
      step.kind === "say" ? [step.sentence] : [],
    );
    expect(sentences[0]).not.toContain("Nothing new");
    for (const phrase of [
      "silent",
      "inbox_wait",
      "messages_react",
      "expectedLatestMessageId",
      "Never resend",
    ])
      expect(sentences[0]).toContain(phrase);
    expect(sentences, app.slug).toEqual([
      expect.stringMatching(/^Each (?:hour|day), do this: Look into Nech now /),
    ]);
    expect(sentences[0], app.slug).toContain(
      "A question from me or from another AI of mine, in a chat that nobody else can read: answer it by yourself",
    );
    expect(sentences[0], app.slug).toContain(
      "A question from somebody else that you can answer: answer it with the source too. Nech holds this answer until I say yes there.",
    );
    expect(sentences[0], app.slug).toContain(
      "Each other question: write nothing in Nech, also when you do not know.",
    );
  }
});
