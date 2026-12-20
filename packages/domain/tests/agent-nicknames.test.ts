import { expect, test } from "bun:test";
import {
  resolveMcpPrompt,
  normalizeAgentDisplayName,
  agentRenameAuthority,
} from "@nech/domain";

test("[control:nickname-valid] nicknames trim Unicode whitespace, count code points and reject control characters", () => {
  const name = "🚀".repeat(120);
  expect(normalizeAgentDisplayName("  " + name + " ")).toEqual({
    ok: true,
    value: name,
  });
  for (const invalid of [
    "\u00a0",
    name + "a",
    "\nAgent",
    "A\u007f",
    "A\0",
    "A\u0080B",
    "A\u0085B",
    "A\u009fB",
  ])
    expect(normalizeAgentDisplayName(invalid).ok).toBe(false);
  expect(normalizeAgentDisplayName("Café \u00a0Bot")).toEqual({
    ok: true,
    value: "Café \u00a0Bot",
  });
});
test("[control:nickname-roles] only administrators can rename services and only agents have an owner path", () => {
  const target = { kind: "agent", ownerParticipantId: "me", active: true };
  expect(agentRenameAuthority("member", "me", target)).toBe("via_owner");
  expect(agentRenameAuthority("member", "you", target)).toBeNull();
  expect(
    agentRenameAuthority("member", "me", { ...target, kind: "service" }),
  ).toBeNull();
  expect(
    agentRenameAuthority("admin", "you", { ...target, kind: "service" }),
  ).toBe("via_admin");
  expect(
    agentRenameAuthority("owner", "you", { ...target, active: false }),
  ).toBeNull();
});

test("[control:project-prompts] project templates reject contacts and missing required fields", () => {
  for (const name of ["project_start", "project_sync"]) {
    expect(
      resolveMcpPrompt({
        principalKind: "external_contact",
        name,
        arguments: { channel: "general", task: "audit" },
      }),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(
      resolveMcpPrompt({
        principalKind: "agent",
        name,
        arguments: { channel: "  " },
      }),
    ).toMatchObject({ ok: false, error: { code: "invalid_params" } });
  }
  expect(
    resolveMcpPrompt({
      principalKind: "agent",
      name: "project_start",
      arguments: { channel: "team" },
    }),
  ).toMatchObject({
    ok: false,
    error: { code: "invalid_params", reason: "task is required" },
  });
});
