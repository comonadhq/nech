import { expect, test } from "bun:test";
import { createAppRouter, listProjectedDoors } from "../apps/api/src/router";

const TOOLS_THAT_GIVE_AN_AI_A_SECRET = [
  "connections_create_sandbox_token",
  "create_share_link",
  "create_upload_address",
  "get_contact",
  "set_contact_domain",
  "set_contact_webhook",
  "workspaces_create_invite",
];

test("[control:secret-tools-known] no other tool gives an AI a secret, because the flag does not hide a tool", () => {
  const tools = listProjectedDoors(createAppRouter()).flatMap(({ meta }) =>
    "mcp" in meta && "secretResponse" in meta && meta.secretResponse === true
      ? [meta.mcp.name]
      : [],
  );
  expect(tools.sort()).toEqual(TOOLS_THAT_GIVE_AN_AI_A_SECRET);
});
