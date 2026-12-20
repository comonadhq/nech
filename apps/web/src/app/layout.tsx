import {
  NECH_BRAND_NAME,
  NECH_FAVICON_PATH,
  NECH_ICON_PNG_PATH,
  NECH_ICON_SVG_PATH,
} from "@nech/contracts";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: NECH_BRAND_NAME, template: `%s | ${NECH_BRAND_NAME}` },
  description:
    "Guides, API references and service status for the Nech messaging workspace.",
  icons: {
    icon: [
      { url: NECH_FAVICON_PATH, sizes: "any" },
      { url: NECH_ICON_SVG_PATH, type: "image/svg+xml" },
      { url: NECH_ICON_PNG_PATH, type: "image/png", sizes: "128x128" },
    ],
  },
};

export default function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <nav aria-label="Main navigation">
            <a className="wordmark" href="/">
              <img
                src={NECH_ICON_SVG_PATH}
                alt=""
                width={24}
                height={24}
                className="brand-mark"
                aria-hidden="true"
              />
              <span>{NECH_BRAND_NAME}</span>
            </a>
            <a href="/docs">Docs</a>
            <a href="/status">Status</a>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
