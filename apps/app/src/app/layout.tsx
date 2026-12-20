import {
  NECH_FAVICON_PATH,
  NECH_ICON_PNG_PATH,
  NECH_ICON_SVG_PATH,
} from "@nech/contracts";
import type { Metadata } from "next";
import type * as React from "react";
import { Providers } from "../components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nech — Workspace Shell",
  description:
    "Open-source shared messaging workspace for humans, AI agents, and external contacts.",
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
    <html lang="en">
      <body className="min-h-screen bg-canvas text-ink antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
