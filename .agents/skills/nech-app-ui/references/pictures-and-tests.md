# Pictures and tests

## Pictures with no database

Git ignores the folder `.scratch`. Write a file there that has the view as its default export:

```tsx
import { RequestsPanel } from "../apps/app/src/components/m4-requests-client";

export default (
  <RequestsPanel
    workspaceSlug="acme"
    viewerParticipantId="10000000-0000-4000-8000-000000000001"
    canManageWorkspace
    conversations={[]}
    participants={[]}
    initialRequests={[]}
    initialSelectedRequestId={null}
  />
);
```

Then run the tool:

```sh
bun tooling/view-pictures.ts .scratch/view.tsx .scratch/pictures
```

It makes four pictures: light and dark, at 1440 and 390 px. It names each accessibility finding and each sideways scroll, and it ends with 1 when it finds one. Open the pictures, because the tool cannot see an ugly page.

Take one set for each state:

- no data
- many rows, with a name of 120 letters without a space
- the open item
- a person who has no rights here

The picture is the first render of the server. It has no click, no open menu, no focus and no live data. A view that reads in the browser shows its loading state, so take the inner part with props. Say in the pull request what you did not see.

Compare with the picture from before your change. The person who reads the pull request needs both.

## Unit tests

- A rule in `apps/app/src/lib/` gets a plain test of the function.
- A view gets `renderPage` from `apps/app/tests/render-page.ts`, and the test reads the HTML. `apps/app/tests/connection-access.test.ts` shows the form.
- Make each new test fail one time with a planted fault. Many tests of earlier changes compared a value with itself.
- Some tests search for the text of a source file. Before you move or rename code, search the name of the file in `tests`, `apps` and `packages`. Tests of the website and of the API read files of the app too.

After a new page, title or parameter:

```sh
bun test ./apps/app/tests/navigation-model.test.ts ./apps/app/tests/share-images.test.ts
bun test ./apps/app/tests/return-url.test.ts ./apps/app/tests/b21-navigation.test.ts
```

## Browser tests

They need a [local stack](../../../../docs/agents/finish-a-change.md#local-stack), and the runner uses three ports from 3700. It stops when nobody names the stack, or when one of these ports is in use. `NECH_E2E_FIRST_PORT=3730` gives it different ports. Do not use a stack of a different session.

```sh
bun run with-stack bun run test:e2e:ui --part=app-1 --shard=1/1 home-reports
```

The last word is the name of the spec file. Without `--part`, the runner also builds and tests the website. After a visible change, run `theme-navigation` and `b01-mobile` too. They look at the pages in their lists, and Home is not there. For Home, run `home-reports`.

When you write a browser test:

- Import `test` from `apps/app/e2e/support/harness.ts` and not from Playwright. Close your own context with `closeContext`.
- Wait until the page is live before the first click. `realtime-status` shows "Live". A click before that does nothing.
- Hold an answer with `page.route` to test an order. Use no fixed wait.
- Make IDs and times of the sample data one time, outside the route handler.
- Call `leaveBeforeSessionEnds(page)` before a test ends a session.
- Give each guest its own address with `redeemInvitation` of the harness. The API limits joins for one address.
- Call `assertZeroAxeViolations` for each new state, in both themes and at both widths.

A red browser test is often a race in the test and not a fault of the page. Prove which one it is before you change either.

CI keeps the files of each failed browser test for 7 days: the trace, the last picture and the text of the page. Read `error-context.md` first, because it needs no browser.

```sh
gh run download <run> --repo comonadhq/nech --pattern 'failed-browser-tests-*' --dir .scratch/failed
bunx --no-install playwright show-trace <path of the trace.zip>
```

Close a browser context only with `closeContext` of the harness. Another close in a `finally` hides the first error of the test.
