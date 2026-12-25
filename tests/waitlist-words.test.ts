import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WaitlistConfirmView } from "../apps/web/src/components/marketing/waitlist-confirm";
import { buildConfirmationEmail } from "../packages/protocols/src/resend-waitlist";

test("[control:waitlist-one-action] the email names the button of the page with the same words", () => {
  const page = renderToStaticMarkup(
    createElement(WaitlistConfirmView, {
      state: { status: "ready" },
      isOpen: true,
      guides: [],
      onConfirm: () => {},
    }),
  );
  const button = /<button[^>]*>([^<]+)<\/button>/.exec(page)?.[1];
  const email = buildConfirmationEmail({
    from: "Waiting list <hello@example.test>",
    confirmUrl: "https://site.test/waitlist/confirm?token=v1.sealed",
    claim: {
      email: "ada@example.com",
      agents: [],
      formVersion: "2026-12-23.2",
      submittedAtMs: 0,
    },
  });
  expect(button).toBe("Confirm my address");
  expect(email.body).toMatchObject({
    text: expect.stringContaining(`press "${button}":`),
    html: expect.stringContaining(`press &quot;${button}&quot;</a>`),
  });
});
