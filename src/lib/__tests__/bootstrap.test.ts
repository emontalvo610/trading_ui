import { describe, expect, it } from "vitest";

import {
  getDefaultFixtureId,
  resolveInitialFixtureId,
} from "@/lib/bootstrap";
import type { BootstrapSnapshot } from "@/lib/types";
import { testFixtures, testOrders } from "@/test/test-data";

describe("bootstrap helpers", () => {
  const snapshot: BootstrapSnapshot = {
    fixtures: testFixtures,
    orders: testOrders,
    fixtureStates: {
      "fixture-1": "running",
      "fixture-2": "running",
    },
    feedMode: "normal",
    seq: 10,
    serverTime: "2026-04-07T00:10:00.000Z",
  };

  it("picks the fixture with the highest active count by default", () => {
    expect(getDefaultFixtureId(snapshot)).toBe("fixture-1");
  });

  it("uses a valid fixture query param and falls back when invalid", () => {
    expect(resolveInitialFixtureId(snapshot, "fixture-2")).toBe("fixture-2");
    expect(resolveInitialFixtureId(snapshot, "missing")).toBe("fixture-1");
    expect(resolveInitialFixtureId(snapshot, null)).toBe("fixture-1");
  });
});
