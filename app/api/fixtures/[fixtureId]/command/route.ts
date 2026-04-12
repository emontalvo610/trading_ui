import { NextResponse } from "next/server";

import { getEngine } from "@/lib/server/engine-singleton";
import type { CommandAction } from "@/lib/types";

function isCommandAction(value: unknown): value is CommandAction {
  return value === "suspend" || value === "resume";
}

export async function POST(
  request: Request,
  context: { params: Promise<{ fixtureId: string }> },
) {
  const { fixtureId } = await context.params;
  const payload = (await request.json().catch(() => null)) as
    | { command?: unknown }
    | null;

  if (!payload || !isCommandAction(payload.command)) {
    return NextResponse.json(
      { error: "command must be either suspend or resume." },
      { status: 400 },
    );
  }

  try {
    const result = getEngine().commandFixture(fixtureId, payload.command);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to process command.",
      },
      { status: 404 },
    );
  }
}
