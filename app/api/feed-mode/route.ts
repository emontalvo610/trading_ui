import { NextResponse } from "next/server";

import { getEngine } from "@/lib/server/engine-singleton";
import type { FeedMode } from "@/lib/types";

function isFeedMode(value: unknown): value is FeedMode {
  return value === "paused" || value === "normal" || value === "burst";
}

export async function POST(request: Request) {
  const payload = (await request.json().catch(() => null)) as
    | { feedMode?: unknown }
    | null;

  if (!payload || !isFeedMode(payload.feedMode)) {
    return NextResponse.json(
      { error: "feedMode must be one of paused, normal, or burst." },
      { status: 400 },
    );
  }

  const feedMode = getEngine().setFeedMode(payload.feedMode);
  return NextResponse.json({ ok: true, feedMode });
}
