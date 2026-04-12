import type { Order } from "./types";

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const dateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatTimestamp(timestamp: string): string {
  return timeFormatter.format(new Date(timestamp));
}

export function formatStartTime(timestamp: string): string {
  return dateTimeFormatter.format(new Date(timestamp));
}

export function formatPrice(price: number | null): string {
  return price == null ? "-" : `${price}c`;
}

export function formatSignedPoints(points: number | null): string {
  if (points == null) {
    return "-";
  }

  return points > 0 ? `+${points}` : `${points}`;
}

export function getRemainingSize(order: Order): number {
  return Math.max(order.size - (order.fill_size ?? 0), 0);
}

export function formatFixtureLabel(homeTeam: string, awayTeam: string): string {
  return `${awayTeam} at ${homeTeam}`;
}
