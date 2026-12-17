import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Nech", template: "%s | Nech" },
  description:
    "Guides, API references and service status for the Nech messaging workspace.",
};

export default function Layout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <nav aria-label="Main navigation">
            <a className="wordmark" href="/">
              Nech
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
