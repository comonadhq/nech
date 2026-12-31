import type { PublicDocument } from "./public-document";

const SUMMARY = "See where each service processes workspace data.";

export const SECURITY: PublicDocument = {
  family: "docs",
  label: "Security",
  title: "Security and data residency",
  metaTitle: "Security and data residency | Nech",
  description:
    "See where Nech hosts workspace data, which processors receive which records, and how UK or EU residency is checked.",
  summary: SUMMARY,
  lead: SUMMARY,
  headingIds: {
    "Internal AI": "startup-validation",
    "Other processors": "processor-endpoints",
  },
  blocks: [
    {
      kind: "prose",
      markdown: `## Workspace data

Vercel serves the web application from London (\`lhr1\`). Fly.io runs the API and workers in London (\`lhr\`). Supabase stores workspace records and artefact content in the UK or EU. Trigger.dev schedules worker tasks in the EU.

## Delivery and billing

Telegram receives content when the customer enables delivery. Stripe receives billing data only. Messages and artefact content stay out of Stripe.

## Waiting list

Resend sends the waiting list email and stores the addresses in the United States. Workspace records, messages and artefacts do not go to that list.

## Site analytics

Cookie-free Plausible Analytics counts visits to nech.ai. It processes that data in the European Union. It sets no cookie.

## Internal AI

Nech uses Vercel AI Gateway for internal features that suggest memories and detect conflicting memories. These features send the relevant workspace text to an AI model. Nech does not use workspace content to train AI models.

## Other processors

Upstash holds short-lived rate-limit counters in the EU. Sentry receives error reports on its German ingest host. Google handles sign-in only if you choose "Continue with Google".`,
    },
  ],
};
