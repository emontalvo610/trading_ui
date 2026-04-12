// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { FixtureSummary } from "@/lib/client/trading-client";
import { FixtureSidebar } from "@/components/fixture-sidebar";
import { testFixtures } from "@/test/test-data";

const summaries: FixtureSummary[] = [
  {
    fixture: testFixtures[0],
    quotingState: "running",
    activeCount: 7,
    totalCount: 12,
    lastUpdated: "2026-04-07T00:02:00.000Z",
  },
  {
    fixture: testFixtures[1],
    quotingState: "suspended",
    activeCount: 0,
    totalCount: 4,
    lastUpdated: "2026-04-07T00:04:00.000Z",
  },
];

describe("FixtureSidebar", () => {
  it("filters fixtures and emits selection", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    render(
      <FixtureSidebar
        onSelect={onSelect}
        selectedFixtureId="fixture-1"
        summaries={summaries}
      />,
    );

    await user.type(
      screen.getByPlaceholderText("Search team, league, or sport"),
      "arsenal",
    );

    expect(screen.getByText("Chelsea at Arsenal")).toBeInTheDocument();
    expect(screen.queryByText("Celtics at Lakers")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /chelsea at arsenal/i }));
    expect(onSelect).toHaveBeenCalledWith("fixture-2");
  });
});
