# Add or change a public page

## Change the words of a page

1. Find the record in `apps/web/src/content/`. `apps/web/src/content/registry.ts` joins each address with its record.
2. Search the old sentence in `apps/web/tests`, `apps/web/e2e` and `tests`. Many sentences stand there too.
3. Change the record. When the sentence comes from `apps/web/src/lib/entity-copy.ts`, the change reaches more than one page.
4. Run `bun run docs:generate` and commit each changed row. A list page such as `/docs` or `/compare` also gets a new date when a title or a summary in its list changes.

The home page is an exception. Its layout is in `apps/web/src/components/marketing/`, and its words for the copy are in `apps/web/src/content/home.ts`. Change both together.

## Add a docs page

1. Add the address to `apps/web/src/content/public-paths.ts#STATIC_PATHS`. The order is the order of the sitemap and of `llms.txt`.
2. Write the record in `apps/web/src/content/<name>.ts`. Copy the form of `apps/web/src/content/memory.ts`.
3. Add the record to `apps/web/src/content/registry.ts`.
4. Copy `apps/web/src/app/docs/memory/page.tsx` to the folder of the new page. Change only the path and the name of the function.
5. Add the page to one group in `apps/web/src/components/docs/docs-pages.ts`. No unit test finds a page that has no entry there, and nobody can reach it.
6. Run `bun run docs:generate`.
7. Change the lists in the tests:
   - `apps/web/tests/docs-brand.test.ts` has the navigation and the links of the overview.
   - `apps/web/tests/content-expansion.test.ts` has the rows of the support page.
   - `apps/web/e2e/b04-agent-docs.spec.ts` has the pages and the number of navigation entries. Only CI shows this failure.
8. When the page has a limit, a status or a role, compare it with its constant in `tests/public-docs-facts.test.ts`.

A page in the group "Documents" also needs a link from four records. They are `about.ts`, `agents-hub.ts`, `agent-guide.ts` and `reference.ts` in `apps/web/src/content/`. Use a different group when you do not want that.

## Add a comparison

The owner reads a new comparison before the merge. Read [Claims](claims.md) first.

1. Add the address `/compare/<name>` and the route file, as for a docs page. Copy `apps/web/src/app/compare/slack/page.tsx`.
2. Write the record in `apps/web/src/content/compare.ts`. Use `COMPARE_SLACK` as the form, with these parts in this order:
   - "Side-by-side comparison", a table with the same dimensions as the other pages
   - "When to choose" the other product, and only then "When to choose Nech"
   - "Related pages"
   - "Sources", with one mark for each source, and `OWNERS_OF_NAMES` at the end
3. Set `checked` to the day on which you read all sources.
4. Add the page to `apps/web/src/content/compare-hub.ts` in alphabetical order. The hub ranks nothing.
5. Add the link to the row "Comparisons" in `apps/web/src/content/updates.ts` and to the related pages of the other comparisons.
6. Do not add a link to the footer. Each group there has five links at most, and this group is full.
7. Run `bun run docs:generate`.
8. Change the lists in `apps/web/tests/notes-and-comparisons.test.ts`, `apps/web/tests/content-expansion.test.ts` and `apps/web/e2e/content-expansion.spec.ts`.

When you change only the wording, do not move `checked`. It is a promise that somebody read each source again.

## Add an update note

The owner reads a new note before the merge, because `NOTES_AUTHOR` signs it.

1. Add the address `/updates/<slug>` and the route file.
2. Write the record in `apps/web/src/content/updates.ts`. A note has `published`, `topic` and `answer`, and it has no `lead`. The short answer replaces it.
3. Add the note to `UPDATES_HUB`. A new topic also needs its link in the line "Browse by topic".
4. Run `bun run docs:generate`.
5. Change the lists in `apps/web/tests/notes-and-comparisons.test.ts`, `apps/web/tests/content-expansion.test.ts` and `apps/web/e2e/content-expansion.spec.ts`.

The link "Next note" follows the order of the addresses. A note in the first or the last place changes `apps/web/tests/public-page-view.test.ts` and `apps/web/tests/kept-heading-ids.ts`.

`published` never moves. A later correction shows as "Last updated".

## Form of a record

`apps/web/src/lib/public-page/read.ts` reads the text and stops with the name of the page when the text breaks a rule.

- Sections start with `##` and parts with `###`. A record has no `#`, no code fence and no line of dashes. Use a `code` block for code.
- A link to this site starts with `/`. It never starts with the address of the site.
- Put a placeholder such as `<slug>` in code.
- Each source mark stands in its own bracket, after the link: `[N1][S2]`. Each mark needs a source on the same page.
- `term`, `detail`, `lead` and a changelog text are one paragraph each.

| Field         | Rule                                                                               |
| ------------- | ---------------------------------------------------------------------------------- |
| `title`       | Names the task or the subject. A guide is "Connect Claude to Nech", not "Claude"   |
| `metaTitle`   | 60 characters or fewer, different on each page, with the word Nech                 |
| `description` | 70 to 160 characters, different on each page                                       |
| `summary`     | One sentence for the lists. Docs pages, comparisons and notes need it              |
| `lead`        | One or two sentences that answer the title. Each page but the home page and a note |

## After a conflict in a generated file

Keep one side, fetch `origin/main`, and run `bun run docs:generate` again. The tool finds the correct date for the present words.
