import { describe, expect, it } from "vitest";

import { TradingClient } from "@/lib/client/trading-client";
import type { BootstrapSnapshot } from "@/lib/types";
import { testFixtures, testOrders } from "@/test/test-data";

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

describe("TradingClient", () => {
  it("returns a stable snapshot reference until state changes", () => {
    const client = new TradingClient(snapshot);

    try {
      const firstSnapshot = client.getSnapshot();
      const secondSnapshot = client.getSnapshot();

      expect(secondSnapshot).toBe(firstSnapshot);

      client.setConnectionStatus("open");

      const updatedSnapshot = client.getSnapshot();
      const repeatedUpdatedSnapshot = client.getSnapshot();

      expect(updatedSnapshot).not.toBe(firstSnapshot);
      expect(updatedSnapshot.connectionStatus).toBe("open");
      expect(repeatedUpdatedSnapshot).toBe(updatedSnapshot);
    } finally {
      client.destroy();
    }
  });
});
