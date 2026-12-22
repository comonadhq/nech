import { describe, expect, test } from "bun:test";
import * as contracts from "../src/index";
import {
  formatWorkspaceUrl,
  MAX_WORKSPACE_NAME_CODE_POINTS,
  MAX_WORKSPACE_SLUG_LENGTH,
  MIN_WORKSPACE_SLUG_LENGTH,
  parseWorkspaceNaming,
  slugifyWorkspaceName,
  WORKSPACE_SLUG_CANONICAL_PATTERN,
} from "../src/workspace-naming";

describe("workspace naming contract", () => {
  test("[control:workspace-blocked-names] rejects all four blocked categories while allowing Alex, Slack Migration, and Scunthorpe", () => {
    expect(parseWorkspaceNaming({ slug: "alex", name: "Alex" })).toEqual({
      ok: true,
      value: { slug: "alex", name: "Alex" },
    });
    expect(
      parseWorkspaceNaming({
        slug: "slack-migration",
        name: "Slack Migration",
      }),
    ).toEqual({
      ok: true,
      value: { slug: "slack-migration", name: "Slack Migration" },
    });
    expect(
      parseWorkspaceNaming({ slug: "scunthorpe", name: "Scunthorpe Essex" }),
    ).toEqual({
      ok: true,
      value: { slug: "scunthorpe", name: "Scunthorpe Essex" },
    });
    expect(parseWorkspaceNaming({ slug: "f-ag", name: "F AG" })).toEqual({
      ok: true,
      value: { slug: "f-ag", name: "F AG" },
    });
    expect(parseWorkspaceNaming({ slug: "c-lit", name: "C Lit" })).toEqual({
      ok: true,
      value: { slug: "c-lit", name: "C Lit" },
    });

    for (const systemSlug of [
      "api",
      "admin",
      "login",
      "onboarding",
      "connect",
      "guest",
      "oauth",
      "docs",
      "status",
      "well-known",
      "webhooks",
    ]) {
      expect(parseWorkspaceNaming({ slug: systemSlug })).toEqual({
        ok: false,
        rejection: "slug_blocked",
      });
    }

    expect(parseWorkspaceNaming({ name: "Support Desk" })).toEqual({
      ok: true,
      value: { name: "Support Desk" },
    });

    for (const impersonationSlug of [
      "nech",
      "nech-ai",
      "nech-support",
      "comonad",
      "official",
    ]) {
      expect(parseWorkspaceNaming({ slug: impersonationSlug })).toEqual({
        ok: false,
        rejection: "slug_blocked",
      });
    }

    for (const impersonationName of ["Nech", "Nech Support", "Comonad"]) {
      expect(parseWorkspaceNaming({ name: impersonationName })).toEqual({
        ok: false,
        rejection: "name_blocked",
      });
    }

    for (const brandSlug of [
      "slack",
      "google",
      "open-ai",
      "anthropic",
      "stripe",
    ]) {
      expect(parseWorkspaceNaming({ slug: brandSlug })).toEqual({
        ok: false,
        rejection: "slug_blocked",
      });
    }

    for (const brandName of ["Slack", "Open AI", "Google", "Anthropic"]) {
      expect(parseWorkspaceNaming({ name: brandName })).toEqual({
        ok: false,
        rejection: "name_blocked",
      });
    }

    for (const badSlug of ["fuck", "team-shit", "f-u-c-k"]) {
      expect(parseWorkspaceNaming({ slug: badSlug })).toEqual({
        ok: false,
        rejection: "slug_blocked",
      });
    }

    for (const badName of ["Fuck Corp", "Team Shit", "F U C K"]) {
      expect(parseWorkspaceNaming({ name: badName })).toEqual({
        ok: false,
        rejection: "name_blocked",
      });
    }
  });

  test("[control:workspace-naming-format] enforces canonical slug syntax, Unicode code points, control/bidi rejection, and emoji joins", () => {
    expect(MIN_WORKSPACE_SLUG_LENGTH).toBe(2);
    expect(MAX_WORKSPACE_SLUG_LENGTH).toBe(63);
    expect(MAX_WORKSPACE_NAME_CODE_POINTS).toBe(120);
    expect(WORKSPACE_SLUG_CANONICAL_PATTERN.test("alex")).toBe(true);

    expect(parseWorkspaceNaming({ slug: "  API-Create-1234  " })).toEqual({
      ok: true,
      value: { slug: "api-create-1234" },
    });

    for (const badSlug of [
      "a",
      "w",
      "a".repeat(64),
      "-alex",
      "alex-",
      "alex--team",
      "alex_team",
      "alex team",
      "alex\n",
    ]) {
      expect(parseWorkspaceNaming({ slug: badSlug })).toEqual({
        ok: false,
        rejection: "slug_format",
      });
    }

    const emoji61 = "🏡".repeat(61);
    const emoji120 = "🏡".repeat(120);
    const emoji121 = "🏡".repeat(121);
    const familyEmoji = "Team 👨‍👩‍👧‍👦";
    expect(parseWorkspaceNaming({ name: emoji61 })).toEqual({
      ok: true,
      value: { name: emoji61 },
    });
    expect(parseWorkspaceNaming({ name: emoji120 })).toEqual({
      ok: true,
      value: { name: emoji120 },
    });
    expect(parseWorkspaceNaming({ name: emoji121 })).toEqual({
      ok: false,
      rejection: "name_format",
    });
    expect(parseWorkspaceNaming({ name: familyEmoji })).toEqual({
      ok: true,
      value: { name: familyEmoji },
    });

    for (const badName of [
      "",
      "   ",
      "\u200D",
      " \u200D\uFE0F ",
      "Acme\u0007Corp",
      "Acme\nCorp",
      "Acme\u0000Corp",
      "Acme\u200BCorp",
      "Acme\u202ECorp",
      "Acme\uFEFFCorp",
    ]) {
      expect(parseWorkspaceNaming({ name: badName })).toEqual({
        ok: false,
        rejection: "name_format",
      });
    }
  });

  test("[control:workspace-slugify] transliterates accents and special Latin letters, trims edge hyphens after truncation, and stays idempotent", () => {
    expect(slugifyWorkspaceName("  Café München  ")).toBe("cafe-munchen");
    expect(slugifyWorkspaceName("Straße Øresund Łódź İstanbul ıslak")).toBe(
      "strasse-oresund-lodz-istanbul-islak",
    );
    expect(slugifyWorkspaceName("Acme --- Robotics!!!")).toBe("acme-robotics");
    expect(slugifyWorkspaceName("Alex")).toBe("alex");
    expect(slugifyWorkspaceName(`${"a".repeat(62)} b`)).toBe("a".repeat(62));

    const samples = [
      "Alex",
      "Café Øresund",
      "Straße Łódź",
      "  Hello---World!  ",
      "a".repeat(80),
    ];
    for (const sample of samples) {
      const once = slugifyWorkspaceName(sample);
      expect(slugifyWorkspaceName(once)).toBe(once);
      if (once.length >= 2) {
        expect(WORKSPACE_SLUG_CANONICAL_PATTERN.test(once)).toBe(true);
      }
    }
  });

  test("[control:workspace-url-preview] formats canonical app.nech.ai/w/<slug> URL and keeps blocked terms private", () => {
    expect(formatWorkspaceUrl("alex")).toBe("app.nech.ai/w/alex");
    expect(formatWorkspaceUrl("  Alex  ")).toBe("app.nech.ai/w/alex");

    const exportedKeys = Object.keys(contracts);
    expect(exportedKeys).not.toContain("PROFANITY_TERMS");
    expect(exportedKeys).not.toContain("CURATED_BRAND_TERMS");
    expect(exportedKeys).not.toContain("SYSTEM_ROUTE_SLUGS");
    expect(exportedKeys).not.toContain("NECH_IMPERSONATION_TERMS");
    expect(exportedKeys).not.toContain("WORKSPACE_BLOCKED_TERM_CATEGORIES");
  });
});
