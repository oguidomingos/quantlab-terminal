// Clerk auth gate (Next.js 15 -> middleware.ts). Pages are protected (sign-in/up public).
// API routes return JSON 401 instead of Clerk's HTML rewrite: with development keys on a
// custom domain, auth.protect() was rewriting /api/lab/* to /clerk_* (dev-browser-missing)
// and Next was caching that 404, so the Paper widget never saw the QuantLab data.
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextFetchEvent, NextRequest, NextResponse } from "next/server";

const isPublic = createRouteMatcher(["/sign-in(.*)", "/sign-up(.*)"]);
const isApi = createRouteMatcher(["/api(.*)"]);

const EDGE_HOST = "lab.expoente.digital";

const authorizedParties = [
  "https://lab.expoente.digital",
  "https://driving-primate-362.clerk.accounts.dev",
  "https://driving-primate-362.accounts.dev",
];

/** nginx terminates TLS and sets X-Forwarded-Proto=https, but Traefik on :18080
 *  overwrites that to http (trustedIPs does not include 127.0.0.1). Clerk then
 *  mints/validates handshake JWTs with azp "http://lab.expoente.digital".
 *  Restore https via forwarded headers only — do not rewrite req.url to the
 *  public origin (that made Clerk issue an absolute rewrite to
 *  https://lab.expoente.digital/clerk_* and the request hairpinned back
 *  through nginx). Do not change Traefik globally. */
function withEdgeHttps(req: NextRequest): NextRequest {
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.hostname)
    .split(",")[0]
    .trim()
    .split(":")[0];
  if (host !== EDGE_HOST) return req;

  const proto = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim();
  const xfHost = (req.headers.get("x-forwarded-host") ?? "").split(",")[0].trim();
  if (proto === "https" && (xfHost === EDGE_HOST || xfHost === "")) return req;

  const headers = new Headers(req.headers);
  headers.set("x-forwarded-proto", "https");
  headers.set("x-forwarded-host", EDGE_HOST);
  headers.set("x-forwarded-port", "443");
  return new NextRequest(req.url, { method: req.method, headers });
}

const clerk = clerkMiddleware(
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

export default function middleware(req: NextRequest, event: NextFetchEvent) {
  return clerk(withEdgeHttps(req), event);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
