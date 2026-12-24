import { NextResponse } from "next/server";
import { baseUrl } from "@/lib/oauth";

export const runtime = "nodejs";

const CORS = { "access-control-allow-origin": "*" };

/** RFC 9728 — tells a client where to find the authorization server for /mcp. */
export async function GET(request: Request) {
  const base = baseUrl(request);
  return NextResponse.json(
    {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ["header"],
    },
    { headers: CORS },
  );
}

export async function OPTIONS() {
  return new Response(null, { headers: CORS });
}
