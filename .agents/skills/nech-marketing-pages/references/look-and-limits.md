# Look and limits

`docs/plans/public-pages-for-agents.md` has the frame in numbers. `docs/adr/0034-marketing-brand-and-resend-waiting-list.md` has the brand scope. A text job changes nothing on this page.

## Brand

- **Type:** Familjen Grotesk for titles, Geist for text, Geist Mono for handles and code.
- **Grounds:** white for inner pages, dark Bakelite for code, Cobalt for the closing band. `apps/web/src/app/marketing.css` maps each ground.
- **Colour:** Cobalt is the only colour of an action. Use token classes such as `bg-surface` and `text-ink`, and never a hex value in a component.
- **Cords:** a docs page, a comparison, a list page, `/about` and `/support` get one still cord through `apps/web/src/components/page-frame/page-cord.tsx`. A note, a guide and the changelog have theirs in the text, and a legal page has none. Inner pages get no new motion and no dark theme.
- **Mark:** `packages/contracts/src/brand-mark.ts` is the only source. Run `bun run brand:generate` after a change, and never edit an icon file.
- **Size:** the size of a title belongs to the kind of page and not to the length of the text.

Controls come from `@nech/ui`, as in the app. Each `<form>` has `method="post"`. A button that must work with no script is a link that looks like a button.

## Limits that a test holds

| Limit                         | Value                                                  | Test                                  |
| ----------------------------- | ------------------------------------------------------ | ------------------------------------- |
| One line of text              | 83 characters or fewer at each width                   | `apps/web/e2e/page-walk.spec.ts`      |
| Sideways scroll               | 0 px at 390, 820, 1440 and 1920 px                     | `apps/web/e2e/page-walk.spec.ts`      |
| Accessibility                 | No WCAG 2 A or AA finding                              | `apps/web/e2e/page-walk.spec.ts`      |
| Distance                      | Each page is two links or fewer from the home page     | `apps/web/e2e/page-walk.spec.ts`      |
| HTML of a page                | Below 2,000,000 bytes, because Googlebot reads no more | `apps/web/e2e/page-walk.spec.ts`      |
| Scripts                       | See `apps/web/e2e/support/script-limits.ts`            | `apps/web/e2e/docs-scripts.spec.ts`   |
| Words in HTML and in Markdown | Equal, and in the same order                           | `apps/web/tests/public-pages.test.ts` |

The home page has almost no space left for scripts. Do not import a large module, such as the agent presets with their prompts, into a client component.

A visible text in `apps/web/src/components/public-page-view.tsx` needs the same words in `apps/web/src/lib/public-page/page-markdown.ts`. A new kind of block goes into both, and the type check names the places.

## Look at a page

No database and no API are necessary. Use a free port, because a different session can hold the default one.

```sh
cd apps/web
NEXT_PUBLIC_NECH_API_URL=http://127.0.0.1:9 NEXT_PUBLIC_NECH_WAITLIST_OPEN=true bunx --no-install next dev --hostname 127.0.0.1 --port <port>
```

The first value leads to a closed local address. Without it, the form of the waiting list talks to the live API. Never send that form.

Look at these before you say that the page is ready:

- 390 and 1440 px, and 320 px for a new part
- 200% zoom, and a phone on its side
- keyboard focus, which a sticky line must not cover
- print and forced colours, when you add a box, an icon or a colour: a shape with only a background disappears
- no script, when you add a control

Stop the server at the end. `next dev` can write an `AGENTS.md` and a build file into its folder. Do not commit them.
