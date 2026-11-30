// Clerk auth gate (Next.js 15 -> middleware.ts). Pages are protected (sign-in/up public).
// API routes return JSON 401 instead of Clerk's HTML rewrite: with development keys on a
// custom domain, auth.protect() was rewriting /api/lab/* to /clerk_* (dev-browser-missing)
// and Next was caching that 404, so the Paper widget never saw the QuantLab data.
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const isPublic = createRouteMatcher(["/sign-in(.*)", "/sign-up(.*)"]);
const isApi = createRouteMatcher(["/api(.*)"]);

const authorizedParties = [
  "https://lab.expoente.digital",
  "https://driving-primate-362.clerk.accounts.dev",
  "https://driving-primate-362.accounts.dev",
];

export default clerkMiddleware(
  async (auth, req) => {
    if (isPublic(req)) return;
    if (isApi(req)) {
      const { userId } = await auth();
      if (!userId) {
        return NextResponse.json(
          { error: "unauthorized" },
          { status: 401, headers: { "cache-control": "no-store" } },
        );
      }
      return;
    }
    await auth.protect();
  },
  { authorizedParties },
);

export const config = {
  matcher: [
    "/((?!_next|[^?]*\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
