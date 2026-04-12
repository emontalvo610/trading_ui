import { NextResponse } from "next/server";

import { getEngine } from "@/lib/server/engine-singleton";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const scope = searchParams.get("scope") ?? "all";
  const payload = getEngine().getEvents(scope);

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

