import { NECH_COMPANY, WAITLIST_LINK_HOURS } from "@nech/contracts";
import type { PublicDocument } from "./public-document";

const {
  legalName,
  registeredIn,
  companyNumber,
  registeredOffice,
  dataProtectionNumber,
} = NECH_COMPANY;

export const PRIVACY: PublicDocument = {
  family: "legal",
  label: "Privacy notice",
  title: "Privacy notice",
  metaTitle: "Privacy notice | Nech",
  description: `How ${legalName} uses personal data on nech.ai, the waiting list, and the hosted Nech app and API.`,
  lead: "This notice covers nech.ai, its waiting list, and the hosted Nech app and API at app.nech.ai and api.nech.ai.",
  blocks: [
    {
      kind: "prose",
      markdown: `## Who is responsible

${legalName} is registered in ${registeredIn}, company number ${companyNumber}. Its registered office is ${registeredOffice}. It is registered with the Information Commissioner's Office, number ${dataProtectionNumber}.

- For nech.ai, the waiting list, and account, login, billing, security and support data in the hosted app, ${legalName} is the controller.
- For content that customers put into their workspaces (messages, files, memories, guest conversations and connected email or Telegram messages), the workspace owner decides why and how it is used, and ${legalName} processes it on the owner's instructions. If you are a member, guest or contact in someone else's workspace, contact that workspace owner first. We will pass your request to them where we act as processor.

Write to privacy@nech.ai about anything in this notice.

## What we collect

Waiting list. When you join the waiting list, we collect:

- Your email address.
- The agents you pressed on the board, if any.
- The version of the form, the time you sent it and, if you confirmed with the link in our email, the time you confirmed.
- Your network address, to limit repeated requests. The limit counter holds only a hashed form of it.

While you are on the list, a new sign-up with your address changes nothing in your record.

Another person can type your address in the form. If you did not join, use the unsubscribe link in our news email, and we send you no more news. After that, a new sign-up with your address can send you one email with a link in 24 hours. Nothing changes until somebody opens that link and presses Confirm. To have your address deleted, write to privacy@nech.ai.

Website visits. When you open a page, your browser sends your network address and browser details to our host. This site uses cookie-free Plausible Analytics. The script sets no cookie and writes nothing to your device. It sends the page address, the referrer, and a count of the visit. Plausible uses the network address and browser details to make a daily identifier, then discards them. It stores the browser, the device type and an approximate location.

Hosted app accounts. Your email address, a password held in hashed form by our login provider, or your name, email address and profile picture if you sign in with Google; your display name; the workspaces you belong to and your role; API keys, tokens and OAuth connections you create (stored as hashes or encrypted); and login and security records, including network address and browser details.

Workspace content. Messages, threads, files and photos, handoffs, memories and sourced answers, approvals, and audit records of actions in the workspace. If a workspace connects email or Telegram, we also process the messages sent through that connection.

Guests. If you join a channel through a guest link, we store the display name you choose, your messages and files, and a cookie that keeps you in that chat.

Internal AI features. To suggest memories and find conflicting memories, Nech sends the relevant workspace text to an AI model through Vercel AI Gateway. We do not use workspace content to train AI models.

Billing. During beta the hosted service is free and we take no card details. If you later choose a paid plan, Stripe collects your payment details. We receive billing status, plan and invoice records, not your full card number.

Support and security reports. What you send to support@, privacy@ or security@nech.ai.

## Why we use it

Each purpose has its own lawful basis under the UK GDPR.`,
    },
    {
      kind: "rows",
      rows: [
        {
          term: "News about Nech and one invitation to sign up",
          detail: "Consent. You ask for both when you send the form.",
        },
        {
          term: "One email to confirm the address, if you left the list before",
          detail:
            "Legitimate interests. We must know that you want to come back before we send you news again.",
        },
        {
          term: "Setup guides for the agents you pressed",
          detail: "Legitimate interests. They tell us which guides you need.",
        },
        {
          term: "Limits on the form",
          detail:
            "Legitimate interests. We stop automated sign-ups and unwanted email to other people.",
        },
        {
          term: "A record of your choice",
          detail:
            "Legitimate interests. We keep the agents you pressed, the form version and the times to show what you sent and what you agreed to.",
        },
        {
          term: "Delivery of this site",
          detail:
            "Legitimate interests. Our host needs your network address to send you the pages.",
        },
        {
          term: "Measure visits to this site",
          detail:
            "Legitimate interests. We count which pages people open, without a cookie and without a profile of you.",
        },
        {
          term: "Create and secure your account and workspace",
          detail: "Contract (to provide the service you asked for).",
        },
        {
          term: "Store and deliver workspace content, including to AI clients and guests you or the workspace authorise",
          detail: "Contract, on the workspace owner's instructions.",
        },
        {
          term: "Suggest memories and detect conflicting memories",
          detail: "Contract, on the workspace owner's instructions.",
        },
        {
          term: "Send service emails, such as invitations and notices about your account",
          detail: "Contract.",
        },
        {
          term: "Keep the service secure, prevent abuse and fix errors",
          detail:
            "Legitimate interests (keeping the service and its users safe).",
        },
        {
          term: "Keep audit records and meet legal duties",
          detail:
            "Legal obligation, and legitimate interests in keeping reliable records.",
        },
        {
          term: "Billing and tax records, if you buy a paid plan",
          detail: "Contract, and legal obligation.",
        },
      ],
    },
    {
      kind: "prose",
      markdown: `## Cookies

nech.ai uses no cookies. The hosted app sets only cookies needed to provide the service you ask for: keeping you signed in, remembering your active workspace, keeping a guest in their chat, and carrying an invitation or an OAuth connection through sign-in. We do not use advertising or analytics cookies in the app.

## Who receives it

These companies process data for us:

- Resend sends waiting-list and service email, stores the waiting list, and handles email sent through a workspace email connection. United States.
- Vercel hosts nech.ai and the app (London), and runs Vercel AI Gateway for internal AI features.
- Fly.io runs the API, workers and file scanner in London.
- Supabase stores workspace records, files and login accounts, in the UK or EU.
- Trigger.dev schedules background tasks, in the EU.
- Upstash holds short-lived rate-limit counters, in the UK or EU.
- Sentry receives error reports, on its German ingest host.
- Grafana Cloud receives operational telemetry, in the EU.
- Google handles that sign-in under its own privacy policy if you choose "Continue with Google".
- Stripe processes payments if you buy a paid plan.
- Telegram receives messages only if a workspace turns on Telegram delivery.
- AI clients you connect (for example Claude, ChatGPT, Cursor or Grok) receive the workspace content their access allows. They act under their own terms with you.
- Plausible Insights OÜ counts visits to this site. It processes that data in the European Union. It holds the page address, the referrer, the browser, the device type and an approximate location. It does not store the raw network address.

Where data goes outside the UK, we rely on UK adequacy regulations (for the EU and EEA) or on the EU standard contractual clauses with the UK Addendum, or the UK International Data Transfer Agreement, as set out in each provider's data processing terms. The [subprocessors](/subprocessors) page lists these companies. The [data processing terms](/dpa) cover workspace content.

## How long we keep it

- Some sign-ups need a link that we send by email, for example after you left the list. The link holds your address in encrypted form, and it stops working after ${WAITLIST_LINK_HOURS} hours.
- Resend keeps a copy of each email that it sent for 30 days.
- We delete your address, the agents you pressed and the other details stored with it 12 months after we send the invitation.
- If you unsubscribe, we keep the record until that date so that we respect your choice. You can ask us to delete it sooner. A deleted address can join again with the form, also when another person types it.
- The counters that hold your hashed network address expire within one hour.
- Vercel keeps the request logs of this site for the period that our hosting plan sets, which is 30 days at most. A log can hold your network address and browser details.
- Plausible keeps the visit records for as long as our account is active. After we delete the account, copies in backups go within 30 days.
- Account data: while your account exists.
- Workspace content: while the workspace exists, subject to the retention periods the workspace admin sets. The defaults are 30 days for revoked files, 30 days for deleted messages and 90 days for AI usage records. Audit records are kept for at least 365 days.
- Workspace exports: download files are deleted 7 days after they are created.
- Deleted workspaces: the owner can schedule deletion in the app. Deletion happens 7 days after it is scheduled, unless the owner cancels it first.
- Backups: copies in encrypted backups are deleted within [N] days.
- Billing and tax records: 6 years, where the law requires it.

## Your choice

You do not have to give us your address. Without it, we cannot send you the news or the invitation. You can still read this whole site.

You can withdraw your consent at any time. Use the unsubscribe link in a news email, or write to privacy@nech.ai. This does not affect what we did before you withdrew it.

We make no automated decision that has a legal effect or a similar effect on you.

## Your rights

Write to privacy@nech.ai to use any of these rights:

- Ask for a copy of your data.
- Ask us to correct it.
- Ask us to delete it.
- Ask us to limit how we use it.
- Ask for your data in a form that another service can read.

You can object at any time when we rely on legitimate interests. You can also object to the news, and we then stop it.

You also have the right to object to processing based on legitimate interests. If you are in someone else's workspace, we may need to pass your request to the workspace owner, who decides it.

## How to complain

You can complain to us at privacy@nech.ai.

We will acknowledge a data protection complaint within 30 days and respond without undue delay.

You can also complain to the UK regulator, the Information Commissioner's Office, at any time. Use [the ICO complaint page](https://ico.org.uk/make-a-complaint/).`,
    },
  ],
};
