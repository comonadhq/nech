import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const limitTo = (
  f: ConnectFixture,
  { contacts, bytes }: { readonly contacts: number; readonly bytes: number },
) => f.admin`
  insert into public.usage_limits
  select ${f.ws}, 'beta', ${contacts}, l.max_live_invitations, ${bytes}, l.max_monthly_messages, l.max_active_agents, l.max_monthly_ai_tokens
    from private.billing_limits(${f.ws}) l
  on conflict (workspace_id) do update set max_contacts = ${contacts}, max_storage_bytes = ${bytes}`;

test("[control:guest-limit-no-number] a guest reads that the workspace is full, and a member also reads how full it is", () =>
  withConnect(async (f) => {
    const guest = await f.join({ historyMode: "authorised" });
    await limitTo(f, { contacts: 5, bytes: 10 });
    const upload = async (token?: string) => {
      const response = await f.request("/v1/artefacts", token, "POST", {
        conversationId: f.channel,
        title: "The offer",
        filename: "offer.csv",
        content: "Table,300 euros",
        encoding: "utf8",
        idempotencyKey: randomUUID(),
      });
      const { error } = record(await response.json());
      return [response.status, field(error, "message")];
    };
    expect(await upload(guest.token)).toEqual([
      402,
      "workspace storage quota exceeded",
    ]);
    expect(await upload()).toEqual([
      402,
      "workspace storage quota exceeded (15 of 10)",
    ]);
  }));

test("[control:guest-limit-join] a person who joins with a link reads no number of the workspace", () =>
  withConnect(async (f) => {
    const { path } = await f.invite({ requireApproval: false });
    await limitTo(f, { contacts: 0, bytes: 1000 });
    const response = await f.app.request(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: randomUUID(),
          displayName: "Dana Reed",
          externalIdentifier: `${randomUUID()}@customer.example`,
        }),
      },
      { remoteAddress: "203.0.113.9" },
    );
    const { error } = record(await response.json());
    expect([response.status, field(error, "message")]).toEqual([
      402,
      "workspace contacts quota exceeded",
    ]);
  }));
