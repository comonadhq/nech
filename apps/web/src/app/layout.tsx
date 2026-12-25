import {
  NECH_BRAND_NAME,
  NECH_FAVICON_PATH,
  NECH_ICON_PNG_PATH,
  NECH_ICON_SVG_PATH,
  NECH_WEBSITE_URL,
  SHARE_CARD,
  shareOpenGraph,
} from "@nech/contracts";
import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { ProductLogoSprite } from "../components/product-logo-sprite";
import "./globals.css";

const familjenGrotesk = localFont({
  src: [
    {
      path: "../../../../node_modules/@fontsource/familjen-grotesk/files/familjen-grotesk-latin-600-normal.woff2",
      weight: "600",
    },
    {
      path: "../../../../node_modules/@fontsource/familjen-grotesk/files/familjen-grotesk-latin-700-normal.woff2",
      weight: "700",
    },
  ],
  variable: "--font-familjen-grotesk",
  adjustFontFallback: false,
  fallback: ["Familjen Grotesk Spare"],
});

const geistSans = localFont({
  src: "../../../../node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2",
  weight: "100 900",
  variable: "--font-geist-sans",
  adjustFontFallback: false,
  fallback: ["Geist Spare"],
});

const geistMono = localFont({
  src: "../../../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
  weight: "100 900",
  variable: "--font-geist-mono",
  adjustFontFallback: false,
  preload: false,
});

export const metadata: Metadata = {
  metadataBase: new URL(NECH_WEBSITE_URL),
  title: { default: NECH_BRAND_NAME, template: `%s | ${NECH_BRAND_NAME}` },
  description:
    "Guides, API references and service status for the Nech messaging workspace.",
  openGraph: { ...shareOpenGraph("home"), url: "./" },
  twitter: SHARE_CARD,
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
    <html lang="en" className="bg-surface">
      <body
        className={`marketing min-h-dvh ${familjenGrotesk.variable} ${geistSans.variable} ${geistMono.variable}`}
      >
        <ProductLogoSprite />
        {children}
        <script
          async
          src="https://plausible.io/js/pa-U2CFj3c3zSaEXocwplO9g.js"
        />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)},plausible.init=plausible.init||function(i){plausible.o=i||{}};plausible.init()",
          }}
        />
      </body>
    </html>
  );
}
