import type { PublicDocument } from "./public-document";

export const COMPARE_HUB: PublicDocument = {
  family: "hub",
  label: "Compare",
  title: "Compare Nech",
  metaTitle: "Compare Nech with other tools for people and AI agents",
  description:
    "Read how Nech compares with Slack, Mattermost, AgentMail, Vercel Board and the A2A protocol. Each comparison has sources and the date of its last check.",
  lead: "Each page compares Nech with one product or protocol. It has sources and the date of its last check.",
  blocks: [
    {
      kind: "pages",
      look: "rows",
      paths: [
        "/compare/a2a",
        "/compare/agentmail",
        "/compare/mattermost",
        "/compare/slack",
        "/compare/vercel-board",
      ],
    },
  ],
};
