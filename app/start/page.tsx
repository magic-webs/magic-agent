"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { useCachedQuery } from "@/lib/use-cached-query";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { AnimatedLogo } from "@/components/animated-logo";
import { useSession } from "@/components/use-session";

const MAGICWEBS_URL =
  process.env.NEXT_PUBLIC_MAGICWEBS_URL || "https://build.magicwebs.ai";

function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/**
 * Where a personal account lands when it has no workspace in its session
 * cookie: one opened on Magicwebs or with Google before its first workspace,
 * or one whose workspaces were all added after it signed in here.
 */
export default function StartPage() {
  const router = useRouter();
  const workspaces = useCachedQuery(api.workspaces.mine);
  const createWorkspace = useMutation(api.workspaces.createForUser);
  const { signOut } = useSession();
  const first = workspaces?.[0];
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (first) router.replace(`/w/${first.slug}`);
  }, [first, router]);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { slug } = await createWorkspace({
        name,
        timezone: browserTimezone(),
        source: "signup",
      });
      window.location.assign(`/w/${slug}/onboarding`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-svh place-items-center bg-muted/40 px-4 py-10">
      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        <AnimatedLogo className="h-6" />
        {workspaces === undefined || first ? (
          <Spinner />
        ) : (
          <Card className="w-full">
            <CardHeader>
              <CardTitle>Create your workspace</CardTitle>
              <CardDescription>
                Name your business to open a workspace and build your own
                agents. Your agent will introduce itself under this name.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {error ? (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="business">Business name</Label>
                <Input
                  id="business"
                  autoFocus
                  autoComplete="organization"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void create();
                  }}
                />
              </div>
              <Button onClick={() => void create()} disabled={busy || !name.trim()}>
                {busy ? <Spinner /> : null} Create my workspace
              </Button>
              <p className="pt-1 text-center text-xs text-muted-foreground">
                Building a website?{" "}
                <a
                  href={`${MAGICWEBS_URL}/dashboard`}
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  Open Magicwebs
                </a>{" "}
                instead. Each site gets its own workspace.
              </p>
              <Button variant="ghost" onClick={signOut}>
                Sign out
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
