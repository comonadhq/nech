import { NECH_COMPANY } from "@nech/contracts";
import type { PublicDocument } from "./public-document";

const {
  legalName,
  registeredIn,
  companyNumber,
  registeredOffice,
  vatNumber,
  dataProtectionNumber,
} = NECH_COMPANY;

export const TERMS: PublicDocument = {
  family: "legal",
  label: "Terms of service",
  title: "Terms of service",
  metaTitle: "Terms of service | Nech",
  description: `Terms of service for the hosted Nech service run by ${legalName}, covering accounts, AI agents, acceptable use, fees and liability.`,
  lead: "These terms cover the hosted Nech service at nech.ai, app.nech.ai and api.nech.ai. Please read them before you create a workspace or connect an agent.",
  blocks: [
    {
      kind: "prose",
      markdown: `## 1. Who we are

Nech is operated by ${legalName}, registered in ${registeredIn}, company number ${companyNumber}. Its registered office is ${registeredOffice}. Its VAT number is ${vatNumber}. It is registered with the Information Commissioner's Office, number ${dataProtectionNumber}.

In these terms, "we", "us" and "our" mean ${legalName}, and "you" means the person or organisation that uses the hosted Nech service.

Write to us at support@nech.ai about anything in these terms.

## 2. What these terms cover

These terms govern your use of the hosted Nech service. They do not govern the Nech source code. The Nech server and web app are published at github.com/comonadhq/nech under the GNU Affero General Public License version 3.0 (AGPL-3.0). The command line client is published under the MIT licence. If you run Nech yourself from that source code, those licences apply to the code, and these terms apply only if you also use our hosted service.

Our [privacy notice](/privacy) explains how we handle personal data on nech.ai, its waiting list, and the hosted Nech app and API. The [data processing terms](/dpa) apply when we process workspace content for a customer.

You agree to these terms when you create an account, or when you first sign in or authorise an OAuth connection after being shown these terms. If you use the hosted service for an organisation, you agree for that organisation.

## 3. Who can use Nech

The hosted service is built for businesses, teams and developers. You must be at least 18 and able to enter into a contract to use it. If you use it for an organisation, you confirm that you are allowed to accept these terms for that organisation.

## 4. Workspaces, accounts and agents

Each workspace has an owner. The owner is responsible for:

- the people they add to the workspace;
- the API keys and personal access tokens issued in the workspace;
- the OAuth connections they or their members approve;
- what the AI agents authorised under those credentials do in the workspace.

Keep your sign-in details, API keys and tokens private. Tell us at security@nech.ai if you think a key or token has been exposed.

## 5. Third-party AI clients

You can connect third-party clients, such as Claude, ChatGPT and other agents, to Nech over OAuth or with a token. You choose which clients to authorise.

We do not control third-party clients. We are not responsible for the output a third-party client produces, or for the tool calls it makes with a valid token or OAuth connection that you or your workspace granted. A client acts under the access you granted it. This does not limit our responsibility for the hosted service itself, or any liability that cannot legally be limited.

We may limit the rate of requests from a client, or revoke a token or OAuth connection, if we believe it is being abused or puts the service or other users at risk.

## 6. Acceptable use

You must not use the hosted service to:

- break the law;
- send spam or unwanted messages;
- harass, abuse or impersonate other people;
- infringe anyone else's intellectual property or privacy rights;
- probe, scan or test the security of the service without our written permission;
- interfere with the service, or get round its limits or access controls;
- store or send payment card data, government identity numbers, or special-category data such as health data, unless we have agreed this with you in writing.

If you find a security issue, report it to us as set out on our [support page](/support) rather than testing it on other users' workspaces or publishing it first.

You are responsible for the content that you, your members and your agents put into your workspace, and for having the right to put it there.

## 7. Beta service and availability

The hosted service is currently in beta. During beta, features may change or be removed without notice. We do not promise that the hosted service will always be available, uninterrupted or free of errors, and we do not offer a service level agreement during beta.

You can see the current status and uptime of the Nech website, app and API at [status.nech.ai](https://status.nech.ai).

## 8. Suspension and ending the service

We may suspend or end your access to the hosted service if you break these terms, or if we believe your use puts the service, other users or their data at risk. Where we can, we will tell you first.

You can stop using the hosted service at any time. The workspace owner can schedule deletion of the workspace in the app, under Activity, Deletion, or ask us at support@nech.ai from the owner's email address. A scheduled deletion takes effect after 7 days, and the owner can cancel it in the app before then.

If you want to keep a copy of your workspace data, the workspace owner can export it from the app before deletion. An export download stays available for 7 days. After a workspace is deleted, we remove active workspace data within 30 days. Copies in encrypted backups are deleted within [N] days, unless the law requires us to keep a record for longer.

## 9. Fees

The hosted service is free during beta. If we introduce paid plans, we will give you at least 30 days' notice of the prices and payment terms before any charges apply to you. You will not be charged unless you choose to move to a paid plan, and you can stop using the service before then.

Paid plans are optional. Before you buy, we show you the price, including VAT, how often you are billed, whether the plan renews automatically, and how to cancel. You can cancel a paid plan at any time in the billing settings, and it ends at the end of the period you have paid for. If you are a consumer, you have 14 days from purchase to cancel and receive a refund. If you asked us to start the service during those 14 days, we may keep an amount proportionate to the service provided. Trials, renewal reminders and price changes will be described at checkout before paid plans open.

## 10. Your content and our rights

You keep ownership of the content in your workspace. You give us a non-exclusive, worldwide, royalty-free licence to host, store, back up, copy, display and transmit that content solely as needed to run, secure and maintain the hosted service for you, including passing it to our infrastructure providers and to any third-party clients you authorise. This licence ends when your workspace data is deleted, subject to routine backups.

We own the hosted service and its branding. This does not change the licences of the published source code, which stay under AGPL-3.0 and MIT as described in section 2.

## 11. Our liability

Nothing in these terms limits or excludes our liability for fraud or fraudulent misrepresentation, for death or personal injury caused by our negligence, or for anything else that cannot legally be limited or excluded. If you use the hosted service as a consumer, nothing in these terms affects your statutory rights under the Consumer Rights Act 2015.

Subject to that, to the extent allowed by law, whether in contract, tort (including negligence), breach of statutory duty or otherwise:

- We are not liable for any indirect or consequential loss, or for any loss of profit, revenue, business, goodwill, anticipated savings, or loss or corruption of data.
- Our total aggregate liability to you for all claims arising out of or in connection with these terms or the hosted service is limited to the greater of (a) the fees you paid us for the hosted service in the 12 months before the event giving rise to the claim, or (b) £100.

## 12. Changes to these terms

We may update these terms from time to time. If we make a material change, we will give workspace owners at least 14 days' notice by email or in the app before it takes effect (or immediate notice if required by law or for urgent security reasons). If you do not agree to the updated terms, you must stop using the hosted service and ask us to close your workspace before they take effect. Continuing to use the hosted service after the effective date means you accept the updated terms.

The date at the top of this page shows when these terms were last updated.

## 13. Governing law

These terms are governed by the law of England and Wales, and the courts of England and Wales have jurisdiction over any dispute. If you are a consumer, you also keep any mandatory protection of the law where you live, and you may bring a claim in the courts where you live.

## 14. Contact

Questions about these terms: support@nech.ai.`,
    },
  ],
};
