import type { PublicDocument } from "./public-document";

export const SUBPROCESSORS: PublicDocument = {
  family: "legal",
  label: "Subprocessors",
  title: "Subprocessors",
  metaTitle: "Subprocessors | Nech",
  description:
    "The companies that process personal data for the hosted Nech service, with the work each one does and where it does it.",
  lead: "These companies process data for Comonad Limited. The [data processing terms](/dpa) give general authorisation for this list. The [privacy notice](/privacy) explains the same recipients.",
  blocks: [
    {
      kind: "prose",
      markdown: `## Who processes data for us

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

Where data goes outside the UK, we rely on UK adequacy regulations (for the EU and EEA) or on the EU standard contractual clauses with the UK Addendum, or the UK International Data Transfer Agreement, as set out in each provider's data processing terms.

Write to privacy@nech.ai about this list.`,
    },
  ],
};
