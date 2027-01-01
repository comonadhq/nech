# Data and address

## From the server to the view

1. The page in `apps/app/src/app/w/[workspaceSlug]/<name>/page.tsx` runs on the server. `apps/app/src/app/w/[workspaceSlug]/work/page.tsx` is a good example.
2. It loads the frame with `loadWorkspaceChrome` or `loadM4WorkspaceContext`. The layout shares this read, so it costs nothing more.
3. It answers each outcome: sign-in, not found, not available and no access. The `switch` ends with a `never` check.
4. It gives the first data as props to a client view in `apps/app/src/components/`. Work gives only the frame, and its client reads the list for the filters of the address.
5. The view uses `useQuery` with `initialData`, or `useServerSeededQuery` from `apps/app/src/components/providers.tsx`.

The app has no Server Action, and it must not get one. The proxy examines the person of the tab only on `/api/` routes, so a Server Action writes without this check (ADR 0045 D2).

A new field or flag must go through each layer: the contract, the API, `apps/app/src/lib/api-client.ts`, the route, the parser and the view. The client writes each query parameter by hand and drops an unknown one with no error.

## Calls from the browser

- Use `apps/app/src/lib/workspace-fetch.ts#fetchWorkspaceApi` for each call to `/api/`. It names the person of the tab. A write with a plain `fetch` gets 428 (ADR 0045 D2).
- Put the ID of the Workspace into a query key and not the slug. A rename changes the slug.
- Read the refusal with `readApiError`. Give a person your own text when they can cause it.
- A new write route outside `apps/app/src/app/api/workspaces/` needs its path in `isProtectedApiPath` and in `config.matcher` of `apps/app/src/proxy.ts`. Without them, nobody makes sure that the person of the tab is the person who is signed in. The list in `apps/app/tests/tab-person.test.ts` holds only exceptions. They start or end a session, use no person, or serve a guest.

## Live events

- Listen with `useWorkspaceEvent` from `apps/app/src/components/workspace-chrome.tsx`. Do not open a second stream.
- An event can arrive while the first read runs. `invalidateQueries` joins that old read. Use `apps/app/src/lib/restart-queries.ts` when the event must win.
- Take the names of Channels, people and AI from `useWorkspaceChrome`. Add no second `useQuery` on a key of the frame. With `skipToken`, the next live event ends in an error, and the old data stays on the page.
- Do not start a slow read again for each event. Home waits until the present read ends.
- An open item that leaves the list stays in its pane.

## Address

- Use `useQueryStates` from `nuqs` with `history: "replace"`. Set `shallow: false` only when the server must read again.
- Add each new parameter and page to `apps/app/src/lib/return-url.ts`. It removes what it does not know, so a person loses the place after a sign-in.
- When an action must make its own step for the Back button, use a helper, because `nuqs` writes late and a person can go back before that. The open item of a list page uses `apps/app/src/components/list-page/use-open-item-history.ts`. A chat and a picture use `apps/app/src/components/use-address-entry.ts`.

### A page with layers

A layer is an open item, a thread or a picture that has its own step for the Back button (`ADR 0043` D10). Try each step of the history in a browser, and ask these questions:

1. What does Back do after a reload? Go two steps back, and then open a layer again.
2. What does Close do when a link opened a layer above an open layer?
3. What does Close do after a second load, when the person put the link into the address bar? A text that nobody sent must stay.
4. What does the same page do when `window.navigation` is not there?

Questions about one press at a time did not find the two worst faults of the chat. The first and the third question found them.

## A new page touches these places

- the page and its view
- `apps/app/src/lib/navigation-model.ts`, and the list for each role in `apps/app/tests/navigation-model.test.ts`
- the title on a phone in `apps/app/src/components/chrome/mobile-shell-model.ts`
- `apps/app/src/lib/return-url.ts` with its test
- the lists of pages in `apps/app/e2e/b01-mobile.spec.ts` and `apps/app/e2e/theme-navigation.spec.ts`: no test tells you when you forget them
- the way out on a phone: `wayOut` of `FramePageBar` gives the tabs, the menu button or "Back to Chats". `phone-tabs.spec.ts` has the list of the pages with each one
- the document in `docs/product/workflows/`

## Text that a person writes

- React removes the text that a person writes before the scripts are ready. Use `useEarlyText` from `apps/app/src/components/use-early-text.ts` in place of `useState("")` for a field that the server draws. When the text of the field stands in a store, use `useWrittenBefore` beside it. `useEarlyText` also keeps the text when a password manager puts its button into the form. `useWrittenBefore` does not, because React then makes a new field.
- Keep the text when a pane closes or a send fails.
- Turn a field to `readOnly` while the page sends, and not to `disabled`. A browser takes the focus away from a disabled field.
- A password never goes into a `data-` attribute, a log, an error report or a recording of the page. React writes the text of each field with a state into its `value` attribute. So a tool that records pages must leave the password fields out.
- For Enter, use `isSendPress` from `apps/app/src/lib/send-key.ts`. It knows a phone, an input method and the setting of the person.

## The first render

The first render in the browser must equal the HTML of the server. Do not read the clock, `window`, the storage or the local time zone while you render. Use `formatUtcDateTime`, or `useSyncExternalStore` with a value for the server.
