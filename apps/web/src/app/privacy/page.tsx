import { NECH_COMPANY, WAITLIST_LINK_HOURS } from "@nech/contracts";
import type { ReactNode } from "react";
import { ManualSection } from "../../components/docs/manual-section";
import { SiteShell } from "../../components/site-header";

export const metadata = {
  title: "Privacy notice",
  description:
    "How Comonad Limited uses personal data on nech.ai and on the waiting list.",
  alternates: { canonical: "/privacy" },
};

const COMPLAINT_URL = "https://ico.org.uk/make-a-complaint/";
const RESEND_AGREEMENT_URL = "https://resend.com/legal/dpa";
const VERCEL_AGREEMENT_URL = "https://vercel.com/legal/dpa";

const PURPOSES = [
  {
    purpose: "News about Nech and one invitation to sign up",
    basis: "Consent. You ask for both when you send the form.",
  },
  {
    purpose: "One email to confirm the address, if you left the list before",
    basis:
      "Legitimate interests. We must know that you want to come back before we send you news again.",
  },
  {
    purpose: "Setup guides for the agents you pressed",
    basis: "Legitimate interests. They tell us which guides you need.",
  },
  {
    purpose: "Limits on the form",
    basis:
      "Legitimate interests. We stop automated sign-ups and unwanted email to other people.",
  },
  {
    purpose: "A record of your choice",
    basis:
      "Legitimate interests. We keep the agents you pressed, the form version and the times to show what you sent and what you agreed to.",
  },
  {
    purpose: "Delivery of this site",
    basis:
      "Legitimate interests. Our host needs your network address to send you the pages.",
  },
  {
    purpose: "Measure visits to this site",
    basis:
      "Legitimate interests. We count which pages people open, without a cookie and without a profile of you.",
  },
] as const;

const RIGHTS = [
  "Ask for a copy of your data.",
  "Ask us to correct it.",
  "Ask us to delete it.",
  "Ask us to limit how we use it.",
  "Ask for your data in a form that another service can read.",
] as const;

function NoticeList({ children }: { readonly children: ReactNode }) {
  return <ul className="docs-list list-disc">{children}</ul>;
}

const PRIVACY_EMAIL = "privacy@nech.ai";

function ContactLink() {
  return <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>;
}

function Controller() {
  const {
    legalName,
    registeredIn,
    companyNumber,
    registeredOffice,
    dataProtectionNumber,
  } = NECH_COMPANY;
  return (
    <ManualSection title="Who is responsible">
      <p>
        {`${legalName} is the controller of your data. It is registered in ${registeredIn}, company number ${companyNumber}. Its registered office is ${registeredOffice}.`}
      </p>
      <p>
        {`It is registered with the Information Commissioner's Office, number ${dataProtectionNumber}.`}
      </p>
      <p>
        Write to <ContactLink /> about anything in this notice.
      </p>
    </ManualSection>
  );
}

function CollectedData() {
  return (
    <ManualSection title="What we collect">
      <p>When you join the waiting list, we collect:</p>
      <NoticeList>
        <li>Your email address.</li>
        <li>The agents you pressed on the board, if any.</li>
        <li>
          The version of the form, the time you sent it and, if you confirmed
          with the link in our email, the time you confirmed.
        </li>
        <li>
          Your network address, to limit repeated requests. The limit counter
          holds only a hashed form of it.
        </li>
      </NoticeList>
      <p>
        While you are on the list, a new sign-up with your address changes
        nothing in your record.
      </p>
      <p>
        Another person can type your address in the form. If you did not join,
        use the unsubscribe link in our news email, and we send you no more
        news. After that, a new sign-up with your address can send you one email
        with a link in 24 hours. Nothing changes until somebody opens that link
        and presses Confirm. To have your address deleted, write to{" "}
        <ContactLink />.
      </p>
      <p>
        When you open a page, your browser sends your network address and
        browser details to our host. This site uses cookie-free Plausible
        Analytics. The script sets no cookie and writes nothing to your device.
        It sends the page address, the referrer, and a count of the visit.
        Plausible uses the network address and browser details to make a daily
        identifier, then discards them. It stores the browser, the device type
        and an approximate location.
      </p>
    </ManualSection>
  );
}

function Purposes() {
  return (
    <ManualSection title="Why we use it">
      <p>Each purpose has its own lawful basis under the UK GDPR.</p>
      <dl className="max-w-[42.5em] space-y-4 leading-relaxed">
        {PURPOSES.map(({ purpose, basis }) => (
          <div key={purpose}>
            <dt className="font-semibold">{purpose}</dt>
            <dd>{basis}</dd>
          </div>
        ))}
      </dl>
    </ManualSection>
  );
}

