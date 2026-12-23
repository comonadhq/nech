import { PORTAL_PREVIEWS } from "@nech/contracts";
import type { Metadata } from "next";

export { default } from "../../not-found";

export const metadata: Metadata = {
  ...PORTAL_PREVIEWS.connect,
  robots: { index: false, follow: false },
};
