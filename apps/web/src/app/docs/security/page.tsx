export const metadata = { title: "Security and data residency" };

export default function Security() {
  return (
    <>
      <h1>Security and data residency</h1>
      <h2>Workspace data</h2>
      <p>
        Vercel serves the web application from London (<code>lhr1</code>).
        Fly.io runs the API and workers in London (<code>lhr</code>). Supabase
        stores workspace records and artefact content in the UK or EU.
        Trigger.dev schedules worker tasks in the EU.
      </p>
      <h2>Delivery and billing</h2>
      <p>
        Telegram receives content when the customer enables delivery. Stripe
        receives billing data only. Messages and artefact content stay out of
        Stripe.
      </p>
      <h2>Waiting list</h2>
      <p>
        Resend sends the waiting list email and stores the addresses in the
        United States. Workspace records, messages and artefacts do not go to
        that list.
      </p>
      <h2>Startup validation</h2>
      <p>
        Set <code>NECH_RESIDENCY_ENFORCE</code> to <code>true</code> to check
        configured origins at startup. Validation rejects invalid URLs and
        unapproved hosts. Its report omits credentials, paths, and query
        strings.
      </p>
      <h2>Processor endpoints</h2>
      <p>
        Approved scanner and telemetry endpoints use London Fly.io or Vercel
        hosts. Upstash uses EU regions and Sentry uses its German ingest host.
        AI Gateway has no approved host. Set <code>NECH_AI_OFFLINE=1</code> to
        use the offline model.
      </p>
    </>
  );
}
