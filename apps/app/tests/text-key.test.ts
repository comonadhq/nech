import { describe, expect, test } from "bun:test";
import {
  deriveTextKey,
  readTextKey,
  renewTextKey,
  textCookieOptions,
  textKeyCookieName,
  type TextKeyRequest,
} from "../src/lib/text-key";

const SECRET = Buffer.from("a secret of the server with 32 signs or more");
const OTHER_SECRET = Buffer.from("a different secret of the server, also long");
const [ALICE, BOB] = ["alice-id", "bob-id"];
const DAY_MS = 86_400_000;
const START_MS = Date.parse("2026-12-27T09:00:00.000Z");

const request = (change: Partial<TextKeyRequest> = {}): TextKeyRequest => ({
  cookie: undefined,
  signedOut: undefined,
  personId: ALICE,
  sessionId: "first",
  nowMs: START_MS,
  secret: SECRET,
  ...change,
});
const renew = (change: Partial<TextKeyRequest> = {}) => {
  const made = renewTextKey(request(change));
  if (made === null) throw new Error("No key");
  return made;
};

describe("[control:text-key-time] the same key comes back", () => {
  const { key, cookie } = renew();
  test.each<readonly [string, Partial<TextKeyRequest>, boolean]>([
    ["at the next load", { nowMs: START_MS + 1_000 }, true],
    [
      "for the same session after 30 days",
      { nowMs: START_MS + 30 * DAY_MS },
      true,
    ],
    [
      "never after 30 days and a moment",
      { nowMs: START_MS + 30 * DAY_MS + 1 },
      false,
    ],
    [
      "for a new session of the person after 3 days",
      { sessionId: "second", nowMs: START_MS + 3 * DAY_MS },
      true,
    ],
    [
      "never for a new session after 3 days and a moment",
      { sessionId: "second", nowMs: START_MS + 3 * DAY_MS + 1 },
      false,
    ],
    [
      "after a sign-out from before it",
      { signedOut: String(START_MS - 1) },
      true,
    ],
    [
      "never after a sign-out",
      { signedOut: String(START_MS + 5_000), nowMs: START_MS + 6_000 },
      false,
    ],
    ["never for a different person", { personId: BOB }, false],
    ["never after a change of the secret", { secret: OTHER_SECRET }, false],
    [
      "never with a changed cookie",
      { cookie: cookie.replace("v1.", "v1.A"), nowMs: START_MS + DAY_MS },
      false,
    ],
  ])("%s", (_name, change, isSame) => {
    const next = request({ cookie, ...change });
    expect(readTextKey(next)).toBe(isSame ? key : null);
    const made = renew({ cookie, ...change });
    expect([made.key === key, made.isNew]).toEqual([isSame, !isSame]);
  });

  test("a look moves the time, so 40 days with a look on each tenth day keep the key", () => {
    let now = renew();
    for (let day = 10; day <= 40; day += 10)
      now = renew({ cookie: now.cookie, nowMs: START_MS + day * DAY_MS });
    expect(now.isNew).toBe(false);
  });

  test("a new key after a sign-out counts at once, also when the clock of this server is behind", () => {
    const signedOut = String(START_MS + 2_000);
    const made = renew({ signedOut });
    expect(readTextKey(request({ cookie: made.cookie, signedOut }))).toBe(
      made.key,
    );
  });
});

test("[control:text-key-two-loads] two loads at the same time with no cookie get the same key, and no other load does", () => {
  const { key } = renew();
  expect(renew({ nowMs: START_MS + 50 }).key).toBe(key);
  for (const change of [
    { nowMs: START_MS + 31 * DAY_MS },
    { sessionId: "second" },
    { personId: BOB },
    { signedOut: String(START_MS - 1) },
  ])
    expect(renew(change).key).not.toBe(key);
  expect(renew({ sessionId: "" }).key).not.toBe(renew({ sessionId: "" }).key);
});

describe("[control:text-key-person] one key opens only the texts of one person", () => {
  test("two people with the same random value have different keys", () => {
    const seed = Buffer.alloc(32, 7).toString("base64url");
    const keys = [ALICE, BOB].map((personId) =>
      deriveTextKey(SECRET, { seed, personId }),
    );
    expect(new Set(keys).size).toBe(2);
  });

  test("the key is 32 bytes, and the cookie does not have it", () => {
    const { key, cookie } = renew();
    expect(Buffer.from(key, "base64url")).toHaveLength(32);
    const [, body = ""] = cookie.split(".");
    expect(cookie).not.toContain(key);
    expect(Buffer.from(body, "base64url").toString()).not.toContain(key);
  });
});

test("[control:text-key-absent] an app with no secret keeps nothing", () => {
  const before = process.env.NECH_OAUTH_COOKIE_SECRET;
  process.env.NECH_OAUTH_COOKIE_SECRET = "too short";
  try {
    expect(renewTextKey(request({ secret: undefined }))).toBeNull();
    expect(readTextKey(request({ secret: undefined }))).toBeNull();
  } finally {
    if (before === undefined) delete process.env.NECH_OAUTH_COOKIE_SECRET;
    else process.env.NECH_OAUTH_COOKIE_SECRET = before;
  }
});

test("[control:text-key-cookie] no page can read the cookie, and it lives 30 days", () => {
  expect(textKeyCookieName("https://app.nech.ai")).toBe("__Host-nech_text_key");
  expect(textCookieOptions(undefined, "https://app.nech.ai")).toEqual({
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 2_592_000,
    secure: true,
  });
});
