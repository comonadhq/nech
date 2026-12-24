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
  description: `How ${legalName} uses personal data on nech.ai and on the waiting list.`,
  lead: "This notice covers nech.ai and its waiting list. It does not cover the Nech app.",
  blocks: [
    {
      kind: "prose",
      markdown: `## Who is responsible

${legalName} is the controller of your data. It is registered in ${registeredIn}, company number ${companyNumber}. Its registered office is ${registeredOffice}.

It is registered with the Information Commissioner's Office, number ${dataProtectionNumber}.

Write to privacy@nech.ai about anything in this notice.

## What we collect

When you join the waiting list, we collect:

- Your email address.
- The agents you pressed on the board, if any.
- The version of the form, the time you sent it and, if you confirmed with the link in our email, the time you confirmed.
- Your network address, to limit repeated requests. The limit counter holds only a hashed form of it.

While you are on the list, a new sign-up with your address changes nothing in your record.

Another person can type your address in the form. If you did not join, use the unsubscribe link in our news email, and we send you no more news. After that, a new sign-up with your address can send you one email with a link in 24 hours. Nothing changes until somebody opens that link and presses Confirm. To have your address deleted, write to privacy@nech.ai.

When you open a page, your browser sends your network address and browser details to our host. This site uses cookie-free Plausible Analytics. The script sets no cookie and writes nothing to your device. It sends the page address, the referrer, and a count of the visit. Plausible uses the network address and browser details to make a daily identifier, then discards them. It stores the browser, the device type and an approximate location.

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
      ],
    },
    {
      kind: "prose",
      markdown: `## Who receives it

These companies process the data for us:

- Resend sends the email and stores the waiting list in the United States. It holds your address, the agents you pressed, the form version and the times.
- Vercel hosts this site. It can process your network address and browser details in the United States.
- Fly.io runs the API that receives the form, in London.
- Upstash holds the short-lived counters that limit requests, in the UK or the EU.
- Plausible Insights OÜ counts visits to this site. It processes that data in the European Union. It holds the page address, the referrer, the browser, the device type and an approximate location. It does not store the raw network address.

The EU standard contractual clauses and the UK Addendum cover the transfers to Resend and Vercel. They are part of the [Resend data processing agreement](https://resend.com/legal/dpa) and of the [Vercel data processing agreement](https://vercel.com/legal/dpa).

## How long we keep it

- Some sign-ups need a link that we send by email, for example after you left the list. The link holds your address in encrypted form, and it stops working after ${WAITLIST_LINK_HOURS} hours.
- Resend keeps a copy of each email that it sent for 30 days.
- We delete your address, the agents you pressed and the other details stored with it 12 months after we send the invitation.
- If you unsubscribe, we keep the record until that date so that we respect your choice. You can ask us to delete it sooner. A deleted address can join again with the form, also when another person types it.
- The counters that hold your hashed network address expire within one hour.
- Vercel keeps the request logs of this site for the period that our hosting plan sets, which is 30 days at most. A log can hold your network address and browser details.
- Plausible keeps the visit records for as long as our account is active. After we delete the account, copies in backups go within 30 days.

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

## How to complain

You can complain to us at privacy@nech.ai.

We will acknowledge a data protection complaint within 30 days and respond without undue delay.

You can also complain to the UK regulator, the Information Commissioner's Office, at any time. Use [the ICO complaint page](https://ico.org.uk/make-a-complaint/).`,
    },
  ],
};
