import { NextResponse } from "next/server";

import { getEngine } from "@/lib/server/engine-singleton";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const active = searchParams.get("active");

  if (active !== "true") {
    return NextResponse.json(
      { error: "Only active=true is currently supported." },
      { status: 400 },
    );
  }

  return NextResponse.json(getEngine().getActiveOrdersSnapshot(), {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

