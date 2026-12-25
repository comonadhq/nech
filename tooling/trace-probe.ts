import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
const roots = process.argv.slice(2).filter((root) => existsSync(root));
if (roots.length === 0) {
  console.log("no files");
  process.exit(0);
}
let risky = 0;
const files: { name: string; text: string }[] = [];
for (const root of roots)
  for (const file of new Bun.Glob("**/*").scanSync({ cwd: root, dot: true })) {
    const path = join(root, file);
    console.log(`file ${statSync(path).size} ${path}`);
    if (!path.endsWith(".zip")) {
      files.push({ name: path, text: readFileSync(path, "latin1") });
      continue;
    }
    const out = mkdtempSync(join(tmpdir(), "trace-"));
    Bun.spawnSync(["unzip", "-q", "-o", path, "-d", out]);
    for (const inner of new Bun.Glob("**/*").scanSync({ cwd: out, dot: true }))
      files.push({
        name: `${path}!${inner}`,
        text: readFileSync(join(out, inner), "latin1"),
      });
  }
const kinds = Map.groupBy(files, ({ name }) => extname(name) || "none");
for (const [kind, list] of kinds) console.log(`kind ${kind} ${list.length}`);
const where = (value: string) =>
  files
    .filter(({ text }) => text.includes(value))
    .map(({ name }) => extname(name) || "none");
console.log(`control "locator" in ${where("locator").length} files`);
const env = Object.entries(process.env).filter(
  ([, value]) => (value ?? "").length >= 6,
);
console.log(`looked for ${env.length} values of the environment`);
for (const [name, value = ""] of env) {
  const plain = where(value),
    coded = where(Buffer.from(value).toString("base64").replace(/=+$/, ""));
  if (plain.length + coded.length > 0) {
    const bad =
      /token|key|secret|pass|cred|auth/i.test(name) ||
      (value.length > 24 &&
        !value.startsWith("/") &&
        !value.includes("comonadhq") &&
        !value.startsWith("refs/"));
    if (bad) risky += 1;
    if (plain.length + coded.length > 0)
      console.log(
        `FOUND ${name} length ${value.length} plain ${plain.length} base64 ${coded.length} in ${[...new Set([...plain, ...coded])].join(" ")}`,
      );
  }
}
const issuers = new Map<string, number>();
for (const { text } of files)
  for (const [, body = ""] of text.matchAll(
    /eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g,
  )) {
    const claims: unknown = (() => {
      try {
        return JSON.parse(Buffer.from(body, "base64url").toString());
      } catch {
        return null;
      }
    })();
    const issuer =
      typeof claims === "object" && claims !== null && "iss" in claims
        ? String(claims.iss)
        : "no issuer";
    issuers.set(issuer, (issuers.get(issuer) ?? 0) + 1);
  }
console.log("issuers of tokens", JSON.stringify([...issuers]));
for (const prefix of [
  "ghs_",
  "ghp_",
  "github_pat_",
  "sk_live",
  "sk_test",
  "whsec_",
  "nech_pat_",
  "BEGIN PRIVATE",
  "ACTIONS_",
])
  console.log(`prefix ${prefix} in ${where(prefix).length} files`);
console.log(`risky names ${risky}`);
process.exit(risky === 0 ? 0 : 1);
