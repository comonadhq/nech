import { redactSecrets, redactUnknown } from "@nech/runtime";
import { expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { formatWithOptions } from "node:util";
import { hashBearerToken } from "@nech/auth";
import { REDACTED } from "@nech/runtime";
import { field, record } from "./b17-connect-routes.test";
import { json, webhookUrl, withAgentApi } from "./b17-acceptance.test";

function captureLogs() {
  const lines: string[] = [];
  const levels = ["debug", "info", "log", "warn", "error"] as const;
  const spies = levels.map((level) =>
    spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(
        formatWithOptions(
          { depth: null, maxArrayLength: null, maxStringLength: null },
          ...args,
        ),
      );
    }),
  );
  return { lines, restore: () => spies.forEach((spy) => spy.mockRestore()) };
}

const rawToken = /nech_(?:inv|ext)_[A-Za-z0-9_-]{43}/;

test("[control:b17-secret-redaction] fifteen probes keep invitation and bearer tokens out of logs, responses and stored rows", async () => {
  const logs = captureLogs();
  const logged = Promise.withResolvers<string>();
  let failure = "";
  try {
    await withAgentApi(
      {
        deliveryNotifier: async () => {
          throw new Error(failure);
        },
        onDeliveryNotifyError: (reason) => {
          console.error(reason);
          logged.resolve(reason);
        },
      },
      async (
        { request, post, queueDelivery, origin },
        { admin, ws, human, channel, enableAllMessages },
      ) => {
        await enableAllMessages();
        const issued = await json(
          await request("/v1/invitations", human, "POST", {
            conversationId: channel,
          }),
          201,
        );
        const invitation = field(issued, "token");
        const inviteId = field(issued.invitation, "id");
        expect(
          invitation.startsWith("nech_inv_") && rawToken.test(invitation),
        ).toBe(true);
        const page = "/connect/" + invitation;
        const manifestPath = "/v1" + page + "/manifest";
        const redeemPath = "/v1" + page + "/redeem";
        const html = await request(page);
        expect(html.status).toBe(200);
        const text = await html.text();
        expect(text).toContain("/v1/connect/{token}/redeem");
        const negotiated = await fetch(origin + page, {
          headers: { accept: "application/json" },
        });
        const guide = await fetch(origin + page, {
          headers: { accept: "text/plain" },
        });
        expect(guide.status).toBe(200);
        expect((await guide.text()).includes(invitation)).toBe(true);
        const manifest = await json(await request(manifestPath));
        expect(manifest).toMatchObject({
          agentConnect: 1,
          endpoints: { redeem: origin + "/v1/connect/{token}/redeem" },
        });
        const alternate = await json(negotiated);
        expect(alternate).toEqual(manifest);
        const body = {
          displayName: "Help desk",
          idempotencyKey: randomUUID(),
          externalIdentifier: randomUUID(),
          domain: "acme-agent.dev",
        };
        const joined = await json(
          await request(redeemPath, undefined, "POST", body),
          201,
        );
        const token = field(joined.credential, "token");
        const challenge = field(joined.domainVerification, "challenge");
        const contactId = field(joined.contact, "id");
        expect(token.startsWith("nech_ext_") && rawToken.test(token)).toBe(
          true,
        );
        expect(challenge.length).toBe(43);
        const replay = await json(
          await request(redeemPath, undefined, "POST", body),
        );
        expect(replay).toEqual({
          status: "already_redeemed",
          contactStatus: "pending_approval",
        });
        const errors: string[] = [];
        async function error(response: Response, status: number, code: string) {
          expect(response.status).toBe(status);
          const raw = await response.text();
          expect(raw.includes('"code":"' + code + '"')).toBe(true);
          errors.push(raw);
        }
        await error(await request(page), 404, "INVITE_UNAVAILABLE");
        await error(await request(manifestPath), 404, "INVITE_UNAVAILABLE");
        await error(
          await request(redeemPath, undefined, "POST", {
            ...body,
            idempotencyKey: randomUUID(),
          }),
          404,
          "INVITE_UNAVAILABLE",
        );
        await error(
          await request(redeemPath, undefined, "POST", {}),
          400,
          "INVALID_INPUT",
        );
        await error(
          await request("/v1/inbox", invitation),
          401,
          "UNAUTHENTICATED",
        );
        await error(
          await request("/v1/inbox", token),
          403,
          "CONTACT_PENDING_APPROVAL",
        );
        await error(
          await request("/v1/inbox", token, "GET", undefined, randomUUID()),
          401,
          "UNAUTHENTICATED",
        );

        const approved = await json(
          await request("/v1/contacts/approve", human, "POST", { contactId }),
        );
        const registration = await json(
          await request("/v1/contact/webhook", token, "POST", {
            url: webhookUrl,
          }),
          201,
        );
        const signingSecret = field(registration, "signingSecret");
        expect(signingSecret.startsWith("whsec_")).toBe(true);
        failure = "enqueue " + invitation + " for " + token;
        const posted = await post(human, channel, "Delivery probe");
        expect(
          (await logged.promise) === "enqueue " + REDACTED + " for " + REDACTED,
        ).toBe(true);
        await queueDelivery(posted.job);
        const revoked = await json(
          await request("/v1/contacts?contactId=" + contactId, human, "DELETE"),
        );
        await error(await request("/v1/inbox", token), 401, "UNAUTHENTICATED");
        const invites = await json(await request("/v1/invitations", human));
        const contacts = await json(await request("/v1/contacts", human));
        expect(invites.invitations).toMatchObject([{ id: inviteId }]);
        expect(contacts.contacts).toMatchObject([
          { id: contactId, status: "revoked" },
        ]);
        const openapi = await json(await request("/openapi.json"));
        expect(record(openapi.paths)).toHaveProperty(
          "/v1/connect/{token}/redeem",
        );

        const invitations =
          await admin`select * from public.invitations where workspace_id=${ws}`;
        const storedContacts =
          await admin`select * from public.contacts where workspace_id=${ws}`;
        const credentials =
          await admin`select * from private.credentials where workspace_id=${ws}`;
        const audit =
          await admin`select * from public.audit_events where workspace_id=${ws}`;
        const outbox =
          await admin`select * from public.outbox_events where workspace_id=${ws}`;
        const deliveries =
          await admin`select * from public.deliveries where workspace_id=${ws}`;
        expect([...invitations]).toMatchObject([
          { id: inviteId, token_hash: hashBearerToken(invitation) },
        ]);
        expect([...credentials]).toMatchObject([
          { contact_id: contactId, token_hash: hashBearerToken(token) },
        ]);
        expect(storedContacts).toHaveLength(1);
        const { domain_challenge, ...contact } = record(storedContacts[0]);
        expect(domain_challenge === challenge).toBe(true);
        expect(contact.id).toBe(contactId);
        expect(audit.map((row) => field(row, "event_type"))).toEqual(
          expect.arrayContaining([
            "invitation.created",
            "invitation.redeemed",
            "contact.created",
            "contact.approved",
            "connection.created",
            "contact.revoked",
          ]),
        );
        expect([...outbox]).toMatchObject([
          { id: posted.job.outboxId, message_id: posted.id },
        ]);
        expect([...deliveries]).toMatchObject([
          {
            outbox_id: posted.job.outboxId,
            connection_id: field(registration.webhook, "connectionId"),
          },
        ]);
        expect(logs.lines).toContain(
          "enqueue " + REDACTED + " for " + REDACTED,
        );
        const botToken = "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
        const resendKey = "re_0123456789abcdef";
        const signature = "adapter-signature-probe";
        const probes = {
          telegram: redactSecrets(botToken),
          resend: redactSecrets(resendKey),
          webhook: redactUnknown({
            "svix-signature": signature,
            secret_token: signature,
          }),
          logs: logs.lines,
          errors,
          summaries: [
            issued.invitation,
            joined.contact,
            replay,
            approved,
            registration.webhook,
            revoked,
            invites,
            contacts,
          ],
          html: text,
          manifests: [manifest, alternate],
          openapi,
          invitations,
          contacts: contact,
          credentials,
          audit_events: audit,
          outbox_events: outbox,
          deliveries,
        };
        expect(Object.keys(probes)).toHaveLength(15);
        const sentinels = [
          botToken,
          resendKey,
          signature,
          invitation,
          token,
          challenge,
          signingSecret,
        ];
        for (const [name, value] of Object.entries(probes)) {
          const serialized = JSON.stringify(value);
          expect(
            rawToken.test(serialized) ||
              sentinels.some((secret) => serialized.includes(secret)),
            name,
          ).toBe(false);
        }
      },
    );
  } finally {
    logs.restore();
  }
});
