---
name: nech-marketing-pages
description: Public pages of nech.ai in apps/web. Use when you add or change a marketing page, documentation page, comparison with another product, update note, changelog entry, the home page, the footer, page dates, SEO data, Markdown copies, llms.txt or a claim about Nech. Also use it when a product change makes a public page wrong.
---

# Public pages of nech.ai

People, search engines and AI agents read the same pages. Each address has one typed record. The web page, the Markdown copy, the dates, the search data, the feed and the share image all come from it (ADR 0046). So most work is one record, one generated file and a few lists in tests.

Nech lets the AI of different people and companies know what happens and ask each other, so that people do less routine. Software teams are one group of readers and not the main one. Take examples from everyday work first, such as an offer, an invoice or a customer mail. The skill [nech-product-texts](../nech-product-texts/SKILL.md#the-first-question) has the first question for each text.

The most frequent fault here is a false sentence. More than twenty review findings had this cause, and no gate finds a new one.

## Steps

1. **Find the job.**

   | Job                                             | Read                                                    |
   | ----------------------------------------------- | ------------------------------------------------------- |
   | Change words on a present page                  | [Pages](references/pages.md#change-the-words-of-a-page) |
   | Add a docs page, a comparison or an update note | [Pages](references/pages.md)                            |
   | Say what a merged change gives to people        | [Changelog](references/changelog.md)                    |
   | Write a claim about Nech or a different company | [Claims](references/claims.md)                          |
   | Change a part, a size, a colour or the frame    | [Look and limits](references/look-and-limits.md)        |

2. **Ask the owner first** when the job is in the [table of owner decisions](#what-the-owner-decides).
3. **Write the record** in `apps/web/src/content/`. The route file has no words. Take the words from the skill [nech-product-texts](../nech-product-texts/SKILL.md).
4. **Prove each sentence** in the code of today, with the rules in [Claims](references/claims.md).
5. **Write the generated files.** The date of a page moves only when its words change.

   ```sh
   git fetch origin main:refs/remotes/origin/main
   bun run docs:generate
   ```

6. **Read the page as an agent gets it.** This command needs no server:

   ```sh
   bun -e 'import { publicPage } from "./apps/web/src/lib/public-page/page.ts"; import { pageMarkdown } from "./apps/web/src/lib/public-page/page-markdown.ts"; console.log(pageMarkdown(publicPage("/docs/memory")))'
   ```

7. **Look at the page** when more than words changed, at 390 and 1440 px. [Look and limits](references/look-and-limits.md#look-at-a-page) says how.
8. **Run the [tests](#tests)**, then finish with [from a branch to a pull request](../../../docs/agents/finish-a-change.md).

## What the owner decides

| Subject                                                                       | What an agent can do alone                                             |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| A new comparison page, or a new claim about a different company               | Write it with a source and a date. The owner reads it before the merge |
| A new update note, because it has the name of the founder                     | Write it. The owner reads it before the merge                          |
| A new sentence with the promise of Nech, or a new claim about time or routine | Write a draft. The owner sees the text first                           |
| Words of `/terms` and `/privacy`                                              | Nothing. A test holds a digest of the words                            |
| The home page: design, animation, sections                                    | Correct a false word, and show the old and the new text                |
| An address that changes or goes away                                          | Nothing. Search engines and people already have the links              |
| A promise about security, residency or a certificate                          | Repeat only what [Claims](references/claims.md) permits                |
| Analytics for a new event                                                     | Nothing. The privacy notice must name it first                         |

## Rules, with the reason

- **Put a role in a typed field.** Never decide from the words of a line how it looks. A pattern once turned the acceptance clause of the terms into small grey text on the live site.
- **Write no copy by hand.** The Markdown copy, `llms.txt`, the sitemap, the feed, JSON-LD and the share image come from the record.
- **Answer the title in the first two sentences.** Name the product there. A person, a search engine and an agent often read no more.
- **Keep facts that repeat in one constant.** `apps/web/src/lib/entity-copy.ts` has the sentences about Nech, sign-in, licences and residency. One false sentence once stood in seven files.
- **Type no count.** Tools, commands, guides and API groups change each week. Take the number from the reference, or leave it out.
- **Keep each published heading address.** When a title changes, add its old id to `headingIds` in the record.
- **Do not sell the Markdown copies as SEO.** Google ignores `llms.txt` and these copies. They help agents and people. Search gets better through clear answers in HTML, honest dates and linked sources.
- **Add no FAQ, rating or offer markup.** The page data says only what the page shows.
- **Correct the public page in the pull request that changes the product.** After a change of a role, a limit or a label, search `apps/web/src/content/` for the old rule.

## What the owner likes

- The home page with its cords and its animation. Protect it.
- One calm design for all inner pages: white, one still cord for each kind of page, and no new motion.
- A changelog about what a person can do, and not about pull requests.
- Honest text with sources, and a copy of each page for agents.

A new page copies the approved look of its kind. A new variant of a page is a design decision and needs pictures for the owner.

## Tests

Run the files for your job first. Each failure names the list or the number to change.

```sh
bun test ./apps/web/tests/public-pages.test.ts ./apps/web/tests/page-metadata.test.ts
bun test ./apps/web/tests/content-expansion.test.ts ./apps/web/tests/document-pages.test.ts
bun test ./apps/web/tests/docs-brand.test.ts ./apps/web/tests/marketing-legal.test.ts
bun test ./apps/web/tests/notes-and-comparisons.test.ts ./apps/web/tests/public-page-view.test.ts
bun test ./apps/web/tests/shared-facts.test.ts ./apps/web/tests/old-words.test.ts
bun test ./tests/public-docs-facts.test.ts ./tests/written-docs-facts.test.ts
```

The browser tests of the website run in CI. They also hold two lists that no unit test shows, and [Pages](references/pages.md) names them.
