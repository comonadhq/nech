import {
  NECH_BRAND_NAME,
  NECH_FAVICON_PATH,
  NECH_ICON_PNG_PATH,
  NECH_ICON_SVG_PATH,
  NECH_WEBSITE_URL,
} from "@nech/contracts";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(NECH_WEBSITE_URL),
  title: { default: NECH_BRAND_NAME, template: `%s | ${NECH_BRAND_NAME}` },
  description:
    "Guides, API references and service status for the Nech messaging workspace.",
  icons: {
    icon: [
      { url: NECH_FAVICON_PATH, sizes: "any" },
      { url: NECH_ICON_SVG_PATH, type: "image/svg+xml" },
      { url: NECH_ICON_PNG_PATH, type: "image/png", sizes: "128x128" },
    ],
    apple: [{ url: "/apple-icon", type: "image/png", sizes: "180x180" }],
  },
};

export default function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
