# Changelog

The page `/changelog` tells people who use Nech what they can do now. `apps/web/src/content/changelog.ts` holds the entries.

## Does this change need an entry?

Write an entry when a person who uses Nech can notice the change. This includes a faster page, a corrected fault and a new right or limit.

These changes get no entry: tests, CI, documents for developers, a refactoring, and work on `nech.ai` alone. Add the number of the pull request to `NOT_NOTICED_BY_A_USER` in `apps/web/tests/changelog.test.ts`.

Do one of the two in your own pull request. No gate asks for it before the merge, and the next person gets the red test.

## Write the entry

1. Open the pull request as a draft, because the entry needs its real number.
2. Put the entry at the top of the UTC day of the merge. Add the day when it is missing.
3. Write the fields:

   | Field         | Rule                                                                                             |
   | ------------- | ------------------------------------------------------------------------------------------------ |
   | `id`          | Its own address, such as `channels-open-faster`. It never changes later                          |
   | `label`       | `New`, `Better` or `Fixed`. The newest entry stands at the top of its day, whatever its label is |
   | `title`       | What a person can do or see now, with no full stop. Never the title of the pull request          |
   | `text`        | One or two sentences                                                                             |
   | `points`      | Two at most, and only when a person must know more                                               |
   | `pullRequest` | The number of your pull request                                                                  |

4. Fetch `origin/main` and run `bun run docs:generate`. Without it, the entry before yours counts as a second open number, and the test fails.
5. Run `bun test ./apps/web/tests/changelog.test.ts`.

One pull request can have more than one entry, one for each thing that a person can do.

## Words

| Weak                                                                  | Good                                                  |
| --------------------------------------------------------------------- | ----------------------------------------------------- |
| "Rich Markdown, safe links and expandable messages"                   | "Messages show Markdown, code and tables"             |
| "Client ID Metadata Documents (CIMD) for OAuth clients"               | "Connect an MCP client that has its own web address"  |
| "Upgraded member feed, avatars, brand icons and connection providers" | Three entries, such as "See who wrote what, and when" |

- Prove each sentence in the code on `main`. An entry once promised a function that a later change removed.
- Do not write "faster" without a measurement.
- For a correction of access or privacy, say what is private now. Do not say how the fault worked.
- Write channel, thread, message and workspace with a small letter.

## When the test fails later

| Message                                  | What to do                                                         |
| ---------------------------------------- | ------------------------------------------------------------------ |
| "Move its entry to that day"             | The merge came after midnight UTC. Move the entry to the named day |
| "Run docs:generate, or correct a number" | Fetch `origin/main` and run the command again                      |
| "Write an entry in changelog.ts, or ..." | A merged pull request has no entry. Write it, or add its number    |
