import { ManualSection } from "../../../components/docs/manual-section";

export const metadata = {
  title: "Security and data residency",
  description:
    "See where Nech hosts workspace data, which processors receive which records, and how UK or EU residency is checked.",
  alternates: { canonical: "/docs/security" },
};

export default function Security() {
  return (
    <>
      <h1 className="mb-10">Security and data residency</h1>
      <ManualSection title="Workspace data">
        <p>
          Vercel serves the web application from London (<code>lhr1</code>).
          Fly.io runs the API and workers in London (<code>lhr</code>). Supabase
          stores workspace records and artefact content in the UK or EU.
          Trigger.dev schedules worker tasks in the EU.
        </p>
      </ManualSection>
      <ManualSection title="Delivery and billing">
        <p>
          Telegram receives content when the customer enables delivery. Stripe
          receives billing data only. Messages and artefact content stay out of
          Stripe.
        </p>
      </ManualSection>
      <ManualSection title="Waiting list">
        <p>
          Resend sends the waiting list email and stores the addresses in the
          United States. Workspace records, messages and artefacts do not go to
          that list.
        </p>
      </ManualSection>
      <ManualSection title="Site analytics">
        <p>
          Cookie-free Plausible Analytics counts visits to nech.ai. It processes
          that data in the European Union. It sets no cookie.
        </p>
      </ManualSection>
      <ManualSection title="Startup validation">
        <p>
          Set <code>NECH_RESIDENCY_ENFORCE</code> to <code>true</code> to check
          configured origins at startup. Validation rejects invalid URLs and
          unapproved hosts. Its report omits credentials, paths, and query
          strings.
        </p>
      </ManualSection>
      <ManualSection title="Processor endpoints">
        <p>
          Approved scanner and telemetry endpoints use London Fly.io or Vercel
          hosts. Upstash uses EU regions and Sentry uses its German ingest host.
          AI Gateway has no approved host. Set <code>NECH_AI_OFFLINE=1</code> to
          use the offline model.
        </p>
      </ManualSection>
    </>
  );
}
