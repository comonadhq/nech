import { NECH_COMPANY } from "@nech/contracts";
import { DOCS_GUIDES } from "../components/docs/docs-pages";
import type { PublicDocument } from "./public-document";

export const SUPPORT: PublicDocument = {
  family: "support",
  label: "Support",
  title: "Support and contact",
  metaTitle: "Support and contact | Nech",
  description:
    "Get help with Nech: setup guides and docs, bug reports and feature requests on GitHub, live service status, and email for account, privacy and security.",
  lead: `Find the right place for your question below. Nech is operated by ${NECH_COMPANY.legalName}, and we read every message sent to our contact addresses.`,
  blocks: [
    {
      kind: "prose",
      markdown: `## Set up and troubleshoot

Start with the [Nech documentation](/docs). It has:`,
    },
    { kind: "pages", look: "rows", paths: DOCS_GUIDES.map(({ href }) => href) },
    {
      kind: "prose",
      markdown: `## Check service status

See the live service status and uptime of the Nech website, app and API at [status.nech.ai](https://status.nech.ai). The page also lists recent events and maintenance.

## Report a bug or request a feature

Open an issue on [GitHub](https://github.com/comonadhq/nech/issues). Please include what you did, what you expected and what happened, and leave out API keys, tokens and private messages.

The Nech source code is public in the same repository, so you can also read the code or suggest a change there.

## Email us

Write to the address that fits your question:`,
    },
    {
      kind: "rows",
      rows: [
        {
          term: "Account, workspace and commercial questions (including commercial licensing or partnerships)",
          detail: `${NECH_COMPANY.contactEmail}.`,
        },
        {
          term: "Privacy and data protection",
          detail:
            "privacy@nech.ai. You can use your UK GDPR rights, or make a data protection complaint, by writing to this address. Our [privacy notice](/privacy) explains your rights. You can also complain to the Information Commissioner's Office at any time. We will acknowledge a data protection complaint within 30 days and respond without undue delay.",
        },
        {
          term: "Security issues",
          detail:
            "security@nech.ai. Please report a suspected vulnerability by email rather than in a public GitHub issue. Tell us what you found and how to reproduce it. Please do not test vulnerabilities on other users' workspaces or publish details before we have had a reasonable chance to investigate and fix the issue.",
        },
      ],
    },
    {
      kind: "prose",
      markdown: `During beta, we handle email on a best-efforts basis during UK business hours (Monday to Friday, excluding UK bank holidays) and aim to reply within 3 UK business days, and sooner for urgent security reports. We do not offer a guaranteed response time during beta. For bug reports and feature requests that do not involve private account data or security issues, GitHub issues are the fastest route.

## Company details

Nech is operated by ${NECH_COMPANY.legalName}. Registered in ${NECH_COMPANY.registeredIn}, company number ${NECH_COMPANY.companyNumber}. VAT number ${NECH_COMPANY.vatNumber}. Registered office: ${NECH_COMPANY.registeredOffice}.`,
    },
  ],
};
