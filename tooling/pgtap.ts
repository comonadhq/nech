import { join, resolve } from "node:path";
import { stackSetting } from "./stack-settings";

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

const address = stackSetting("NECH_TEST_ADMIN_DB_URL");
const { hostname } = new URL(address);
if (!LOCAL_HOSTS.includes(hostname))
  throw new Error(
    `NECH_TEST_ADMIN_DB_URL names the host ${hostname}. The pgTAP suite runs only on a local stack.`,
  );
const suite = Bun.spawn(
  [
    "supabase",
    "test",
    "db",
    `--remote=${address}`,
    "--yes",
    "--workdir",
    join(resolve(import.meta.dir, ".."), "packages/supabase"),
  ],
  { stdio: ["inherit", "inherit", "inherit"] },
);
process.exit(await suite.exited);
