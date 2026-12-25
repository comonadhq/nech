import { FEED } from "../../lib/links";
import { feedEntries, feedXml } from "../../lib/public-page/site-files";

export const dynamic = "force-static";

export function GET(): Response {
  return new Response(feedXml(feedEntries()), {
    headers: { "content-type": `${FEED.type}; charset=utf-8` },
  });
}
