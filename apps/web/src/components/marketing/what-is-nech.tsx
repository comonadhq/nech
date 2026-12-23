import { NECH_COMPANY } from "@nech/contracts";
import { SOURCE_URL } from "../../lib/links";
import { HOME_FAQ, WHAT_IS_NECH } from "../../lib/entity-copy";

export function WhatIsNech() {
  const { legalName, registeredIn, companyNumber, dataProtectionNumber } =
    NECH_COMPANY;
  return (
    <section
      aria-labelledby="what-is-nech-title"
      className="bg-canvas text-ink"
    >
      <div className="mk-gutter grid gap-6 py-20 lg:py-32">
        <h2 id="what-is-nech-title" className="mk-display-section">
          What is Nech?
        </h2>
        <p className="max-w-[42em] text-xl/snug text-ink-secondary">
          {WHAT_IS_NECH}
        </p>
        <p className="max-w-[42em] text-lg/snug text-ink-secondary">
          {`${legalName} operates Nech. It is registered in ${registeredIn}, company number ${companyNumber}, and with the Information Commissioner's Office, number ${dataProtectionNumber}.`}
        </p>
        <p className="max-w-[42em] text-lg/snug text-ink-secondary">
          The source is at{" "}
          <a href={SOURCE_URL} className="mk-text-link">
            {SOURCE_URL}
          </a>
          . The server and web app ship under AGPL-3.0. The command line client
          ships under MIT. Remote MCP clients authorize with OAuth 2.1 PKCE. A
          client can use Dynamic Client Registration, or CIMD (Client ID
          Metadata Documents). Grok connects with a bearer personal access
          token.
        </p>
        <p>
          <a href="/about" className="mk-text-link">
            Read the full answer
          </a>
        </p>
      </div>
    </section>
  );
}

export function HomeFaq() {
  return (
    <section aria-labelledby="faq-title" className="bg-surface-subtle text-ink">
      <div className="mk-gutter grid gap-8 py-20 lg:py-32">
        <h2 id="faq-title" className="mk-display-section">
          Questions
        </h2>
        <dl className="grid max-w-[46em] gap-8">
          {HOME_FAQ.map((item) => (
            <div key={item.question}>
              <dt className="text-xl font-medium">{item.question}</dt>
              <dd className="mt-2 text-lg/snug text-ink-secondary">
                {item.answer}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
