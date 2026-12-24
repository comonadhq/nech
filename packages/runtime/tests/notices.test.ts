import { expect, test } from "bun:test";
import { noticeQueue } from "./notices";

test("a wait for a missing notice ends with a reason and does not take the next notice", async () => {
  const notices = noticeQueue<string>(10);
  await expect(notices.next()).rejects.toThrow("no notice came in 10 ms");
  notices.push("second");
  expect(await notices.next()).toBe("second");
});
