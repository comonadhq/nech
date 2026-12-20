import { expect, test } from "bun:test";
import { normalizeAgentDisplayName, agentRenameAuthority } from "@nech/domain";

test("nicknames trim Unicode whitespace, count code points and reject control characters", () => {
  const name = "🚀".repeat(120);
  expect(normalizeAgentDisplayName("  " + name + " ")).toEqual({
    ok: true,
    value: name,
  });
  for (const invalid of ["\u00a0", name + "a", "\nAgent", "A\u007f", "A\0"])
    expect(normalizeAgentDisplayName(invalid).ok).toBe(false);
});
test("only administrators can rename services and only agents have an owner path", () => {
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
