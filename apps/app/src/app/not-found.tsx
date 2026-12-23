import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import Link from "next/link";
import { BrandLockup } from "../components/brand-mark";

export const metadata = { title: "Page not found" };

export default function NotFoundPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas px-4 py-12">
      <BrandLockup />
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">This page is not available</CardTitle>
          <CardDescription>
            The link may be wrong, used or expired. Ask the person who sent it
            for a new one.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="primary" render={<Link href="/login" />}>
            Sign in
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
