import type { EventsResponse } from "./types";

export function getDefaultFixtureId(eventsResponse: EventsResponse): string {
  return (
    [...eventsResponse.events]
      .sort(
        (left, right) =>
          right.activeOrders - left.activeOrders ||
          right.totalOrders - left.totalOrders ||
          left.fixture.fixture_id.localeCompare(right.fixture.fixture_id),
      )[0]?.fixture.fixture_id ?? ""
  );
}

export function resolveInitialFixtureId(
  eventsResponse: EventsResponse,
  fixtureParam: string | null,
): string {
  if (
    fixtureParam &&
    eventsResponse.events.some(
      (eventSummary) => eventSummary.fixture.fixture_id === fixtureParam,
    )
  ) {
    return fixtureParam;
  }

  return getDefaultFixtureId(eventsResponse);
}

