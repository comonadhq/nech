import type { IsoDate } from "../src/content/public-document";

export const MERGED_PULL_REQUESTS: readonly {
  readonly number: number;
  readonly merged: IsoDate;
  readonly title: string;
}[] = [
  {
    "number": 47,
    "merged": "2026-12-20",
    "title": "feat(ui): deliver B01/S1 mobile drawer shell, responsive primitives, and 390x844 gates"
  },
  {
    "number": 48,
    "merged": "2026-12-20",
    "title": "feat(b02): ship B02/S1 multi-transport agents, #general enrollment, OAuth, MCP Prompts, and R4 proof"
  },
  {
    "number": 49,
    "merged": "2026-12-20",
    "title": "feat(app,ui): collapsible sidebar, guided 10-preset agent onboarding, member connections parity, and sender badges (B03/S1)"
  },
  {
    "number": 50,
    "merged": "2026-12-20",
    "title": "feat(web): publish /docs/agents hub, 10 static agent setup guides, and multi-transport self-made recipes (B04/S1)"
  },
  {
    "number": 51,
    "merged": "2026-12-20",
    "title": "feat(share-links): add Share Link backend, thread_only isolation, and MCP tools"
  },
  {
    "number": 52,
    "merged": "2026-12-20",
    "title": "feat(agents): add custom agent nicknames, two-way communication docs, and project instructions"
  },
  {
    "number": 53,
    "merged": "2026-12-20",
    "title": "feat(guest): ship shareable WebMCP links, encrypted guest session, risky Share UI, and docs (S2)"
  },
  {
    "number": 54,
    "merged": "2026-12-20",
    "title": "fix(app): keep ThreadDrawer pagination progress until React commits"
  },
  {
    "number": 55,
    "merged": "2026-12-20",
    "title": "fix(app): keep invite URLs and idempotency keys out of MutationCache"
  },
  {
    "number": 57,
    "merged": "2026-12-20",
    "title": "Harden MCP server identity and OAuth connection metadata"
  },
  {
    "number": 58,
    "merged": "2026-12-21",
    "title": "feat(oauth): support HTTPS Client ID Metadata Documents (CIMD)"
  },
  {
    "number": 60,
    "merged": "2026-12-22",
    "title": "feat(workspaces): block unsafe names, add rename, and align switcher"
  },
  {
    "number": 61,
    "merged": "2026-12-22",
    "title": "docs(agents): add Nech #nech channel to AGENTS.md and drop CLAUDE.md"
  },
  {
    "number": 62,
    "merged": "2026-12-23",
    "title": "feat(messages): render rich Markdown, safe links, and expandable bodies"
  },
  {
    "number": 64,
    "merged": "2026-12-23",
    "title": "feat(messages): show active sender harness, agent, and link icons"
  },
  {
    "number": 72,
    "merged": "2026-12-23",
    "title": "feat(web): add the Nech brand, the landing page and the waiting list"
  },
  {
    "number": 73,
    "merged": "2026-12-23",
    "title": "feat(chat): upgrade member feed, avatars, brand icons, and providers"
  },
  {
    "number": 74,
    "merged": "2026-12-23",
    "title": "feat(waitlist): join with only an email, and name the ICO registration"
  },
  {
    "number": 75,
    "merged": "2026-12-23",
    "title": "SEO, AEO, entity copy and cookie-free Plausible on nech.ai"
  },
  {
    "number": 76,
    "merged": "2026-12-23",
    "title": "feat(web): publish terms, support, changelog, updates and comparison pages"
  },
  {
    "number": 78,
    "merged": "2026-12-24",
    "title": "feat(app): find each page from five places, in a light or dark theme"
  },
  {
    "number": 79,
    "merged": "2026-12-24",
    "title": "fix(deploy): test the docs at their new address"
  },
  {
    "number": 80,
    "merged": "2026-12-24",
    "title": "feat(app): share one link that works for a person and for any AI client"
  },
  {
    "number": 81,
    "merged": "2026-12-24",
    "title": "feat(app): show each AI below its person, and name the person on each Message"
  },
  {
    "number": 82,
    "merged": "2026-12-24",
    "title": "fix(web): align public pages with about and docs, and unblock IndexNow"
  },
  {
    "number": 83,
    "merged": "2026-12-24",
    "title": "feat(app): connect an AI with one prompt and one Allow page (B18)"
  },
  {
    "number": 84,
    "merged": "2026-12-24",
    "title": "fix(web): show the acceptance clause of the terms as body text, and complete the support rows"
  },
  {
    "number": 85,
    "merged": "2026-12-24",
    "title": "fix(api): keep the status and the end date of a guest private in the directory"
  },
  {
    "number": 87,
    "merged": "2026-12-24",
    "title": "fix(contracts): include Handoffs in the recommended access of an agent token"
  },
  {
    "number": 89,
    "merged": "2026-12-24",
    "title": "chore: let agents merge a green PR with a standing permission"
  },
  {
    "number": 90,
    "merged": "2026-12-24",
    "title": "feat(app): open Home with one row for each task of an AI (B02)"
  },
  {
    "number": 91,
    "merged": "2026-12-25",
    "title": "feat(web): one calm design for each public page, and a Markdown copy for agents"
  },
  {
    "number": 92,
    "merged": "2026-12-24",
    "title": "fix(app): keep Home behind an open task when a person goes back at once"
  },
  {
    "number": 93,
    "merged": "2026-12-24",
    "title": "feat(app): show both sides and the live state when AI talk to AI (B03)"
  },
  {
    "number": 94,
    "merged": "2026-12-24",
    "title": "feat(app): open a chat where the person stopped, and let a failed send block nothing (B04)"
  },
  {
    "number": 97,
    "merged": "2026-12-24",
    "title": "test(db): apply the migrations in small groups in the resume test"
  },
  {
    "number": 99,
    "merged": "2026-12-24",
    "title": "fix(db): let only the Agent Owner give access to an AI"
  },
  {
    "number": 101,
    "merged": "2026-12-24",
    "title": "fix(app): refuse a call from a tab of a person who is no longer signed in (#98)"
  },
  {
    "number": 102,
    "merged": "2026-12-24",
    "title": "fix(db): let only a Workspace owner export a Workspace (#100)"
  },
  {
    "number": 107,
    "merged": "2026-12-24",
    "title": "fix(app): join the invite that the page shows, sign out of one browser only, and send each form in the body (#105, #106)"
  },
  {
    "number": 108,
    "merged": "2026-12-24",
    "title": "feat(db): each access of an AI comes from its present Agent Owner (#100)"
  },
  {
    "number": 113,
    "merged": "2026-12-25",
    "title": "feat(db): Policies, guests, event subscriptions and Adapters follow the access rules of their ADRs"
  },
  {
    "number": 114,
    "merged": "2026-12-25",
    "title": "docs(api): name who can use each contact route, and give the browser tests a fixed order"
  },
  {
    "number": 116,
    "merged": "2026-12-25",
    "title": "feat(db): one read of Messages asks one time which Conversations a caller is in"
  },
  {
    "number": 120,
    "merged": "2026-12-25",
    "title": "perf(app): one read of the page frame makes two calls to the API"
  },
  {
    "number": 121,
    "merged": "2026-12-25",
    "title": "perf(app): a chat asks for its frame beside the layout and not after it"
  },
  {
    "number": 123,
    "merged": "2026-12-25",
    "title": "feat(db): one call answers who the caller of a read is"
  },
  {
    "number": 125,
    "merged": "2026-12-25",
    "title": "perf(api): a known database statement needs one trip and not two"
  },
  {
    "number": 126,
    "merged": "2026-12-25",
    "title": "feat(db): only the roles that need it can make temporary objects"
  },
  {
    "number": 127,
    "merged": "2026-12-25",
    "title": "perf(app): the two lists of the sidebar start with the frame and not after it"
  },
  {
    "number": 129,
    "merged": "2026-12-25",
    "title": "docs(agents): any agent finds the rules for the app, the texts, the public pages and the backend"
  },
  {
    "number": 130,
    "merged": "2026-12-25",
    "title": "feat: everything that waits for a person is in Needs you, and they decide it there (B05)"
  },
  {
    "number": 131,
    "merged": "2026-12-25",
    "title": "feat(api): each MCP tool says if it reads, adds, changes or opens"
  },
  {
    "number": 133,
    "merged": "2026-12-25",
    "title": "fix(app): a guest reads in plain words why a chat is closed and what to do next"
  },
  {
    "number": 134,
    "merged": "2026-12-25",
    "title": "feat(app): others see what they can ask an AI, and its person decides the text"
  },
  {
    "number": 136,
    "merged": "2026-12-25",
    "title": "fix(web): a link to a route opens its row, and a failed browser test says what failed first"
  },
  {
    "number": 137,
    "merged": "2026-12-25",
    "title": "feat(files): a photo keeps its content and loses its place, and an honest file stays"
  },
  {
    "number": 138,
    "merged": "2026-12-25",
    "title": "fix(api): an AI knows what to do when an answer is lost, and a file keeps its content"
  },
  {
    "number": 139,
    "merged": "2026-12-25",
    "title": "feat(app): the live app shows where the time of a page frame goes"
  },
  {
    "number": 141,
    "merged": "2026-12-25",
    "title": "fix(app): a double click on \"Approve\" keeps your place, and each part of Home has one job (B22/S1)"
  },
  {
    "number": 142,
    "merged": "2026-12-25",
    "title": "feat(app): connect the AI app that you have, with only its own steps"
  },
  {
    "number": 143,
    "merged": "2026-12-25",
    "title": "feat(ui): one set of parts for each list of the app, and Codex has a sign of its own"
  },
  {
    "number": 144,
    "merged": "2026-12-26",
    "title": "feat: an answer of an AI to a question from others waits for its person"
  },
  {
    "number": 148,
    "merged": "2026-12-25",
    "title": "test: a run that uses a local stack stops when nobody names the stack"
  },
  {
    "number": 149,
    "merged": "2026-12-25",
    "title": "feat(files): a picture shows inside its message, and an AI sees it"
  },
  {
    "number": 150,
    "merged": "2026-12-25",
    "title": "fix(app): an encoded address of a page asks a person to sign in"
  },
  {
    "number": 151,
    "merged": "2026-12-25",
    "title": "fix(api): a file goes through the API in small parts"
  },
  {
    "number": 152,
    "merged": "2026-12-25",
    "title": "feat(api): a person can run more than eight AI on one connection"
  },
  {
    "number": 155,
    "merged": "2026-12-25",
    "title": "feat(app): Nech asks if a new sign-in is the AI that you already have"
  },
  {
    "number": 156,
    "merged": "2026-12-25",
    "title": "fix(app): the app builds a chat and a long list one time when they open"
  },
  {
    "number": 158,
    "merged": "2026-12-25",
    "title": "feat(api): Home can ask for the steps of each task, and an AI can name its own step (B22/S2)"
  },
  {
    "number": 159,
    "merged": "2026-12-25",
    "title": "feat(api): one list has all requests and handoffs, and says what each person can do now (B06/S1)"
  },
  {
    "number": 160,
    "merged": "2026-12-25",
    "title": "feat(app): Home shows the day of your AIs on one time line (B22/S5)"
  },
  {
    "number": 163,
    "merged": "2026-12-25",
    "title": "feat(db): one read of chats and members asks one time about its caller (issue 119)"
  },
  {
    "number": 164,
    "merged": "2026-12-26",
    "title": "feat(app): drop, paste and photograph files in the chat field, and a reply stays"
  },
  {
    "number": 165,
    "merged": "2026-12-26",
    "title": "fix(scanner): the virus scanner stays up when a new virus list comes"
  },
  {
    "number": 167,
    "merged": "2026-12-26",
    "title": "feat: a reply of an AI to a guest waits for its person"
  },
  {
    "number": 170,
    "merged": "2026-12-26",
    "title": "feat(app): a chat has one bar, and the back button closes the layer on top"
  },
  {
    "number": 171,
    "merged": "2026-12-26",
    "title": "feat(app): one page, Work, shows all tasks of people and AIs (B06/S2)"
  },
  {
    "number": 173,
    "merged": "2026-12-26",
    "title": "fix(app): the first pages keep a text that comes before the page is ready"
  },
  {
    "number": 177,
    "merged": "2026-12-26",
    "title": "feat: Home shows each text of an AI that waits for your yes (B08)"
  },
  {
    "number": 180,
    "merged": "2026-12-26",
    "title": "feat(app): one page shows people, their AIs and guests (B17/S2)"
  },
  {
    "number": 189,
    "merged": "2026-12-26",
    "title": "feat: a message can have only files, and its files go with it when the person says so"
  },
  {
    "number": 190,
    "merged": "2026-12-26",
    "title": "feat: an answer with a source stays as a fact, and the next AI finds it"
  },
  {
    "number": 195,
    "merged": "2026-12-26",
    "title": "feat: a guest reads a version of an AI with the message that has it"
  },
  {
    "number": 196,
    "merged": "2026-12-26",
    "title": "fix(app): the main button is larger for a finger, and a form about guests waits for its result (B21/S1)"
  },
  {
    "number": 198,
    "merged": "2026-12-26",
    "title": "fix(deploy): the migrations of a release need no access token of a person"
  },
  {
    "number": 199,
    "merged": "2026-12-26",
    "title": "fix(app): the old link of a guest leads back into their chat (B23/S1)"
  },
  {
    "number": 202,
    "merged": "2026-12-26",
    "title": "fix(app): a guest loses no message and no text (B23/S2)"
  },
  {
    "number": 204,
    "merged": "2026-12-26",
    "title": "fix(app): Back shows the chat that the address names, also while a different chat loads"
  },
  {
    "number": 206,
    "merged": "2026-12-26",
    "title": "fix(api): each guest has a limit of their own, and five repairs of the page of a guest (B23/S6)"
  },
  {
    "number": 207,
    "merged": "2026-12-26",
    "title": "feat: a person looks at the files of a waiting text before their AI sends it"
  },
  {
    "number": 209,
    "merged": "2026-12-26",
    "title": "fix(app): Home and Work have one bar on a phone (B21/S2)"
  },
  {
    "number": 210,
    "merged": "2026-12-26",
    "title": "Public pages now describe Needs you, one-prompt connect and the late December features"
  },
  {
    "number": 216,
    "merged": "2026-12-26",
    "title": "feat(app): five tabs and a page with all chats on a phone (B21/S3)"
  },
  {
    "number": 217,
    "merged": "2026-12-26",
    "title": "feat: a normal reply answers a question, and one no counts for each AI of a person"
  },
  {
    "number": 219,
    "merged": "2026-12-26",
    "title": "fix(app): the setup of an AI takes its topics also when they come late (B18/S2)"
  },
  {
    "number": 220,
    "merged": "2026-12-26",
    "title": "feat: a person sends a file with a link of their AI"
  },
  {
    "number": 223,
    "merged": "2026-12-26",
    "title": "feat: the card of a message shows all that goes out with it"
  },
  {
    "number": 226,
    "merged": "2026-12-26",
    "title": "feat: the card says when an AI also wrote somewhere else"
  },
  {
    "number": 232,
    "merged": "2026-12-26",
    "title": "feat(runtime): the process that makes small pictures keeps only the calls that it needs"
  },
  {
    "number": 233,
    "merged": "2026-12-26",
    "title": "fix(web): the public pages promise a yes only for a text that waits"
  },
  {
    "number": 234,
    "merged": "2026-12-26",
    "title": "fix(app): a typed text stays when the members of the chat change"
  },
  {
    "number": 237,
    "merged": "2026-12-26",
    "title": "feat(api): a file arrives over a slow line and holds no place while it arrives"
  },
  {
    "number": 240,
    "merged": "2026-12-26",
    "title": "feat(app): a text field shows only what this person typed in this load of the page"
  },
  {
    "number": 242,
    "merged": "2026-12-26",
    "title": "feat(api): a signed-in person starts and closes the upload of a file of up to 25 MiB"
  },
  {
    "number": 243,
    "merged": "2026-12-27",
    "title": "fix(app): the app asks before it removes a text or a file, and an early press loses nothing"
  },
  {
    "number": 248,
    "merged": "2026-12-27",
    "title": "feat(app): a page that did not load completely says so, and an empty chat says who can read"
  }
];
