import { expect, test } from "bun:test";
import { DEFAULT_INTEGRATION_CONFIG } from "@nech/contracts";
import {
  botInstructions,
  builderHref,
  listReadChats,
  profileClient,
} from "../src/lib/ai-pane-integrations-model";
import { defaultAction } from "../src/lib/integration-builder-model";
import { sanitizeReturnUrl } from "../src/lib/return-url";
import {
  chat,
  dm,
  hidden,
  offers,
  orders,
  profile,
  view,
} from "./support/ai-integration-scene";

test("[control:ai-project-visibility] only shared channels have instructions and private names never enter the model from oversight", () => {
  const audit = chat(
    { ...orders, conversationId: "news", slug: "news" },
    "agent_owner",
  );
  const archived = {
    ...orders,
    conversationId: "archive",
    slug: "archive",
    archivedAt: "2026-12-01T12:00:00Z",
  };
  const result = listReadChats(
    [
      chat(orders),
      dm,
      hidden,
      chat(offers),
      audit,
      chat(archived),
      {
        ...dm,
        kind: "group_dm",
        conversationId: "group",
        accessScope: "agent_owner",
      },
    ],
    profile.participantId,
    "office",
    (p) => p.displayName,
    [
      orders,
      offers,
      archived,
      { ...offers, slug: "payroll", conversationId: "payroll" },
    ],
  );
  expect(result.hiddenCount).toBe(1);
  expect(JSON.stringify(result)).not.toContain("payroll");
  expect(result.projects).toEqual([orders, offers]);
  expect(result.channels.map((c) => [c.label, c.badge, c.setup])).toEqual([
    [
      "#orders",
      "v3",
      `/w/office/channels/orders?view=instructions&ai=${profile.participantId}`,
    ],
    [
      "#offers",
      "Unset",
      `/w/office/channels/offers?view=instructions&ai=${profile.participantId}`,
    ],
    ["#news", null, null],
    ["#archive", "v3", null],
  ]);
  expect(result.channels[2]?.href).toBe("/w/office/communications/news");
  expect(result.direct).toEqual([
    { id: "direct", label: "Bob", href: "/w/office/dm/direct" },
    { id: "group", label: "Bob", href: "/w/office/communications/group" },
  ]);
});

test("only shared channel IDs with recorded state enter the initial project selection", () => {
  const result = listReadChats(
    [chat(orders), chat({ ...offers, archivedAt: "2026-12-01T00:00:00Z" })],
    "ai",
    "office",
    (p) => p.displayName,
    [offers],
  );
  expect(result.channels[0]?.badge).toBeNull();
  expect(result.projects).toEqual([]);
});

test("[control:ai-builder-address] sign in preserves valid AI and creation links and drops unrelated or invalid choices", () => {
  const url = builderHref("office", "offers", profile.participantId);
  expect(sanitizeReturnUrl(url)).toBe(url);
  const plain = builderHref("office", "offers");
  expect(sanitizeReturnUrl(plain + "&ai=codex")).toBe(plain);
  expect(sanitizeReturnUrl(url + "&ai=" + profile.participantId)).toBe(plain);
  expect(
    sanitizeReturnUrl("/w/office/channels/offers?ai=" + profile.participantId),
  ).toBe("/w/office/channels/offers");
  const create = "/w/office/connections?new=1&preset=claude-code";
  expect(sanitizeReturnUrl(create)).toBe(create);
  expect(sanitizeReturnUrl("/w/office/connections?new=2&preset=unknown")).toBe(
    "/w/office/connections",
  );
});

test("the AI profile selects a replacement prompt for hosted apps and a file for coding tools", () => {
  const action = (primaryProvider: string | null) =>
    defaultAction(profileClient({ ...profile, primaryProvider }).preset);
  for (const provider of ["claude", "muse", "chatgpt", "grok"])
    expect(action(provider)).toBe("bot");
  for (const provider of [
    "claude-code",
    "codex",
    "cursor",
    "gemini-cli",
    "cocode",
    "custom",
    null,
  ])
    expect(action(provider)).toBe("setup");
});

test("no bot prompt can expand to unspecified channels or exceed the limit", () => {
  const make = (name: string) =>
    botInstructions(name, DEFAULT_INTEGRATION_CONFIG, view.channels);
  expect(make("Travel").prompt).toContain('["#orders","#offers"]');
  expect(make("x".repeat(2000)).prompt).toBeNull();
  expect(
    botInstructions("Travel", DEFAULT_INTEGRATION_CONFIG, []).prompt,
  ).toBeNull();
});
