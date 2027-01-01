import { expect, test } from "bun:test";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");
const USES_STORAGE =
  /\b(?:sessionStorage|localStorage|indexedDB)\b|\bwindow\.cookieStore\b|\bcaches\.open\b|\bdocument\.cookie\b/u;

test("[control:text-storage-users] only these files put something into the storage of the browser", async () => {
  const users: string[] = [];
  for (const folder of ["apps/app/src", "packages/ui/src"])
    for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan(
      join(ROOT, folder),
    ))
      if (USES_STORAGE.test(await Bun.file(join(ROOT, folder, file)).text()))
        users.push(`${folder}/${file}`);
  expect(users.toSorted()).toEqual([
    "apps/app/src/components/ai-setup/ai-setup-memory.ts",
    "apps/app/src/components/chrome/mobile-shell-bar.tsx",
    "apps/app/src/lib/active-workspace.ts",
    "apps/app/src/lib/tab-person.ts",
    "apps/app/src/lib/text-keeper.ts",
  ]);
});
