import { randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { record, type ConnectFixture } from "./b17-connect-routes.test";
import { rpc } from "./b18-mcp-sessions.test";

const SCOPES = [
  "messages:read",
  "messages:send",
  "knowledge:read",
  "knowledge:write",
  "memory:read",
  "memory:write",
];
export async function addPerson(f: ConnectFixture, name: string) {
  const id = randomUUID();
  const user = randomUUID();
  await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${f.ws}, 'human', 'member', ${user}, ${name})`;
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${f.channel}, ${id}, 'member')`;
  return { id, token: signHumanTestJwt(user) };
}

export async function addAi(
  f: ConnectFixture,
  name: string,
  owner: string,
  scopes: readonly string[] = SCOPES,
) {
  const id = randomUUID();
  const connection = randomUUID();
  const token = `nech_pat_${randomUUID().replaceAll("-", "")}`;
  await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${id}, ${f.ws}, 'agent', 'member', ${name}, ${owner})`;
  await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${f.ws}, ${id}, 'mcp', 'chatgpt')`;
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${f.channel}, ${id}, 'member')`;
  await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values (${f.ws}, ${id}, ${connection}, 'machine', ${hashBearerToken(token)}, ${[...scopes]})`;
  return { id, token };
}

export async function useTool(
  f: ConnectFixture,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const response = await f.request(
    "/mcp",
    token,
    "POST",
    rpc("tools/call", { name, arguments: args }),
  );
  const result = record(record(await response.json()).result);
  return {
    isError: result.isError === true,
    text: JSON.stringify(result.content),
    data: result.isError === true ? {} : record(result.structuredContent),
  };
}
