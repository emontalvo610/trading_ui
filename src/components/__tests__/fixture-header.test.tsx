// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { FixtureHeader } from "@/components/fixture-header";
import type { FixtureSummary } from "@/lib/client/trading-client";
import { testFixtures } from "@/test/test-data";

describe("FixtureHeader", () => {
  it("sends suspend and resume commands with the correct button state", async () => {
    const user = userEvent.setup();
    const onCommand = vi.fn();

    const runningSummary: FixtureSummary = {
      fixture: testFixtures[0],
      quotingState: "running",
      activeCount: 5,
      totalCount: 9,
      lastUpdated: "2026-04-07T00:03:00.000Z",
    };

    const { rerender } = render(
      <FixtureHeader
        commandError={null}
        onCommand={onCommand}
        pendingFixtureId={null}
        summary={runningSummary}
      />,
    );

    await user.click(screen.getByRole("button", { name: /suspend quoting/i }));
    expect(onCommand).toHaveBeenCalledWith("suspend");
    expect(screen.getByRole("button", { name: /resume quoting/i })).toBeDisabled();

    rerender(
      <FixtureHeader
        commandError={null}
        onCommand={onCommand}
        pendingFixtureId={null}
        summary={{
          ...runningSummary,
          quotingState: "suspended",
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: /resume quoting/i }));
    expect(onCommand).toHaveBeenCalledWith("resume");
  });
});
