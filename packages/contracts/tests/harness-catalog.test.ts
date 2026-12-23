import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AGENT_HARNESS_CATALOG,
  AGENT_HARNESS_SLUGS,
  AGENT_PRESET_SLUGS,
  HARNESS_ICON_IDS,
  MAX_MCP_CLIENT_INFO_LENGTH,
  MAX_SENDER_HARNESS_CODE_POINTS,
  SITE_ICON_IDS,
  getAgentHarness,
  isAgentHarnessSlug,
  isHarnessIconId,
  isSiteIconId,
  normalizeSenderHarness,
  resolveAgentHarness,
  resolveHarnessIconId,
  resolveLinkIconId,
  resolveMcpClientInfoHarness,
} from "../src";

const HARNESS_CATALOG_SOURCE_PATH = resolve(
  import.meta.dir,
  "..",
  "src",
  "harness-catalog.ts",
);
const PROVIDER_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

describe("Step 1 Harness Catalog and Sender Harness normalization", () => {
  test("[control:sh-norm-catalog] [control:sender-harness-catalog] exports 93 Effect-free catalog entries with valid provider slugs, unique lookup keys, and idempotent normalization", () => {
    expect(AGENT_HARNESS_CATALOG).toHaveLength(93);
    expect(AGENT_HARNESS_SLUGS).toHaveLength(93);

    const source = readFileSync(HARNESS_CATALOG_SOURCE_PATH, "utf8");
    expect(source).not.toMatch(/from\s+["'](?:effect|@effect\/)/);
    expect(source).not.toMatch(/require\s*\(\s*["'](?:effect|@effect\/)/);

    const seenSlugs = new Set<string>();
    const seenKeys = new Map<string, string>();
    const normalizeKey = (raw: string): string =>
      raw
        .trim()
        .toLowerCase()
        .replace(/[\s_-]+/g, "-");

    for (const entry of AGENT_HARNESS_CATALOG) {
      expect(PROVIDER_SLUG_PATTERN.test(entry.slug)).toBe(true);
      expect(seenSlugs.has(entry.slug)).toBe(false);
      seenSlugs.add(entry.slug);
      expect(isAgentHarnessSlug(entry.slug)).toBe(true);
      expect(getAgentHarness(entry.slug)).toBe(entry);
      expect(isHarnessIconId(entry.iconId)).toBe(true);
      expect(HARNESS_ICON_IDS).toContain(entry.iconId);

      const normalized = normalizeSenderHarness(entry.displayName);
      expect(normalized).toEqual({ ok: true, value: entry.displayName });
      if (normalized.ok) {
        expect(normalizeSenderHarness(normalized.value)).toEqual(normalized);
        expect([...normalized.value].length).toBeLessThanOrEqual(
          MAX_SENDER_HARNESS_CODE_POINTS,
        );
      }

      for (const candidate of [
        entry.slug,
        entry.displayName,
        ...entry.aliases,
      ]) {
        const key = normalizeKey(candidate);
        const existing = seenKeys.get(key);
        expect(existing === undefined || existing === entry.slug).toBe(true);
        seenKeys.set(key, entry.slug);

        expect(resolveAgentHarness(candidate)).toBe(entry);
        expect(normalizeSenderHarness(candidate)).toEqual({
          ok: true,
          value: entry.displayName,
        });
        expect(resolveHarnessIconId(candidate)).toBe(entry.iconId);
      }
    }

    for (const presetSlug of AGENT_PRESET_SLUGS) {
      const entry = getAgentHarness(presetSlug);
      expect(entry).toBeDefined();
      expect(entry?.presetSlug).toBe(presetSlug);
    }
  });

  test("[control:sh-norm-aliases] canonicalizes ACP Registry, CoCode, and market aliases while preserving custom labels", () => {
    expect(normalizeSenderHarness("  claude-code  ")).toEqual({
      ok: true,
      value: "Claude Code",
    });
    expect(normalizeSenderHarness("CLAUDE_CODE")).toEqual({
      ok: true,
      value: "Claude Code",
    });
    expect(normalizeSenderHarness("antigravity-acp")).toEqual({
      ok: true,
      value: "Google Antigravity",
    });
    expect(normalizeSenderHarness("codex-acp")).toEqual({
      ok: true,
      value: "Codex",
    });
    expect(normalizeSenderHarness("github-copilot-cli")).toEqual({
      ok: true,
      value: "GitHub Copilot",
    });
    expect(normalizeSenderHarness("opencode-v2")).toEqual({
      ok: true,
      value: "OpenCode",
    });
    expect(normalizeSenderHarness("pi-acp")).toEqual({
      ok: true,
      value: "Pi",
    });
    expect(normalizeSenderHarness("openclaw")).toEqual({
      ok: true,
      value: "OpenClaw",
    });
    expect(normalizeSenderHarness("t3code")).toEqual({
      ok: true,
      value: "T3 Code",
    });
    expect(resolveHarnessIconId("t3 code")).toBe("t3-code");
    expect(normalizeSenderHarness("Self-made")).toEqual({
      ok: true,
      value: "Custom",
    });
    expect(normalizeSenderHarness("  My\u00A0Custom\u2003Runner v2  ")).toEqual(
      {
        ok: true,
        value: "My Custom Runner v2",
      },
    );
    expect(resolveAgentHarness("My Custom Runner v2")).toBeUndefined();
    expect(resolveHarnessIconId("My Custom Runner v2")).toBeNull();
  });

  test("[control:sh-norm-hygiene] rejects blank, over-length, variation-selector-only, control, bidi, and separator characters", () => {
    const exactMax = "a".repeat(MAX_SENDER_HARNESS_CODE_POINTS);
    expect(normalizeSenderHarness(exactMax)).toEqual({
      ok: true,
      value: exactMax,
    });
    expect(normalizeSenderHarness("🚀".repeat(40))).toEqual({
      ok: true,
      value: "🚀".repeat(40),
    });
    expect(normalizeSenderHarness("\u2699\uFE0F")).toEqual({
      ok: true,
      value: "\u2699\uFE0F",
    });

    const rejectedCases: ReadonlyArray<readonly [string, string]> = [
      ["empty", ""],
      ["spaces only", "   \u00A0\u2003  "],
      ["variation selectors only", "\uFE0F\uFE0E"],
      ["variation selector VS1", "\uFE00"],
      ["variation selector VS14", "\uFE0D"],
      ["Mongolian variation selector", "\u180B"],
      ["Mongolian vowel separator", "\u180E"],
      ["variation selector supplement start", "\u{E0100}"],
      ["variation selector supplement end", "\u{E01EF}"],
      ["soft hyphen only", "\u00AD"],
      ["word joiner only", "\u2060"],
      ["braille blank only", "\u2800"],
      ["hangul filler only", "\u3164"],
      ["over max code points", "a".repeat(MAX_SENDER_HARNESS_CODE_POINTS + 1)],
      ["over max astral code points", "🚀".repeat(41)],
      ["C0 NUL", "Codex\u0000"],
      ["C0 tab", "Claude\tCode"],
      ["C0 newline", "Claude\nCode"],
      ["DEL", "Codex\u007F"],
      ["C1 control", "Codex\u0085"],
      ["Arabic letter mark", "Codex\u061C"],
      ["ZWSP", "Claude\u200BCode"],
      ["ZWJ", "Claude\u200DCode"],
      ["RLM", "Claude\u200FCode"],
      ["line separator", "Claude\u2028Code"],
      ["paragraph separator", "Claude\u2029Code"],
      ["RLO bidi override", "Claude\u202ECode"],
      ["LRI bidi isolate", "Claude\u2066Code"],
      ["PDI bidi isolate", "Claude\u2069Code"],
      ["BOM", "\uFEFFCodex"],
      ["lone high surrogate", "\uD800"],
      ["lone low surrogate", "Codex\uDC00"],
      ["reversed surrogate pair", "\uDC00\uD800"],
    ];

    for (const [label, input] of rejectedCases) {
      const result = normalizeSenderHarness(input);
      expect(result.ok, label).toBe(false);
    }

    const invisiblePropertyRe =
      /^(?:\p{Default_Ignorable_Code_Point}|\p{Format})$/u;
    for (let cp = 0; cp <= 0x10ffff; cp += 1) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const ch = String.fromCodePoint(cp);
      if (invisiblePropertyRe.test(ch)) {
        expect(
          normalizeSenderHarness(ch).ok,
          `U+${cp.toString(16).toUpperCase()}`,
        ).toBe(false);
      }
    }
  });

  test("[control:sh-link-icon-resolver] maps harness and dev site domains to bundled icons and falls back to globe or mail", () => {
    expect(SITE_ICON_IDS).toContain("globe");
    expect(SITE_ICON_IDS).toContain("mail");
    expect(isSiteIconId("resend")).toBe(true);
    expect(isSiteIconId("unknown-site")).toBe(false);

    expect(resolveLinkIconId("https://t3.codes/")).toBe("t3-code");
    expect(resolveLinkIconId("https://docs.cohere.com/v2/chat")).toBe("cohere");
    expect(resolveLinkIconId("https://resend.com/docs")).toBe("resend");
    expect(resolveLinkIconId("https://github.com/comonadhq/nech")).toBe(
      "github",
    );
    expect(resolveLinkIconId("https://claude.ai/chat")).toBe("claude");
    expect(resolveLinkIconId("https://antigravity.google/")).toBe(
      "antigravity",
    );
    expect(resolveLinkIconId("https://unknown.example.org/")).toBe("globe");
    expect(resolveLinkIconId("https://constructor/test")).toBe("globe");
    expect(resolveLinkIconId("https://__proto__/test")).toBe("globe");
    expect(resolveLinkIconId("https://toString/test")).toBe("globe");
    expect(resolveLinkIconId("mailto:ops@example.org")).toBe("mail");
    expect(resolveLinkIconId("not a url")).toBe("globe");
  });

  test("[control:ce-mcp-clientinfo] resolves MCP initialize clientInfo with name-over-title precedence, hygiene checks, and custom exclusion", () => {
    expect(resolveMcpClientInfoHarness({ name: "claude-code" })).toBe(
      "Claude Code",
    );
    expect(resolveMcpClientInfoHarness({ name: "claude-code-cli" })).toBe(
      "Claude Code",
    );
    expect(resolveMcpClientInfoHarness({ name: "codex-mcp-client" })).toBe(
      "Codex",
    );
    expect(resolveMcpClientInfoHarness({ name: "cursor-vscode" })).toBe(
      "Cursor",
    );
    expect(
      resolveMcpClientInfoHarness({
        name: "custom-client",
        title: "Claude Code",
      }),
    ).toBe("Claude Code");
    expect(
      resolveMcpClientInfoHarness({ name: "custom", title: "Claude Code" }),
    ).toBe("Claude Code");
    expect(
      resolveMcpClientInfoHarness({ name: "claude-code", title: "Codex" }),
    ).toBe("Claude Code");
    expect(
      resolveMcpClientInfoHarness({
        name: "\u202eclaude-code",
        title: "Claude Code",
      }),
    ).toBe("Claude Code");
    expect(
      resolveMcpClientInfoHarness({ name: "custom", title: "self-made" }),
    ).toBeUndefined();
    const paddedAtLimit = `${" ".repeat(MAX_MCP_CLIENT_INFO_LENGTH - "Claude Code".length)}Claude Code`;
    expect([...paddedAtLimit].length).toBe(MAX_MCP_CLIENT_INFO_LENGTH);
    expect(resolveMcpClientInfoHarness({ name: paddedAtLimit })).toBe(
      "Claude Code",
    );
    const paddedOverLimit = ` ${paddedAtLimit}`;
    expect(
      resolveMcpClientInfoHarness({
        name: paddedOverLimit,
        title: "   ",
      }),
    ).toBeUndefined();
    expect(resolveMcpClientInfoHarness(null)).toBeUndefined();
    expect(resolveMcpClientInfoHarness(undefined)).toBeUndefined();
  });
});
