import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import Link from "next/link";

export default function WorkspaceNotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">Not found</CardTitle>
          <CardDescription>
            This workspace or conversation does not exist or your account does
            not have access to it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="primary" render={<Link href="/onboarding" />}>
            Return to your workspaces
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
