import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { PublicPage } from "../lib/public-page/page";
import {
  markdownAddress,
  markdownPath,
} from "../lib/public-page/page-markdown";
import { assistantLinks } from "../lib/public-page/page-prompt";
import { PageActionsControl } from "./page-actions-control";

export function PageActions({
  path,
  document,
}: Pick<PublicPage, "path" | "document">) {
  return (
    <PageActionsControl
      markdown={markdownPath(path)}
      assistants={
        document.family === "legal"
          ? null
          : assistantLinks({
              page: `${NECH_WEBSITE_URL}${path}`,
              markdown: markdownAddress(path),
            })
      }
    />
  );
}
