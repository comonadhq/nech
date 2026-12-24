import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { BrandLockup } from "../components/brand-mark";
import { SignedInPerson } from "../components/signed-in-person";

export default function ForbiddenPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas px-4 py-12">
      <SignedInPerson />
      <BrandLockup />
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-danger text-danger-ink shadow-card">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold uppercase tracking-widest text-danger">
            403 Forbidden
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle as="h1">Workspace admin access required</CardTitle>
            <CardDescription>
              Only workspace owners and admins can view or manage connections,
              credentials, signing secrets, and webhook deliveries.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="primary"
              className="w-full"
              render={<Link href="/onboarding" />}
            >
              <span>Return to workspaces</span>
            </Button>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
