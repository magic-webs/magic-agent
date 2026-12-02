import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { ConvexError } from "convex/values";
import { api } from "@/convex/_generated/api";
import { convexServerClient, errorMessage } from "@/lib/convex-server";
import {
  CHALLENGE_COOKIE,
  SOCIAL_SIGNUP_COOKIE,
  SOCIAL_VERIFIER_COOKIE,
  challengeCookieOptions,
  landingPath,
  setSessionCookies,
  socialCookieOptions,
} from "@/lib/session";

function to(request: NextRequest, path: string, query: Record<string, string> = {}) {
  const url = new URL(path, request.url);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const jar = await cookies();
  const verifier = jar.get(SOCIAL_VERIFIER_COOKIE)?.value;
  jar.delete(SOCIAL_VERIFIER_COOKIE);

  const failed = params.get("error");
  if (failed) return to(request, "/login", failed === "cancelled" ? {} : { error: failed });

  const ticket = params.get("ticket");
  if (!ticket || !verifier) {
    return to(request, "/login", { error: "This sign-in has expired. Try again." });
  }

  try {
    const outcome = await convexServerClient().action(api.auth.finishGoogleSignIn, {
      ticket,
      verifier,
    });
    if (outcome.status === "signedIn") {
      setSessionCookies(jar, outcome.sessionToken, outcome.role, outcome.workspaceSlug);
      return to(request, landingPath(outcome.role, outcome.workspaceSlug));
    }
    if (outcome.status === "signUp") {
      jar.set({ name: SOCIAL_SIGNUP_COOKIE, value: outcome.challenge, ...socialCookieOptions() });
      return to(request, "/signup", { social: "google", email: outcome.email, name: outcome.name });
    }
    jar.set({ name: CHALLENGE_COOKIE, value: outcome.challenge, ...challengeCookieOptions() });
    return outcome.status === "twoFactor"
      ? to(request, "/login", { step: "twoFactor" })
      : to(request, "/login", {
          step: "sessionActive",
          device: outcome.activeSession.device ?? "",
          at: String(outcome.activeSession.lastUsedAt),
        });
  } catch (error) {
    return to(request, "/login", { error: errorMessage(error) });
  }
}

export async function POST(request: NextRequest) {
  let body: { name?: unknown; businessName?: unknown; timezone?: unknown; locale?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const text = (value: unknown) => (typeof value === "string" ? value : undefined);
  const jar = await cookies();
  const challenge = jar.get(SOCIAL_SIGNUP_COOKIE)?.value;
  if (!challenge) {
    return NextResponse.json(
      { error: "This sign-up has expired. Start again.", restart: true },
      { status: 400 }
    );
  }
  try {
    const done = await convexServerClient().action(api.auth.finishSocialSignUp, {
      challenge,
      name: text(body.name) ?? "",
      businessName: text(body.businessName) ?? "",
      timezone: text(body.timezone),
      locale: text(body.locale),
    });
    jar.delete(SOCIAL_SIGNUP_COOKIE);
    setSessionCookies(jar, done.sessionToken, done.role, done.workspaceSlug);
    return NextResponse.json({
      redirectTo: done.workspaceSlug ? `/w/${done.workspaceSlug}/onboarding` : "/",
    });
  } catch (error) {
    const data: unknown = error instanceof ConvexError ? error.data : null;
    const restart = Boolean(data && typeof data === "object" && "restart" in data && data.restart);
    if (restart) jar.delete(SOCIAL_SIGNUP_COOKIE);
    return NextResponse.json({ error: errorMessage(error), restart }, { status: 400 });
  }
}
