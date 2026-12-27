# 0046. Each public page has one record, and the web page and its Markdown copy come from it

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0024 D8, 0034 D7

## Context

People, search engines and AI agents read `nech.ai`. An agent had to read HTML, because no page had a Markdown copy.
Only 11 of 34 pages had a Markdown source.
The page code guessed the role of a line from its text, so a legal clause once showed as a byline.

All pages had one typed date, and it was wrong after one day.
`/docs/api` was one HTML page of 6.16 MB. Googlebot reads the first 2 MB of a page.
Google ignores `llms.txt` and Markdown copies. They serve agents and people, and they do not change a rank.

## Decisions

### D1. Each public address has one typed record

`apps/web/src/content/` holds one `PublicDocument` for each address, and `PUBLIC_PATHS` lists the addresses.
Each record is a list of typed blocks. Long text is a prose block, and `parseRichText` reads it. The page reads its record one time. A note reads it again for its reading time, which counts the words of the copy.
The React view and the Markdown writer use the same parsed tree. Each of them ends with a `never` check, so a new kind of block does not compile until both can show it.

The metadata, JSON-LD, breadcrumb, sitemap, `llms.txt`, `llms-full.txt`, feed, copy control and prompt read the record too.
The home page keeps its own layout. Its record holds the words for the copy, and a test compares them with the page.

### D2. Each page has a Markdown address, and a request can also ask for Markdown

The address of a copy is the address of the page with `.md` at the end. The copy of the home page is `/index.md`.
Rewrites in `next.config.ts` lead these addresses to one static handler. The answer names the page as its canonical address.

`src/proxy.ts` gives the same copy at the page address when `connectFormatOf` returns `guide`.
The header must prefer `text/markdown` or `text/plain` to `text/html`, and it must not ask for JSON. When the quality values are equal, the first type wins. The invitation links use the same function (`ADR 0039 D2`).

The matcher starts the proxy only for a header that names one of these two types, and for the internal addresses `/md` and `/md-404`. These answer 404 in both formats, also with an escaped letter.

The proxy decodes an escaped letter, because Vercel does the same for a browser. So `/%74erms` gives the copy of `/terms`. It does not decode `%2F`, because that is a different address.
A missing page answers 404 in the format of the request.

Vercel keeps the two formats of one address apart in its cache. One preview with 79 pages got 474 requests in mixed order. Each answer had the correct format, also from the cache.

Vercel removes `Accept` from `Vary` on a static HTML page. A different shared cache in front of the site can therefore mix the formats.
The fallback is the `.md` address alone. To use it, remove the part of `src/proxy.ts` that answers with a copy. The part that hides the internal addresses stays. The runbook [Release rollout and rollback](../runbooks/rollout-rollback.md) gives the steps.

### D3. The API reference is an index and one page for each group of routes

`/docs/api` lists the routes, and `/docs/api/<group>` holds the parameters and the schemas of one group (amends `0024 D8`).
A response schema above 12,000 characters stays in the OpenAPI file, and the page links to that file.
No HTML page is above 2,000,000 bytes. The descriptions of the MCP tools and the CLI commands are in `<main>` of the first HTML.
The Markdown copies of `/docs/mcp` and `/docs/cli` are an index. Their schemas are at `/docs/mcp/full.md` and `/docs/cli/full.md`.

### D4. The date of a page moves only when its words change

`bun run docs:generate` writes `page-dates.generated.ts`, with a digest of the words and a date for each page.
It compares the words with `main`. A change of layout, or an edit that somebody undoes, moves no date.
The page, JSON-LD, sitemap, Markdown copy and feed read this date.

- A comparison shows "Last checked" and "Last updated". A person sets the first date in the record after they compare the sources again. The second date comes from the generated file.
- An update note shows "Published". It also shows "Last updated" when its words are from a later day.
- The changelog shows "Last change", which is the day of its newest entry. This page has no row in the generated file, because each pull request then changes the same row.
- Each other page shows "Last updated".

A list that each pull request changes makes a conflict in all other open pull requests. So the entries of the changelog stand in the order of their names, and the page groups them by day.
The tests read the merged pull requests from git. An entry can stand one day beside its merge.

After a deploy, `tooling/index-now.ts` tells search engines only about addresses with new words.
It compares the digests with the newest deploy that announced its pages. When it cannot read the list of the present deploy, it sends nothing. A refused post does not fail the deploy, and the next deploy sends the same addresses again.
When none of the last 30 successful deploys announced its pages, it sends all addresses. It does this too when the list of the last announced deploy has an earlier form.

### D5. Each page has its own share image

The image at `/share/pages/<address>` shows the title of its page and one cord drawing for its kind (amends `0034 D7`).
The home page and the portal keep the images of `0034 D7`. The preview of an invitation stays the same for each token.
No page names `/share/docs` and `/share/<agent>` now. These addresses stay, because people already shared links with them, and a chat can load an image again.

## Domain and effects

Terms. Public Page, Agent Preset, Status Page

None. `docs/plans/public-pages-for-agents.md` holds the executable domain block and the laws.

## Consequences

- A new page needs an address, a record and a route file. The type check names what is missing.
- A person who changes the words of a page runs `bun run docs:generate`, or a test fails.
- The same command writes the list of merged pull requests from `main`. A test then asks for a changelog entry for each one, or for its number on the list of changes that people do not notice.
- No gate runs this command. A pull request can merge with no entry, and the test sees that only after the next run of the command.
- A pull request with a rebase merge, or with no number in its commit subject, never comes on this list.
- A change of `connectFormatOf` changes the invitation links and the public pages at the same time.
- Vercel refuses an address with a malformed percent escape before our code runs. It answers 400 with plain text in both formats.
- The local server does not decode an escape for a browser. There `/%74erms` gives a browser 404 and gives a client that asks for Markdown the copy.
- A copy that leaves the site does not change later. Each copy has its address and its date at the top.

## Alternatives considered

- One Markdown file for each page. Rejected because the guides and the references come from typed data, and only 11 of 34 pages had such a file.
- A walk over the React elements that writes the Markdown. Rejected because it lost the text of the recipes, and no type error showed it.
- A pattern for the `Accept` header in the rewrites, with no proxy. Rejected because it gave the wrong format for 8 of 20 test headers.
- One page for the full API, as before. Rejected because its end is after the part that Googlebot reads. One full Markdown file of the API has 2.28 MB, which is too large for an agent.
- One typed date for all pages. Rejected because it was wrong after one day.
