import { expect, type Page } from "@playwright/test";
import { EXPECTED_PERSON_ID_HEADER } from "../../src/lib/tab-person";
import { createTextLock } from "../../src/lib/text-lock";
import { field, webOrigin, type Board } from "./harness";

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
): Promise<(locked: string) => Promise<string | null>> {
  const response = await page.request.post(`${webOrigin}/api/typed-text`, {
    headers: { origin: webOrigin, [EXPECTED_PERSON_ID_HEADER]: person.user },
  });
  expect(response.status()).toBe(200);
  const lock = await createTextLock(
    field(await response.json(), "key"),
    person.user,
  );
  if (lock === null) throw new Error("This machine has no lock");
  return lock.open;
}
