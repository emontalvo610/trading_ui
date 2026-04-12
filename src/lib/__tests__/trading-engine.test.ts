import { describe, expect, it } from "vitest";

import { isActiveStatus } from "@/lib/types";
import { TradingEngine } from "@/lib/server/trading-engine";
import { testFixtures, testOrders } from "@/test/test-data";

describe("TradingEngine", () => {
  it("computes active orders from seed data", () => {
    const engine = new TradingEngine({
      fixtures: testFixtures,
      orders: testOrders,
      autoStart: false,
    });

    const snapshot = engine.getBootstrapSnapshot();
    const activeCount = snapshot.orders.filter((order) =>
      isActiveStatus(order.status),
    ).length;

    expect(activeCount).toBe(2);
    expect(engine.getDefaultFixtureId()).toBe("fixture-1");
  });

  it("suspends a fixture by canceling active orders and resumes with new flow", () => {
    const engine = new TradingEngine({
      fixtures: testFixtures,
      orders: testOrders,
      autoStart: false,
      random: () => 0.5,
      now: () => new Date("2026-04-07T00:10:00.000Z"),
    });

    const events: string[] = [];
    engine.subscribe((event) => {
      events.push(event.kind);
    });

    engine.commandFixture("fixture-1", "suspend");

    const afterSuspend = engine.getBootstrapSnapshot();
    const fixtureOneOrders = afterSuspend.orders.filter(
      (order) => order.fixture_id === "fixture-1",
    );

    expect(events).toContain("order_batch");
    expect(events).toContain("fixture_state");
    expect(
      fixtureOneOrders.filter((order) => isActiveStatus(order.status)),
    ).toHaveLength(0);
    expect(afterSuspend.fixtureStates["fixture-1"]).toBe("suspended");

    engine.commandFixture("fixture-1", "resume");

    const afterResume = engine.getBootstrapSnapshot();
    const resumedOrders = afterResume.orders.filter(
      (order) =>
        order.fixture_id === "fixture-1" &&
        order.client_order_id.startsWith("SIM-"),
    );

    expect(afterResume.fixtureStates["fixture-1"]).toBe("running");
    expect(resumedOrders.length).toBeGreaterThan(0);
    expect(
      resumedOrders.some(
        (order) => order.status === "Ack" || order.status === "PartiallyFilled",
      ),
    ).toBe(true);
  });

  it("produces synthetic updates during a simulation tick", () => {
    const engine = new TradingEngine({
      fixtures: testFixtures,
      orders: testOrders,
      autoStart: false,
      random: () => 0.4,
      now: () => new Date("2026-04-07T00:10:14.000Z"),
    });

    const emittedMessages: number[] = [];
    engine.subscribe((event) => {
      if (event.kind === "order_batch") {
        emittedMessages.push(event.message.updates.length);
      }
    });

    const updateCount = engine.runSimulationTick();

    expect(updateCount).toBeGreaterThan(0);
    expect(emittedMessages[0]).toBe(updateCount);
  });
});
