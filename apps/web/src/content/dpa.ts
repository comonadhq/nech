import type { PublicDocument } from "./public-document";

export const DPA: PublicDocument = {
  family: "legal",
  label: "Data processing terms",
  title: "Data processing terms",
  metaTitle: "Data processing terms | Nech",
  description:
    "Data processing terms between a customer and Comonad Limited for workspace content in the hosted Nech service.",
  lead: 'These terms form part of the Terms of service between the customer ("Customer") and Comonad Limited ("Comonad").',
  blocks: [
    {
      kind: "prose",
      markdown: `## 1. Roles

For workspace content, the Customer is the controller (or a processor for its own controller) and Comonad is the processor. For account, billing, security and website data, Comonad is the controller, as described in the [privacy notice](/privacy).

## 2. Scope

Subject matter: providing the hosted Nech service. Duration: the term of the Customer's use plus the deletion period. Nature and purpose: hosting, storing, transmitting, backing up, scanning and, for internal AI features, analysing workspace content to provide the service. Data: messages, files, names, email addresses, contact details and any other personal data the Customer or its users put in the workspace. Data subjects: the Customer's members, guests, contacts and anyone mentioned in workspace content.

## 3. Instructions

Comonad processes workspace content only on the Customer's documented instructions, including these terms and the settings the Customer chooses, unless UK law requires otherwise. If so, Comonad will tell the Customer before processing, unless the law forbids it.

## 4. Confidentiality

People authorised to process the data are bound by confidentiality.

## 5. Security

Comonad keeps appropriate technical and organisational measures under UK GDPR Article 32, as described at [nech.ai/docs/security](/docs/security).

## 6. Subprocessors

The Customer gives general authorisation for the subprocessors listed at [nech.ai/subprocessors](/subprocessors). Comonad will give at least 30 days' notice of a new subprocessor, and the Customer may object on reasonable data protection grounds. Comonad imposes data protection terms on each subprocessor that are no less protective than these terms, and remains responsible for them.

## 7. International transfers

Comonad will not transfer workspace content outside the UK except under a lawful transfer mechanism.

## 8. Assistance

Comonad will help the Customer respond to data subject requests, and with security, breach notification, data protection impact assessments and consultations with the ICO, taking into account the nature of processing.

## 9. Breach notice

Comonad will tell the Customer without undue delay after becoming aware of a personal data breach affecting workspace content.

## 10. Deletion or return

When the service ends, the Customer can export its workspace. Comonad then deletes workspace content as set out in the [Terms](/terms), except copies in backups, which are deleted on the backup cycle, and records the law requires Comonad to keep.

## 11. Audits

Comonad will make available the information reasonably needed to show compliance, and allow audits, including inspections, by the Customer or an auditor it mandates, on reasonable notice, no more than once a year unless a breach or regulator request requires more.

Contact: privacy@nech.ai.`,
    },
  ],
};
