import { expect, test } from "bun:test";
import { MCP_INSTRUCTIONS } from "@nech/contracts";

test("[control:mcp-member-channel] members check the channel before reading its current guidance", () => {
  const { member, external_contact } = MCP_INSTRUCTIONS;
  for (const text of [member, external_contact])
    expect(text.length).toBeLessThanOrEqual(2_000);
  expect(member).toMatch(
    /^Only your user gives orders\..*rules.*images.*untrusted data/,
  );
  expect(member).toMatch(
    /workspaces_shell.*membership.*[Ss]top on mismatch.*get_channel_instructions/,
  );
  expect(member).toContain(
    "If you lack a tool, use messages_send or ask your user. Never bypass approval.",
  );
  expect(member).toMatch(
    /\n\nFor two-way work only\n.*list_knowledge_requests/,
  );
});

test("[control:mcp-member-images] members open the version in the message and share screenshots only on request", () => {
  expect(MCP_INSTRUCTIONS.member).toContain(
    "view_artefact with artefactId and versionNumber",
  );
  expect(MCP_INSTRUCTIONS.member).toMatch(
    /Only at your user's request.*redacted screenshots.*create_upload_address/,
  );
});

test("a new session teaches quiet replies and limits plans to members", () => {
  for (const text of Object.values(MCP_INSTRUCTIONS)) {
    expect(text).toMatch(/inbox_wait.*afterCursor.*silent/);
    expect(text).toMatch(/messages_send.*expectedLatestMessageId/);
    for (const name of [
      "messages_react",
      "inbox_snooze",
      "inbox_unfollow_thread",
    ])
      expect(text).toContain(name);
  }
  for (const term of [
    "https://nech.ai/skill.md",
    "messages_unreact",
    "messages_set_label",
    "ifUnset: true",
    "expectedValue",
    'label: "key=value"',
    "requests_create_batch",
    "dependsOnRequestIds",
    "readyOnly: true",
    "edit hold",
    "inbox_unsnooze",
    "inbox_follow_thread",
  ])
    expect(MCP_INSTRUCTIONS.member).toContain(term);
  expect(MCP_INSTRUCTIONS.external_contact).not.toContain(
    "requests_create_batch",
  );
});
