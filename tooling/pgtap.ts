import { join, resolve } from "node:path";
import { stackSetting } from "./stack-settings";

const suite = Bun.spawnSync(
  [
    "supabase",
    "test",
    "db",
    `--remote=${stackSetting("NECH_TEST_ADMIN_DB_URL")}`,
    "--workdir",
    join(resolve(import.meta.dir, ".."), "packages/supabase"),
  ],
  { stdio: ["inherit", "inherit", "inherit"] },
);
process.exit(suite.exitCode);
