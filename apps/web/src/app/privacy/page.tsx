import { NECH_COMPANY, WAITLIST_LIMITS } from "@nech/contracts";
import type { ReactNode } from "react";
import { SiteShell } from "../../components/site-header";

export const metadata = {
  title: "Privacy notice",
  description:
    "How Comonad Limited uses personal data on nech.ai and on the waiting list.",
};

const LINK_LIFETIME_HOURS = WAITLIST_LIMITS.linkLifetimeMs / 3_600_000;
const COMPLAINT_URL = "https://ico.org.uk/make-a-complaint/";
const RESEND_AGREEMENT_URL = "https://resend.com/legal/dpa";
const VERCEL_AGREEMENT_URL = "https://vercel.com/legal/dpa";

const PURPOSES = [
  {
    purpose: "News about Nech and one invitation to sign up",
    basis:
      "Consent. You ask for both on the form, and you agree when you press Confirm on the page that our email opens.",
  },
  {
    purpose: "One email to confirm the address",
    basis:
      "Legitimate interests. We must know that the address is yours before we add it to the list.",
  },
  {
    purpose: "Setup guides for the agents you pressed",
    basis:
      "Legitimate interests. The confirmation page links the guides that you need, and our email lists the agents so that you can check them.",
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
] as const;

const RIGHTS = [
  "Ask for a copy of your data.",
  "Ask us to correct it.",
  "Ask us to delete it.",
  "Ask us to limit how we use it.",
  "Ask for your data in a form that another service can read.",
] as const;

function NoticeSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="grid gap-x-10 gap-y-3 border-t border-edge py-8 md:grid-cols-[13rem_minmax(0,1fr)]">
      <h2 className="my-0">{title}</h2>
      <div className="flex min-w-0 flex-col gap-3 [&_p]:mb-0">{children}</div>
    </section>
  );
}

function NoticeList({ children }: { readonly children: ReactNode }) {
  return (
    <ul className="max-w-[68ch] list-disc space-y-2 pl-5 leading-relaxed">
      {children}
    </ul>
  );
}

function ContactLink() {
  const { contactEmail } = NECH_COMPANY;
  return <a href={`mailto:${contactEmail}`}>{contactEmail}</a>;
}

function Controller() {
  const { legalName, registeredIn, companyNumber, registeredOffice } =
    NECH_COMPANY;
  return (
    <NoticeSection title="Who is responsible">
      <p>
        {`${legalName} is the controller of your data. It is registered in ${registeredIn}, company number ${companyNumber}. Its registered office is ${registeredOffice}.`}
      </p>
      <p>
        Write to <ContactLink /> about anything in this notice.
      </p>
    </NoticeSection>
  );
}

function CollectedData() {
  return (
    <NoticeSection title="What we collect">
      <p>When you join the waiting list, we collect:</p>
      <NoticeList>
        <li>Your email address.</li>
        <li>The agents you pressed on the board, if any.</li>
        <li>
          The version of the form, the time you sent it and the time you
          confirmed.
        </li>
        <li>
          Your network address, to limit repeated requests. The limit counter
          holds only a hashed form of it.
        </li>
      </NoticeList>
      <p>
        When you open a page, your browser sends your network address and
        browser details to our host. This site sets no analytics cookie today
        and loads no analytics script.
      </p>
      <p>
        Someone else can type your address by mistake. In that case ignore the
        email, and you do not join the list.
      </p>
    </NoticeSection>
  );
}

function Purposes() {
  return (
    <NoticeSection title="Why we use it">
      <p>Each purpose has its own lawful basis under the UK GDPR.</p>
      <dl className="max-w-[68ch] space-y-4 leading-relaxed">
        {PURPOSES.map(({ purpose, basis }) => (
          <div key={purpose}>
            <dt className="font-semibold">{purpose}</dt>
            <dd>{basis}</dd>
          </div>
        ))}
      </dl>
    </NoticeSection>
  );
}

function Recipients() {
  return (
    <NoticeSection title="Who receives it">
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
      </NoticeList>
      <p>
        The EU standard contractual clauses and the UK Addendum cover the
        transfers to Resend and Vercel. They are part of the{" "}
        <a href={RESEND_AGREEMENT_URL}>Resend data processing agreement</a> and
        of the{" "}
        <a href={VERCEL_AGREEMENT_URL}>Vercel data processing agreement</a>.
      </p>
    </NoticeSection>
  );
}

function Retention() {
  return (
    <NoticeSection title="How long we keep it">
      <NoticeList>
        <li>
          {`An address that you do not confirm joins no list. The link in our email holds it in encrypted form, and the link stops working after ${LINK_LIFETIME_HOURS} hours.`}
        </li>
        <li>Resend keeps a copy of each email that it sent for 30 days.</li>
        <li>
          We delete a confirmed address, the agents you pressed and the other
          details stored with it 12 months after we send the invitation.
        </li>
        <li>
          If you unsubscribe, we keep the record until that date so that we
          respect your choice. You can ask us to delete it sooner.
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
      </NoticeList>
    </NoticeSection>
  );
}

function Choices() {
  return (
    <NoticeSection title="Your choice">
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
    </NoticeSection>
  );
}

function Rights() {
  return (
    <NoticeSection title="Your rights">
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
    </NoticeSection>
  );
}

function Complaints() {
  return (
    <NoticeSection title="How to complain">
      <p>
        You can complain to us at <ContactLink />.
      </p>
      <p>
        You can also complain to the UK regulator, the Information
        Commissioner&apos;s Office, at any time. Use{" "}
        <a href={COMPLAINT_URL}>the ICO complaint page</a>.
      </p>
    </NoticeSection>
  );
}

export default function PrivacyNotice() {
  return (
    <SiteShell>
      <h1>Privacy notice</h1>
      <p>
        This notice covers nech.ai and its waiting list. It does not cover the
        Nech app.
      </p>
      <p className="mb-10 text-ink-muted">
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
