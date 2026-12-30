import {
  NECH_FAVICON_PATH,
  NECH_ICON_PNG_PATH,
  NECH_ICON_SVG_PATH,
  PORTAL_PREVIEWS,
  SHARE_CARD,
} from "@nech/contracts";
import { TYPED_TEXT_SCRIPT } from "@nech/ui";
import type { Metadata, Viewport } from "next";
import type * as React from "react";
import { Providers } from "../components/providers";
import { EARLY_PRESS_SCRIPT } from "../lib/early-press";
import { LOST_PAGE_SCRIPT } from "../lib/lost-page";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  ...PORTAL_PREVIEWS.portal,
  twitter: SHARE_CARD,
  icons: {
    icon: [
      { url: NECH_FAVICON_PATH, sizes: "any" },
      { url: NECH_ICON_SVG_PATH, type: "image/svg+xml" },
      { url: NECH_ICON_PNG_PATH, type: "image/png", sizes: "128x128" },
    ],
  },
};

export default function RootLayout({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: TYPED_TEXT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: EARLY_PRESS_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: LOST_PAGE_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-canvas text-ink antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
