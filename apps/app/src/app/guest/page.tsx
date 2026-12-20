import type * as React from "react";
import { GuestWebView } from "../../components/guest/guest-web-view";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return {
    title: "Nech · Guest Web View",
    robots: { index: false, follow: false },
  };
}

export default function GuestPage(): React.JSX.Element {
  return <GuestWebView />;
}
