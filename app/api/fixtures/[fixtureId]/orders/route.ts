import { NextResponse } from "next/server";

import { getEngine } from "@/lib/server/engine-singleton";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ fixtureId: string }> },
) {
  const { fixtureId } = await context.params;

  try {
    return NextResponse.json(getEngine().getFixtureOrdersSnapshot(fixtureId), {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to fetch fixture orders.",
      },
      { status: 404 },
    );
  }
}

