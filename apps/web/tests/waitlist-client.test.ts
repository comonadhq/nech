import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentPick } from "../src/components/marketing/agent-picks";
import {
  nextFormStatus,
  WaitlistFormView,
  type WaitlistFormStatus,
} from "../src/components/marketing/waitlist-form";
import {
  buildConfirmRequest,
  buildSignupRequest,
  confirmWaitlist,
  isWaitlistOpen,
  submitWaitlist,
  waitlistApiOrigin,
  type WaitlistFetch,
} from "../src/lib/waitlist-client";

const ENTRY = {
  email: "ada@example.com",
  agents: ["codex", "cursor"],
  website: "",
} as const;

const CODEX = { slug: "codex", name: "Codex" } as const;
const CURSOR = { slug: "cursor", name: "Cursor" } as const;
const CHATGPT = { slug: "chatgpt", name: "ChatGPT" } as const;

function answer(status: number, body: string): WaitlistFetch {
  return async () => new Response(body, { status });
}

const BROKEN_ANSWERS: ReadonlyArray<readonly [string, WaitlistFetch]> = [
  ["a page that is not JSON", answer(502, "<html>Bad gateway</html>")],
  ["an empty body", answer(500, "")],
  ["JSON with no known status", answer(200, '{"status":"on_the_way"}')],
  [
    "a lost connection",
    async () => {
      throw new TypeError("Failed to fetch");
    },
  ],
  [
    "a fetch that throws before it returns",
    () => {
      throw new Error("blocked");
    },
  ],
];

function formHtml(
  status: WaitlistFormStatus,
  picks: readonly AgentPick[] = [],
): string {
  return renderToStaticMarkup(
    createElement(WaitlistFormView, {
      status,
      isReady: true,
      picks,
      tone: "light",
      onEdit: () => {},
      onSubmit: () => {},
    }),
  );
}

function visibleText(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

test("a sign-up request holds exactly the contract keys", () => {
  const { url, init } = buildSignupRequest("https://api.test", ENTRY);
  expect(url).toBe("https://api.test/v1/waitlist");
  expect(init.method).toBe("POST");
  expect(init.headers).toEqual({ "content-type": "application/json" });
  expect(JSON.parse(init.body)).toEqual({
    email: "ada@example.com",
    agents: ["codex", "cursor"],
    formVersion: "2026-12-23.2",
    website: "",
  });
});

test("a confirm request holds only the token", () => {
  const { url, init } = buildConfirmRequest("https://api.test", "sealed");
  expect(url).toBe("https://api.test/v1/waitlist/confirm");
  expect(init.method).toBe("POST");
  expect(JSON.parse(init.body)).toEqual({ token: "sealed" });
});

test.each([
  [200, "joined"],
  [202, "check_email"],
  [400, "invalid_email"],
  [429, "rate_limited"],
  [503, "not_open"],
  [503, "unavailable"],
] as const)(
  "a %i answer with %s reaches the form unchanged",
  async (httpStatus, status) => {
    const reply = await submitWaitlist(
      ENTRY,
      answer(httpStatus, JSON.stringify({ status })),
    );
    expect(reply).toEqual({ status });
  },
);

test.each(BROKEN_ANSWERS)(
  "[control:waitlist-client-replies] %s gives unavailable for a sign-up and for a confirm",
  async (_, fetcher) => {
    expect(await submitWaitlist(ENTRY, fetcher)).toEqual({
      status: "unavailable",
    });
    expect(await confirmWaitlist("sealed", fetcher)).toEqual({
      status: "unavailable",
    });
  },
);

test("a confirmed answer keeps the agents of the claim", async () => {
  const body = JSON.stringify({ status: "confirmed", agents: ["cursor"] });
  expect(await confirmWaitlist("sealed", answer(200, body))).toEqual({
    status: "confirmed",
    agents: ["cursor"],
  });
});

test.each([
  [undefined, "https://api.nech.ai"],
  ["", "https://api.nech.ai"],
  ["http://127.0.0.1:3701/", "http://127.0.0.1:3701"],
])("the API origin for %p is %s", (value, origin) => {
  expect(waitlistApiOrigin(value)).toBe(origin);
});

test.each([
  ["true", true],
  ["false", false],
  ["1", false],
  [undefined, false],
])("the form flag %p opens the list: %p", (value, isOpen) => {
  expect(isWaitlistOpen(value)).toBe(isOpen);
});

test.each([
  ["invalid_email", "That address does not look right."],
  ["rate_limited", "Too many sign-ups came from your network."],
  ["not_open", "The waiting list is not open yet."],
  ["unavailable", "We could not finish your sign-up."],
] as const)(
  "%s keeps the form and says why in one message that can take focus",
  (status, text) => {
    const html = formHtml(status);
    expect(html).toContain("<form");
    expect(html.match(/<(?:p|div)[^>]*tabindex="-1"[^>]*>[^<]*/g)).toEqual([
      expect.stringContaining(text),
    ]);
  },
);

test("a refused address names its message as the description of the field", () => {
  const html = formHtml("invalid_email");
  const field = /<input(?=[^>]*type="email")[^>]*>/.exec(html)?.[0] ?? "";
  const described = /aria-describedby="([^"]+)"/.exec(field)?.[1]?.split(" ");
  const messageId = /<div[^>]*tabindex="-1"[^>]*id="([^"]+)"/.exec(html)?.[1];
  expect(field).toContain('aria-invalid="true"');
  expect(described).toContain(messageId);
});

