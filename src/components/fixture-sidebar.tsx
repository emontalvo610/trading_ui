"use client";

import clsx from "clsx";
import { useMemo, useState } from "react";

import type { FixtureSummary } from "@/lib/client/trading-client";
import { formatStartTime } from "@/lib/format";
import type { DashboardView } from "@/lib/store/dashboard-store";

interface SportGroup {
  sport: string;
  leagues: Array<{
    league: string;
    items: FixtureSummary[];
  }>;
}

export function FixtureSidebar({
  summaries,
  selectedFixtureId,
  view,
  onSelect,
  onShowAllActive,
}: {
  summaries: FixtureSummary[];
  selectedFixtureId: string;
  view: DashboardView;
  onSelect: (fixtureId: string) => void | Promise<void>;
  onShowAllActive: () => void;
}) {
  const [query, setQuery] = useState("");
  const [isAzCollapsed, setIsAzCollapsed] = useState(false);
  const [collapsedSports, setCollapsedSports] = useState<Record<string, boolean>>(
    {},
  );
  const [collapsedLeagues, setCollapsedLeagues] = useState<Record<string, boolean>>(
    {},
  );

  const toggleSport = (sport: string) => {
    setCollapsedSports((current) => ({
      ...current,
      [sport]: !current[sport],
    }));
  };

  const toggleLeague = (sport: string, league: string) => {
    const key = `${sport}::${league}`;
    setCollapsedLeagues((current) => ({
      ...current,
      [key]: !current[key],
    }));
  };

  const sportGroups = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = summaries.filter((summary) => {
      if (!normalizedQuery) {
        return true;
      }

      const haystack = [
        summary.fixture.event_title,
        summary.fixture.home_team,
        summary.fixture.away_team,
        summary.fixture.league,
        summary.fixture.sport,
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(normalizedQuery);
    });

    const groupedSports = new Map<string, Map<string, FixtureSummary[]>>();
    for (const summary of filtered) {
      const sportMap = groupedSports.get(summary.fixture.sport) ?? new Map();
      const leagueItems = sportMap.get(summary.fixture.league) ?? [];
      leagueItems.push(summary);
      sportMap.set(summary.fixture.league, leagueItems);
      groupedSports.set(summary.fixture.sport, sportMap);
    }

    return [...groupedSports.entries()]
      .sort(([leftSport], [rightSport]) => leftSport.localeCompare(rightSport))
      .map(([sport, leagueMap]): SportGroup => ({
        sport,
        leagues: [...leagueMap.entries()]
          .sort(([leftLeague], [rightLeague]) =>
            leftLeague.localeCompare(rightLeague),
          )
          .map(([league, items]) => ({
            league,
            items: [...items].sort(
              (left, right) => {
                const leftIsNew = left.totalCount === 0 && left.activeCount === 0 ? 1 : 0;
                const rightIsNew =
                  right.totalCount === 0 && right.activeCount === 0 ? 1 : 0;
                return (
                  rightIsNew - leftIsNew ||
                  Date.parse(right.fixture.start_time) -
                    Date.parse(left.fixture.start_time) ||
                  left.fixture.event_title.localeCompare(right.fixture.event_title)
                );
              },
            ),
          })),
      }));
  }, [query, summaries]);

  const isFiltering = query.trim().length > 0;

  const visibleFixtureCount = useMemo(
    () =>
      sportGroups.reduce(
        (count, sportGroup) =>
          count +
          sportGroup.leagues.reduce(
            (leagueCount, leagueGroup) => leagueCount + leagueGroup.items.length,
            0,
          ),
        0,
      ),
    [sportGroups],
  );

  const visibleActiveCount = useMemo(
    () =>
      sportGroups.reduce(
        (count, sportGroup) =>
          count +
          sportGroup.leagues.reduce(
            (leagueCount, leagueGroup) =>
              leagueCount +
              leagueGroup.items.reduce(
                (itemCount, summary) => itemCount + summary.activeCount,
                0,
              ),
            0,
          ),
        0,
      ),
    [sportGroups],
  );

  const collapseAllGroups = () => {
    const nextSports = Object.fromEntries(
      sportGroups.map((sportGroup) => [sportGroup.sport, true]),
    );
    const nextLeagues = Object.fromEntries(
      sportGroups.flatMap((sportGroup) =>
        sportGroup.leagues.map((leagueGroup) => [
          `${sportGroup.sport}::${leagueGroup.league}`,
          true,
        ]),
      ),
    );

    setCollapsedSports(nextSports);
    setCollapsedLeagues(nextLeagues);
  };

  const expandAllGroups = () => {
    setCollapsedSports({});
    setCollapsedLeagues({});
  };

  return (
    <aside className="panel rounded-[28px] p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[var(--muted)]">
            Navigation
          </p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight">
            A-Z sports
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <div className="rounded-full border border-[var(--line)] bg-white/55 px-3 py-1 text-xs font-semibold text-[var(--muted)]">
            {summaries.length} events
          </div>
        </div>
      </div>

      <button
        className={clsx(
          "mt-3 w-full rounded-xl border px-3 py-2 text-left transition",
          view === "active"
            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
            : "border-[var(--line)] bg-white/45 hover:bg-white/70",
        )}
        onClick={onShowAllActive}
        type="button"
      >
        <p className="text-sm font-semibold text-[var(--ink)]">All Active Orders</p>
      </button>

      <label className="mt-4 block">
        <span className="sr-only">Search fixtures</span>
        <input
          className="w-full rounded-2xl border border-[var(--line)] bg-white/70 px-4 py-3 text-sm outline-none transition focus:border-[var(--accent)]"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search team, league, or sport"
          type="search"
          value={query}
        />
      </label>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
          {visibleFixtureCount} visible · {visibleActiveCount} active
        </p>
        <div className="flex items-center gap-1">
        
          <button
            className="rounded-full border border-[var(--line)] bg-white/65 px-2.5 py-1 text-[11px] font-semibold text-[var(--muted)] transition hover:bg-white"
            onClick={expandAllGroups}
            type="button"
          >
            Expand all
          </button>
          <button
            className="rounded-full border border-[var(--line)] bg-white/65 px-2.5 py-1 text-[11px] font-semibold text-[var(--muted)] transition hover:bg-white"
            onClick={collapseAllGroups}
            type="button"
          >
            Collapse all
          </button>
        </div>
      </div>

      <div className="mt-4 max-h-[calc(100vh-220px)] space-y-2 overflow-y-auto pr-1">
        {isAzCollapsed ? (
          <div className="rounded-2xl border border-dashed border-[var(--line)] px-4 py-6 text-sm text-[var(--muted)]">
            Sports list is collapsed.
          </div>
        ) : null}

        {!isAzCollapsed && sportGroups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--line)] px-4 py-8 text-sm text-[var(--muted)]">
            No fixtures match the current search.
          </div>
        ) : null}

        {!isAzCollapsed
          ? sportGroups.map((sportGroup) => {
              const isSportCollapsed =
                !isFiltering && Boolean(collapsedSports[sportGroup.sport]);
              const sportFixtureCount = sportGroup.leagues.reduce(
                (count, leagueGroup) => count + leagueGroup.items.length,
                0,
              );
              return (
                <section className="mb-3" key={sportGroup.sport}>
                  <div className="mb-1 flex items-center justify-between px-1.5 py-0.5">
                    <div className="flex items-center gap-2">
                      <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
                        {sportGroup.sport}
                      </p>
                      <p className="text-[11px] text-[var(--muted)]">
                        {sportGroup.leagues.length}L · {sportFixtureCount}E
                      </p>
                    </div>
                    <button
                      aria-label={
                        isSportCollapsed
                          ? `Expand ${sportGroup.sport}`
                          : `Collapse ${sportGroup.sport}`
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--line)] bg-white/70 text-xs font-semibold text-[var(--muted)] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
                      disabled={isFiltering}
                      onClick={() => toggleSport(sportGroup.sport)}
                      type="button"
                    >
                      {isSportCollapsed ? "▸" : "▾"}
                    </button>
                  </div>

                  {isSportCollapsed
                    ? null
                    : sportGroup.leagues.map((leagueGroup) => {
                        const leagueKey = `${sportGroup.sport}::${leagueGroup.league}`;
                        const isLeagueCollapsed =
                          !isFiltering && Boolean(collapsedLeagues[leagueKey]);

                        return (
                          <section className="mb-2 ml-4 pl-1.5" key={leagueKey}>
                            <div className="mb-1 flex items-center justify-between px-1.5 py-0.5">
                              <div className="flex items-center gap-2">
                                <p className="text-xs font-semibold text-[var(--ink)]">
                                  {leagueGroup.league}
                                </p>
                                <p className="text-[11px] text-[var(--muted)]">
                                  {leagueGroup.items.length}E
                                </p>
                              </div>
                              <button
                                aria-label={
                                  isLeagueCollapsed
                                    ? `Expand ${leagueGroup.league}`
                                    : `Collapse ${leagueGroup.league}`
                                }
                                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--line)] bg-white/70 text-xs font-semibold text-[var(--muted)] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
                                disabled={isFiltering}
                                onClick={() =>
                                  toggleLeague(sportGroup.sport, leagueGroup.league)
                                }
                                type="button"
                              >
                                {isLeagueCollapsed ? "▸" : "▾"}
                              </button>
                            </div>

                            {isLeagueCollapsed
                              ? null
                              : leagueGroup.items.map((summary) => {
                                  const isSelected =
                                    summary.fixture.fixture_id === selectedFixtureId &&
                                    view === "fixture";
                                  const isSuspended =
                                    summary.quotingState === "suspended";
                                  const hasActiveOrders = summary.activeCount > 0;
                                  const isNew =
                                    summary.totalCount === 0 && summary.activeCount === 0;
                                  const lifecycleLabel =
                                    summary.lifecycleState === "live"
                                      ? "LIVE"
                                      : summary.lifecycleState === "scheduled"
                                        ? "SCH"
                                        : summary.lifecycleState === "closed"
                                          ? "END"
                                          : "";

                                  return (
                                    <button
                                      className={clsx(
                                        "mb-1 w-full rounded-xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1",
                                        isSelected
                                          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                                          : hasActiveOrders
                                            ? "border-[rgba(21,115,71,0.25)] bg-[rgba(21,115,71,0.08)] hover:bg-[rgba(21,115,71,0.14)]"
                                            : "border-[var(--line)] bg-white/35 hover:bg-white/65",
                                      )}
                                      key={summary.fixture.fixture_id}
                                      onClick={() =>
                                        void onSelect(summary.fixture.fixture_id)
                                      }
                                      type="button"
                                    >
                                      <div className="flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                          <p className="truncate text-[13px] font-semibold text-[var(--ink)]">
                                            {summary.fixture.event_title}
                                          </p>
                                          <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
                                            {formatStartTime(summary.fixture.start_time)}
                                          </p>
                                        </div>

                                        <div className="flex items-center gap-2">
                                          {lifecycleLabel ? (
                                            <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-[var(--muted)]">
                                              {lifecycleLabel}
                                            </span>
                                          ) : null}
                                          {isNew ? (
                                            <span className="rounded-full bg-[rgba(24,92,188,0.12)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                                              NEW
                                            </span>
                                          ) : null}
                                          <span className="rounded-full bg-white/80 px-2.5 py-1 text-xs font-semibold text-[var(--ink)]">
                                            {summary.activeCount}/{summary.totalCount}
                                          </span>
                                          {isSuspended ? (
                                            <span className="rounded-full bg-[rgba(176,42,55,0.12)] px-2.5 py-1 text-xs font-semibold text-[var(--negative)]">
                                              Suspended
                                            </span>
                                          ) : null}
                                        </div>
                                      </div>
                                    </button>
                                  );
                                })}
                          </section>
                        );
                      })}
                </section>
              );
            })
          : null}
      </div>
    </aside>
  );
}
