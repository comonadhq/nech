import type { PublicDocument } from "../../content/public-document";
import { PluggedCord } from "./cord-parts";
import { NoteCord } from "./note-cord";

export function PageCord({ family }: Pick<PublicDocument, "family">) {
  switch (family) {
    case "about":
    case "support":
    case "hub":
      return (
        <div className="page-cord">
          <NoteCord />
        </div>
      );
    case "comparison":
    case "docs":
    case "reference":
      return (
        <div className="page-cord page-cord-joined">
          <PluggedCord
            curve="M0 52Q500 216 1000 52"
            ends={["note-cord-near-end", "note-cord-far-end"]}
          />
        </div>
      );
    case "home":
    case "legal":
    case "changelog":
    case "post":
    case "guide":
      return null;
    default:
      return family satisfies never;
  }
}
