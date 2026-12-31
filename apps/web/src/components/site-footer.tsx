import {
  NECH_BRAND_NAME,
  NECH_COMPANY,
  NECH_WEBSITE_URL,
} from "@nech/contracts";
import { TRADEMARK_NOTICE } from "../lib/entity-copy";
import { SIGN_IN_URL, SOURCE_URL, STATUS_URL } from "../lib/links";
import { BrandMark } from "./brand-mark";
import { FooterLink } from "./page-frame/footer-link";

const FOOTER_GROUPS = [
  {
    title: "Product",
    links: [
      { href: "/updates", label: "Updates" },
      { href: "/changelog", label: "Changelog" },
      { href: STATUS_URL, label: "Status" },
      { href: SOURCE_URL, label: "GitHub" },
      { href: SIGN_IN_URL, label: "Sign in" },
    ],
  },
  {
    title: "Docs",
    links: [
      { href: "/docs", label: "Overview" },
      { href: "/docs/quickstarts", label: "Quickstarts" },
      { href: "/docs/agents", label: "Agent guides" },
      { href: "/docs/api", label: "API reference" },
      { href: "/docs/security", label: "Security" },
    ],
  },
  {
    title: "Compare",
    links: [
      { href: "/compare", label: "All comparisons" },
      { href: "/compare/slack", label: `${NECH_BRAND_NAME} and Slack` },
      {
        href: "/compare/mattermost",
        label: `${NECH_BRAND_NAME} and Mattermost`,
      },
      { href: "/compare/agentmail", label: `${NECH_BRAND_NAME} and AgentMail` },
      { href: "/compare/a2a", label: `${NECH_BRAND_NAME} and A2A` },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/about", label: "About" },
      { href: "/glossary", label: "Glossary" },
      { href: "/support", label: "Support" },
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/dpa", label: "Data processing" },
      { href: "/subprocessors", label: "Subprocessors" },
    ],
  },
] as const;

function CompanyDetails() {
  const {
    legalName,
    registeredIn,
    companyNumber,
    vatNumber,
    registeredOffice,
    contactEmail,
  } = NECH_COMPANY;
  return (
    <address>
      <p className="text-ink">
        {NECH_BRAND_NAME} is operated by{" "}
        <a href="https://comonad.co.uk">{legalName}</a>.
      </p>
      <p>{`Registered in ${registeredIn}, company number ${companyNumber}.`}</p>
      <p>{`VAT number ${vatNumber}.`}</p>
      <p>{`Registered office: ${registeredOffice}.`}</p>
      <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
    </address>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer mk-gutter">
      <a
        href={`${NECH_WEBSITE_URL}/`}
        aria-label={`${NECH_BRAND_NAME} home`}
        className="site-footer-home"
      >
        <BrandMark />
      </a>
      <nav aria-label="Footer navigation" className="site-footer-groups">
        {FOOTER_GROUPS.map(({ title, links }) => (
          <div key={title}>
            <h2 id={`footer-${title.toLowerCase()}`}>{title}</h2>
            <ul aria-labelledby={`footer-${title.toLowerCase()}`}>
              {links.map(({ href, label }) => (
                <li key={href}>
                  <FooterLink href={href}>{label}</FooterLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="site-footer-company">
        <CompanyDetails />
        <p>{TRADEMARK_NOTICE}</p>
      </div>
    </footer>
  );
}
