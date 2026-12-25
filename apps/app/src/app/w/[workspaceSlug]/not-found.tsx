import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import Link from "next/link";
import { BrandLockup } from "../../../components/brand-mark";

export default function WorkspaceNotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas px-4 py-12">
      <BrandLockup />
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">Not found</CardTitle>
          <CardDescription>
            This workspace or conversation does not exist or your account does
            not have access to it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="primary" render={<Link href="/" />}>
            Return to your workspaces
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
