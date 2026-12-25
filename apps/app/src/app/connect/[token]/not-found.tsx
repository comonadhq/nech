import { PORTAL_PREVIEWS } from "@nech/contracts";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import type { Metadata } from "next";
import { BrandLockup } from "../../../components/brand-mark";

export const metadata: Metadata = {
  ...PORTAL_PREVIEWS.connect,
  robots: { index: false, follow: false },
};

export default function ConnectNotFound() {
  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas px-4 py-12"
      data-testid="connect-lost-page"
    >
      <BrandLockup />
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">This link does not open a chat</CardTitle>
          <CardDescription>
            The link can be cut short, used, ended or stopped.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-ink">
          <p>
            Compare the address with the message that you got. A part of it can
            be missing at the end.
          </p>
          <p>
            If the address is complete, ask the person who sent it for a new
            link.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
