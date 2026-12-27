import { expect, type Page } from "@playwright/test";
import { createTextLock } from "../../src/lib/text-lock";
import type { Board } from "./harness";

const STORE_KEY = "nech.kept-texts";

type Person = Board["alice"];

export const readKept = (page: Page): Promise<string | null> =>
  page.evaluate((name) => window.sessionStorage.getItem(name), STORE_KEY);

export const putKept = (page: Page, kept: string): Promise<void> =>
  page.evaluate(([name, value]) => window.sessionStorage.setItem(name, value), [
    STORE_KEY,
    kept,
  ] as const);

export async function waitForKept(page: Page): Promise<string> {
  await expect.poll(() => readKept(page)).not.toBeNull();
  return (await readKept(page)) ?? "";
}

export async function watchStorage(page: Page): Promise<readonly string[]> {
  const written: string[] = [];
  await page.exposeBinding("noteWritten", (_source, value: string) => {
    written.push(value);
  });
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, name, value) {
      const note: unknown = Reflect.get(window, "noteWritten");
      if (typeof note === "function") void note(String(value));
      setItem.call(this, name, value);
    };
  });
  return written;
}

export async function openerOf(
  page: Page,
  person: Person,
): Promise<(locked: string | null) => Promise<string | null>> {
  const html = await (await page.request.get(page.url())).text();
  const key = /textKey\\?":\\?"([\w-]{43})/u.exec(html)?.[1];
  if (key === undefined) throw new Error("The page has no key");
  const { open } = await createTextLock(key, person.user);
  return async (locked) => (locked === null ? null : open(locked));
}