function Recipients() {
  return (
    <ManualSection title="Who receives it">
      <p>These companies process the data for us:</p>
      <NoticeList>
        <li>
          Resend sends the email and stores the waiting list in the United
          States. It holds your address, the agents you pressed, the form
          version and the times.
        </li>
        <li>
          Vercel hosts this site. It can process your network address and
          browser details in the United States.
        </li>
        <li>Fly.io runs the API that receives the form, in London.</li>
        <li>
          Upstash holds the short-lived counters that limit requests, in the UK
          or the EU.
        </li>
        <li>
          Plausible Insights OÜ counts visits to this site. It processes that
          data in the European Union. It holds the page address, the referrer,
          the browser, the device type and an approximate location. It does not
          store the raw network address.
        </li>
      </NoticeList>
      <p>
        The EU standard contractual clauses and the UK Addendum cover the
        transfers to Resend and Vercel. They are part of the{" "}
        <a href={RESEND_AGREEMENT_URL}>Resend data processing agreement</a> and
        of the{" "}
        <a href={VERCEL_AGREEMENT_URL}>Vercel data processing agreement</a>.
      </p>
    </ManualSection>
  );
}

function Retention() {
  return (
    <ManualSection title="How long we keep it">
      <NoticeList>
        <li>
          {`Some sign-ups need a link that we send by email, for example after you left the list. The link holds your address in encrypted form, and it stops working after ${WAITLIST_LINK_HOURS} hours.`}
        </li>
        <li>Resend keeps a copy of each email that it sent for 30 days.</li>
        <li>
          We delete your address, the agents you pressed and the other details
          stored with it 12 months after we send the invitation.
        </li>
        <li>
          If you unsubscribe, we keep the record until that date so that we
          respect your choice. You can ask us to delete it sooner. A deleted
          address can join again with the form, also when another person types
          it.
        </li>
        <li>
          The counters that hold your hashed network address expire within one
          hour.
        </li>
        <li>
          Vercel keeps the request logs of this site for the period that our
          hosting plan sets, which is 30 days at most. A log can hold your
          network address and browser details.
        </li>
        <li>
          Plausible keeps the visit records for as long as our account is
          active. After we delete the account, copies in backups go within 30
          days.
        </li>
      </NoticeList>
    </ManualSection>
  );
}

function Choices() {
  return (
    <ManualSection title="Your choice">
      <p>
        You do not have to give us your address. Without it, we cannot send you
        the news or the invitation. You can still read this whole site.
      </p>
      <p>
        You can withdraw your consent at any time. Use the unsubscribe link in a
        news email, or write to <ContactLink />. This does not affect what we
        did before you withdrew it.
      </p>
      <p>
        We make no automated decision that has a legal effect or a similar
        effect on you.
      </p>
    </ManualSection>
  );
}

function Rights() {
  return (
    <ManualSection title="Your rights">
      <p>
        Write to <ContactLink /> to use any of these rights:
      </p>
      <NoticeList>
        {RIGHTS.map((right) => (
          <li key={right}>{right}</li>
        ))}
      </NoticeList>
      <p>
        You can object at any time when we rely on legitimate interests. You can
        also object to the news, and we then stop it.
      </p>
    </ManualSection>
  );
}

function Complaints() {
  return (
    <ManualSection title="How to complain">
      <p>
        You can complain to us at <ContactLink />.
      </p>
      <p>
        We will acknowledge a data protection complaint within 30 days and
        respond without undue delay.
      </p>
      <p>
        You can also complain to the UK regulator, the Information
        Commissioner&apos;s Office, at any time. Use{" "}
        <a href={COMPLAINT_URL}>the ICO complaint page</a>.
      </p>
    </ManualSection>
  );
}

export default function PrivacyNotice() {
  return (
    <SiteShell>
      <h1>Privacy notice</h1>
      <p className="docs-lead">
        This notice covers nech.ai and its waiting list. It does not cover the
        Nech app.
      </p>
      <p className="mb-12 text-ink-muted">
        Last updated <time dateTime="2026-12-23">23 December 2026</time>
      </p>
      <Controller />
      <CollectedData />
      <Purposes />
      <Recipients />
      <Retention />
      <Choices />
      <Rights />
      <Complaints />
    </SiteShell>
  );
}
