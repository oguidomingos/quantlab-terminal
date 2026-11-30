import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Proxy /api/lab/* → QuantLab FastAPI (Python). More specific than app/api/[...path], so Next
// routes lab calls here and everything else to the original Express API.
const LAB_API_URL = process.env.LAB_API_URL ?? "http://127.0.0.1:8000";

async function proxy(req: NextRequest, path: string[]): Promise<NextResponse> {
  const url = `${LAB_API_URL}/api/lab/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
  const headers = new Headers();
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.method !== "DELETE";
  try {
    const upstream = await fetch(url, {
      method: req.method,
      headers,
      body: hasBody ? await req.text() : undefined,
      cache: "no-store",
    });
    const body = upstream.status === 204 ? null : await upstream.arrayBuffer();
    return new NextResponse(body, {
      status: upstream.status,
      headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return NextResponse.json({ error: `QuantLab API unreachable at ${LAB_API_URL}` }, { status: 502 });
  }
}

type RouteContext = { params: Promise<{ path: string[] }> };

export async function GET(req: NextRequest, ctx: RouteContext) {
  return proxy(req, (await ctx.params).path);
}
export async function POST(req: NextRequest, ctx: RouteContext) {
  return proxy(req, (await ctx.params).path);
}
