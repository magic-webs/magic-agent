import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { api } from "@/convex/_generated/api";
import { convexServerClient, errorMessage } from "@/lib/convex-server";
import { describeUserAgent } from "@/lib/device";
import { SOCIAL_VERIFIER_COOKIE, socialCookieOptions } from "@/lib/session";

export async function GET(request: NextRequest) {
  try {
    const { url, verifier } = await convexServerClient().action(api.auth.startGoogleSignIn, {
      client: "web",
      device: describeUserAgent(request.headers.get("user-agent")),
    });
    const jar = await cookies();
    jar.set({ name: SOCIAL_VERIFIER_COOKIE, value: verifier, ...socialCookieOptions() });
    return NextResponse.redirect(url);
  } catch (error) {
    const back = new URL("/login", request.url);
    back.searchParams.set("error", errorMessage(error));
    return NextResponse.redirect(back);
  }
}
