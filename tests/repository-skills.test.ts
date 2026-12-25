import { describe, expect, test } from "bun:test";
import {
  bridgeProblem,
  headOf,
  markdownFiles,
  problemsOf,
  read,
  SHARED_STEPS,
  skillNames,
  SKILLS,
} from "../tooling/repository-skills";

describe("repository skills", () => {
  test("[control:skills-one-source] the folder of Claude Code is a link to the one source folder", () => {
    expect(bridgeProblem()).toBeUndefined();
  });

  test("[control:skills-link-repair] a normal file in place of the link gives the steps of the repair", () => {
    expect(bridgeProblem("AGENTS.md")).toContain(
      'On Windows, turn on Developer Mode, run "git config core.symlinks true", and then "git checkout -- .claude/skills".',
    );
  });

  test.each(skillNames())(
    "[control:skills-valid-head] %s has a head that each tool can read",
    (name) => {
      const text = read(`${SKILLS}/${name}/SKILL.md`);
      const head = headOf(text);
      expect(Object.keys(head).sort()).toEqual(["description", "name"]);
      expect(head.name).toBe(name);
      expect(name).toMatch(/^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/);
      const description = String(head.description);
      expect(description).toMatch(/^[^<>]{1,1024}$/);
      expect(description).toContain("Use ");
      expect(text.split("\n").length).toBeLessThan(500);
    },
  );

  test.each([...markdownFiles(SKILLS), SHARED_STEPS])(
    "[control:skills-no-decay] %s names only files, commands and decisions that exist",
    (file) => {
      expect(problemsOf({ path: file, text: read(file) })).toEqual([]);
    },
  );

  test("[control:skills-decay-found] a wrong name in a skill is a problem", () => {
    const text = [
      "Read `apps/web/src/content/no-such-page.ts` and `packages/ui/src/index.ts#NoSuchPart`.",
      "Read `src/content/registry.ts` and `tests/gates.test.ts:12`.",
      "Run `bun run no:such-script` and `bun run --cwd packages/supabase no-such-script`.",
      "Follow [the pairs](references/no-such-file.md), [a part](SKILL.md#no-such-part), ADR 9999 and ADR 0046 D99.",
      '`import { NoSuchView } from "../apps/app/src/components/no-such-view";`',
      "```sh",
      "bun test ./tests/no-such.test.ts",
      "```",
      "1. In a list:",
      "   ```sh",
      "   bun tooling/no-such-tool.ts",
      "   ```",
      "These are right: `apps/web/src/content/<name>.ts`, `bun run check:static`, ADR 0046 D4 and [the rules](SKILL.md).",
    ].join("\n");
    const [name = ""] = skillNames();
    expect(
      problemsOf({ path: `${SKILLS}/${name}/SKILL.md`, text }).sort(),
    ).toEqual([
      "ADR 0046 D99 has no heading in docs/adr/0046-one-record-for-each-public-page.md",
      "ADR 9999 does not exist",
      "apps/app/src/components/no-such-view is no module",
      "apps/web/src/content/no-such-page.ts does not exist",
      "package.json has no script no:such-script",
      "packages/supabase/package.json has no script no-such-script",
      "packages/ui/src/index.ts does not contain NoSuchPart",
      "src/content/registry.ts is not a path from the root of the repository",
      "tests/gates.test.ts:12 has a line number, which goes stale",
      "tests/no-such.test.ts does not exist",
      "the link SKILL.md#no-such-part leads to no heading",
      "the link references/no-such-file.md leads to no file",
      "tooling/no-such-tool.ts does not exist",
    ]);
  });

  test("[control:skills-in-agents-md] AGENTS.md gives each skill one row", () => {
    const listed = [
      ...read("AGENTS.md").matchAll(
        /^\| .+ \| \[`([a-z0-9-]+)`\]\(\.\/\.agents\/skills\/([a-z0-9-]+)\/SKILL\.md\) +\|$/gm,
      ),
    ].map(([, label, folder]) => {
      expect(label).toBe(folder);
      return folder;
    });
    expect(listed.sort()).toEqual(skillNames());
  });

  test("[control:skills-each-file-found] each reference file has a link in its SKILL.md", () => {
    const unlinked = skillNames().flatMap((name) => {
      const folder = `${SKILLS}/${name}`;
      const main = read(`${folder}/SKILL.md`);
      return markdownFiles(folder)
        .map((file) => file.slice(folder.length + 1))
        .filter((file) => file !== "SKILL.md" && !main.includes(`](${file}`));
    });
    expect(unlinked).toEqual([]);
  });
});
