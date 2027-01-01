# Changelog

The page `/changelog` tells people who use Nech what they can do now. `apps/web/src/content/changelog.ts` holds the entries.

## Does this change need an entry?

Write an entry when a person who uses Nech can notice the change. This includes a faster page, a corrected fault and a new right or limit.

These changes get no entry: tests, CI, documents for developers, a refactoring, and work on `nech.ai` alone. Add the number of the pull request to `apps/web/tests/changes-without-entry.ts`, with a short name for the change.

Do one of the two in your own pull request. The CI asks for it before the merge.

## Write the entry

1. Open the pull request as a draft, because the entry needs its real number.
2. Put the entry at its place in the order of the `id`. So two pull requests seldom write at the same place. The page groups the entries by day, with the newest pull request first.
3. Write the fields:

   | Field         | Rule                                                                                    |
   | ------------- | --------------------------------------------------------------------------------------- |
   | `id`          | Its own address, such as `channels-open-faster`. It never changes later                 |
   | `date`        | The UTC day of the merge. One day beside it is fine, such as after a merge at midnight  |
   | `label`       | `New`, `Better` or `Fixed`                                                              |
   | `title`       | What a person can do or see now, with no full stop. Never the title of the pull request |
   | `text`        | One or two sentences                                                                    |
   | `points`      | Two at most, and only when a person must know more                                      |
   | `pullRequest` | The number of your pull request                                                         |

4. Fetch `origin/main` and run `bun test ./apps/web/tests/changelog.test.ts`. The test reads the merged pull requests from git.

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

| Message                                  | What to do                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| "Move its entry to that day"             | The merge is more than one day away. Change the `date` to the named day    |
| "Fetch origin/main, or correct a number" | Fetch `origin/main`. When the test stays red, a number is wrong            |
| "Write an entry in changelog.ts, or ..." | A pull request has no entry. Write it, or add its number to the other list |
