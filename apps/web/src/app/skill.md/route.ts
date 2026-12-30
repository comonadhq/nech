import { skillMarkdown } from "../../lib/agent-skill";

export const dynamic = "force-static";

export function GET(): Response {
  return skillMarkdown();
}
