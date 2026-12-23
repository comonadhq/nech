import localFont from "next/font/local";
import type { ReactNode } from "react";
import { ProductLogoSprite } from "../../components/product-logo-sprite";

const familjenGrotesk = localFont({
  src: [
    {
      path: "../../../../../node_modules/@fontsource/familjen-grotesk/files/familjen-grotesk-latin-600-normal.woff2",
      weight: "600",
    },
    {
      path: "../../../../../node_modules/@fontsource/familjen-grotesk/files/familjen-grotesk-latin-700-normal.woff2",
      weight: "700",
    },
  ],
  variable: "--font-familjen-grotesk",
});

const geistSans = localFont({
  src: "../../../../../node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2",
  weight: "100 900",
  variable: "--font-geist-sans",
});

const geistMono = localFont({
  src: "../../../../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
  weight: "100 900",
  variable: "--font-geist-mono",
  adjustFontFallback: false,
  preload: false,
});

export default function MarketingLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <div
      className={`marketing min-h-dvh ${familjenGrotesk.variable} ${geistSans.variable} ${geistMono.variable}`}
    >
      <ProductLogoSprite />
      {children}
    </div>
  );
}
