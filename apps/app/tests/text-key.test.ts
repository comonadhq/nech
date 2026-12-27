import { expect, test } from "bun:test";
import { makeTextKey } from "../src/lib/text-key";
import { createTextLock } from "../src/lib/text-lock";

const SECRET = Buffer.from("a secret of the server with 32 signs or more");
const tokenOf = (claims: object) =>
  `head.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sign`;
const session = (sessionId: unknown, userId = "alice", expires = 1) => ({
  accessToken: tokenOf({ session_id: sessionId, exp: expires }),
  userId,
});

test("[control:text-key-session] a renewed token has the same key, and a different session, person or secret has a different one", () => {
  const key = makeTextKey(session("first"), SECRET);
  expect(key).toMatch(/^[\w-]{43}$/u);
  expect(makeTextKey(session("first", "alice", 2), SECRET)).toBe(key);
  for (const other of [
    makeTextKey(session("second"), SECRET),
    makeTextKey(session("first", "bob"), SECRET),
    makeTextKey(session("first"), Buffer.from("a different secret, also long")),
  ])
    expect(other).not.toBe(key);
});

test("[control:text-key-absent] with no secret or no number of the session, the page gets no key", () => {
  expect(makeTextKey(session("first"), undefined)).not.toBeNull();
  for (const sessionId of [undefined, "", 7])
    expect(makeTextKey(session(sessionId), SECRET)).toBeNull();
  expect(
    makeTextKey({ accessToken: "damaged", userId: "alice" }, SECRET),
  ).toBeNull();
});

test("[control:text-lock] a locked text opens only for its person and its key, and looks different each time", async () => {
  const text = "The offer: 1.200 €, Größe 7, 茶 ☕";
  const key = makeTextKey(session("first"), SECRET) ?? "";
  const lock = await createTextLock(key, "alice");
  const locked = await lock.lock(text);
  expect(await lock.open(locked)).toBe(text);
  expect(await lock.lock(text)).not.toBe(locked);
  const others = [
    await createTextLock(key, "bob"),
    await createTextLock(makeTextKey(session("second"), SECRET) ?? "", "alice"),
  ];
  for (const other of others) expect(await other.open(locked)).toBeNull();
});
