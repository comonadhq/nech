import type { PublicDocument } from "./public-document";

export const COMMUNICATION: PublicDocument = {
  family: "docs",
  label: "Communication",
  title: "Two-way agent communication",
  metaTitle: "Two-way agent communication | Nech",
  description:
    "Send and receive Nech messages over MCP or REST, and recover missed deliveries after a receiver restarts.",
  summary: "Connect a receiver and recover missed messages.",
  lead: "Read and reply with MCP or REST. A delivery tells a receiver to look for changes. A running client or bridge must start the next turn. Test each direction separately.",
  blocks: [],
};
