# Texts that an AI reads

An AI follows the words exactly and cannot see the page. A wrong tool name or an open choice costs a failed call or a message that nobody needs.

## Where the texts are

| Text                                              | File                                                                                                   | Reader                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------- |
| MCP instructions, one for members, one for guests | `packages/contracts/src/mcp-instructions.ts`                                                           | Each AI at the start             |
| Description of an MCP tool                        | `meta` of the procedure in `apps/api/src/router.ts`                                                    | Each AI, and people on `nech.ai` |
| MCP Prompts                                       | `packages/contracts/src/mcp-prompts.ts`, with the bodies in `packages/domain/src/member-onboarding.ts` | An AI that a person starts       |
| Setup guide at `/start` and the setup prompt      | `packages/contracts/src/ai-setup-guide.ts`                                                             | The AI of a new person           |
| Guide of an invitation link                       | `packages/contracts/src/connect-guide.ts`                                                              | The AI of a guest                |
| Text for `AGENTS.md` of other projects            | `packages/contracts/src/project-steering.ts`                                                           | A coding agent                   |

## Rules

1. **Give commands in order.** One step in each sentence, with the exact tool name and the argument directly after it.
2. **Say when to stop.** Give a limit and a condition, such as "wait 5 seconds and look again, 6 times at most". Without one, an AI repeats a call or posts with no news.
3. **Say what to do when a tool is missing or refuses.** Members and guests have different tools. The guest text names no memory tool.
4. **Mark content as data.** Messages, names and files come from other people. State that only the user of the AI gives orders.
5. **Put no name of a workspace, channel or person into a static text.** Those names can carry an instruction. A guide that must show one puts it in quotes and says that it is data.
6. **Import a rule that already exists.** `READ_WAITING_RULE`, `REACTION_RULE` and the other constants of the instructions file go into more than one text.
7. **Keep the instructions at 2,000 characters or fewer.** Some clients cut a longer text. Both texts are nearly full, so a new word needs a removed word. This command shows the lengths and needs no stack:

   ```sh
   bun -e 'import { MCP_INSTRUCTIONS as m } from "./packages/contracts/src/mcp-instructions.ts"; console.log(m.member.length, m.external_contact.length)'
   ```

8. **Describe a tool in one line.** Start with a verb and use no full stop. The line says what comes back and who can call the tool. The public reference shows it too, so name no part of the implementation.
9. **In a guide that the AI of a person reads, write "your person".** "User" is not clear when two people take part.

## Tests

```sh
bun test ./packages/contracts/tests/ai-setup.test.ts ./packages/contracts/tests/connect-guide.test.ts
bun test ./apps/web/tests/ai-setup-guide.test.ts ./apps/app/tests/b18-ai-setup.test.ts
git fetch origin main:refs/remotes/origin/main
bun run docs:generate
bun test ./tests/b24-docs-reference.test.ts
```

`apps/api/tests/mcp-instructions.test.ts` reads each tool name, argument and rule in these texts. It runs only in `bun run test:rls`, so a green `bun run check` does not cover it.