test("an idle form has a named email field, the purpose and the privacy link", () => {
  const html = formHtml("idle");
  const labelTarget = /<label[^>]*for="([^"]+)"/.exec(html)?.[1];
  expect(html).toMatch(
    new RegExp(`<input(?=[^>]*id="${labelTarget}")(?=[^>]*type="email")`),
  );
  expect(html).toContain('autoComplete="email"');
  expect(visibleText(html)).toContain(
    "You get news about Nech from Comonad Limited and your invitation to sign up. Unsubscribe any time.",
  );
  expect(html).toContain('href="/privacy"');
  expect(html).not.toMatch(/<(?:p|div)[^>]*tabindex/);
});

test("the trap field is out of reach of a keyboard and a screen reader", () => {
  expect(formHtml("idle")).toMatch(
    /<div aria-hidden="true"[^>]*><input(?=[^>]*name="website")(?=[^>]*tabindex="-1")(?=[^>]*autoComplete="off")/i,
  );
});

test("[control:waitlist-joined-page] joined replaces the form, links the guides of the pressed agents, and says what happens to a person who joined or left before", () => {
  const html = formHtml("joined", [CODEX, CURSOR]);
  expect(html).not.toContain("<form");
  expect(visibleText(html)).toContain("You are on the list.");
  expect(visibleText(html)).toContain(
    "If you were on the list already, your details stay the same. If you unsubscribed before, first press the link in our email. One address gets one email in 24 hours.",
  );
  const guides = (page: string) =>
    [...page.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)</g)].map(
      ([, href, label]) => [href, label],
    );
  expect(guides(html)).toEqual([
    ["/docs/agents/codex", "Set up Codex"],
    ["/docs/agents/cursor", "Set up Cursor"],
  ]);
  expect(guides(formHtml("joined"))).toEqual([
    ["/docs/agents", "Set up your agents while you wait"],
  ]);
});

test("check_email replaces the form and gives the 24 hour limit", () => {
  const html = formHtml("check_email", [CODEX]);
  expect(html).not.toContain("<form");
  expect(visibleText(html)).toContain("Check your inbox to confirm.");
  expect(visibleText(html)).toContain("One address gets one email in 24 hours");
});

test.each([
  [[], null],
  [[CODEX], "Sent with your address: Codex."],
  [[CODEX, CURSOR], "Sent with your address: Codex and Cursor."],
  [
    [CODEX, CURSOR, CHATGPT],
    "Sent with your address: Codex, Cursor and ChatGPT.",
  ],
])("the picks %p give the line %p", (picks, line) => {
  const text = visibleText(formHtml("idle", picks));
  if (line === null) expect(text).not.toContain("Sent with your address");
  else expect(text).toContain(line);
});

test("the first pick fills a line that the form already holds, so the board below stays in place", () => {
  expect(
    formHtml("idle", [CODEX]).replace("Sent with your address: Codex.", ""),
  ).toBe(formHtml("idle"));
});

test("a send in progress keeps the focus on its button", () => {
  const button = /<button[^>]*type="submit"[^>]*>/.exec(formHtml("sending"));
  expect(button?.[0]).toContain('aria-disabled="true"');
  expect(button?.[0]).not.toContain(' disabled=""');
});

test("an edit clears a message and never ends a send", () => {
  expect(nextFormStatus("invalid_email", { kind: "edit" })).toBe("idle");
  expect(nextFormStatus("sending", { kind: "edit" })).toBe("sending");
  expect(nextFormStatus("rate_limited", { kind: "send" })).toBe("sending");
  expect(
    nextFormStatus("sending", {
      kind: "reply",
      reply: { status: "check_email" },
    }),
  ).toBe("check_email");
});
