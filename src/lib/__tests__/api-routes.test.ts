import { describe, expect, it, afterEach } from "vitest";

import { GET as getBootstrap } from "../../../app/api/bootstrap/route";
import { POST as postCommand } from "../../../app/api/fixtures/[fixtureId]/command/route";
import { setEngineForTests } from "@/lib/server/engine-singleton";
import { TradingEngine } from "@/lib/server/trading-engine";
import { testFixtures, testOrders } from "@/test/test-data";

describe("API routes", () => {
  afterEach(() => {
    setEngineForTests(undefined);
  });

  it("returns the bootstrap snapshot", async () => {
    const engine = new TradingEngine({
      fixtures: testFixtures,
      orders: testOrders,
      autoStart: false,
    });
    setEngineForTests(engine);

    const response = await getBootstrap();
    const payload = (await response.json()) as {
      fixtures: unknown[];
      orders: unknown[];
      fixtureStates: Record<string, string>;
    };

    expect(response.status).toBe(200);
    expect(payload.fixtures).toHaveLength(2);
    expect(payload.orders).toHaveLength(3);
    expect(payload.fixtureStates["fixture-1"]).toBe("running");
  });

  it("accepts suspend commands and rejects unknown fixtures", async () => {
    const engine = new TradingEngine({
      fixtures: testFixtures,
      orders: testOrders,
      autoStart: false,
    });
    setEngineForTests(engine);

    const okResponse = await postCommand(
      new Request("http://localhost/api/fixtures/fixture-1/command", {
        method: "POST",
        body: JSON.stringify({ command: "suspend" }),
      }),
      { params: Promise.resolve({ fixtureId: "fixture-1" }) },
    );

    expect(okResponse.status).toBe(200);
    expect((await okResponse.json()) as { quotingState: string }).toMatchObject({
      quotingState: "suspended",
    });

    const missingResponse = await postCommand(
      new Request("http://localhost/api/fixtures/missing/command", {
        method: "POST",
        body: JSON.stringify({ command: "resume" }),
      }),
      { params: Promise.resolve({ fixtureId: "missing" }) },
    );

    expect(missingResponse.status).toBe(404);
  });
});
