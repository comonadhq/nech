import type * as React from "react";
import { BrandLockup } from "../../components/brand-mark";
import { GuestWebView } from "../../components/guest/guest-web-view";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return {
    title: "Nech · Guest Web View",
    robots: { index: false, follow: false },
  };
}

export default function GuestPage(): React.JSX.Element {
  return (
    <>
      <header className="border-b border-edge bg-surface">
        <div className="mx-auto max-w-4xl px-4 py-3 sm:px-6">
          <BrandLockup />
        </div>
      </header>
      <GuestWebView />
    </>
  );
}
