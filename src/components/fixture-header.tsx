import clsx from "clsx";

import type { FixtureSummary } from "@/lib/client/trading-client";
import { formatStartTime } from "@/lib/format";
import type { CommandAction } from "@/lib/types";

export function FixtureHeader({
  summary,
  pendingFixtureId,
  commandError,
  onCommand,
}: {
  summary: FixtureSummary | null;
  pendingFixtureId: string | null;
  commandError: string | null;
  onCommand: (command: CommandAction) => void;
}) {
  if (!summary) {
    return (
      <section className="panel rounded-[24px] px-4 py-3">
        <p className="text-sm text-[var(--muted)]">
          Select a fixture to inspect its order flow.
        </p>
      </section>
    );
  }

  const isPending = pendingFixtureId === summary.fixture.fixture_id;
  const isSuspended = summary.quotingState === "suspended";

  return (
    <section className="panel rounded-[24px] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[var(--muted)]">
              Selected fixture
            </p>
            <span
              className={clsx(
                "rounded-full px-2.5 py-1 text-xs font-semibold",
                isSuspended
                  ? "bg-[rgba(176,42,55,0.12)] text-[var(--negative)]"
                  : "bg-[rgba(21,115,71,0.12)] text-[var(--positive)]",
              )}
            >
              {isSuspended ? "Suspended" : "Running"}
            </span>
          </div>
          <h2 className="mt-1 text-lg font-semibold tracking-tight text-[var(--ink)]">
            {summary.fixture.event_title}
          </h2>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {summary.fixture.away_team} at {summary.fixture.home_team} ·{" "}
            {summary.fixture.league} · {formatStartTime(summary.fixture.start_time)}
            {" · "}
            {summary.activeCount}/{summary.totalCount} active/tracked
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            className="rounded-full border border-[var(--line)] bg-white/80 px-3 py-1.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
            disabled={isPending || isSuspended}
            onClick={() => onCommand("suspend")}
            type="button"
          >
            Suspend quoting
          </button>
          <button
            className="rounded-full bg-[var(--ink)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={isPending || !isSuspended}
            onClick={() => onCommand("resume")}
            type="button"
          >
            Resume quoting
          </button>
        </div>
      </div>

      {commandError ? (
        <p className="mt-2 text-xs font-medium text-[var(--negative)]">
          {commandError}
        </p>
      ) : null}
    </section>
  );
}
