export interface Fixture {
  fixture_id: string;
  sport: string;
  league: string;
  home_team: string;
  away_team: string;
  start_time: string;
  event_title: string;
}

export type FixtureLifecycleState =
  | "scheduled"
  | "live"
  | "closed"
  | "archived"
  | "removed";

export type OrderStatus =
  | "InFlight"
  | "Ack"
  | "PartiallyFilled"
  | "Filled"
  | "Canceled"
  | "Rejected";

export interface Order {
  client_order_id: string;
  fixture_id: string;
  venue: string;
  period: string;
  market_type: string;
  selection: string;
  points: number | null;
  side: "Buy" | "Sell";
  price: number;
  size: number;
  status: OrderStatus;
  fill_price: number | null;
  fill_size: number | null;
  timestamp: string;
}

export type FeedMode = "paused" | "normal" | "burst";

export type FixtureQuotingState = "running" | "suspended";

export interface EventSummary {
  fixture: Fixture;
  lifecycleState: FixtureLifecycleState;
  quotingState: FixtureQuotingState;
  activeOrders: number;
  totalOrders: number;
  lastUpdated: string;
}

export interface EventsResponse {
  events: EventSummary[];
  seq: number;
  serverUnixMs: number;
  feedMode: FeedMode;
}

export interface ActiveOrdersResponse {
  orders: Order[];
  seq: number;
  serverUnixMs: number;
}

export interface FixtureOrdersResponse {
  fixtureId: string;
  orders: Order[];
  lifecycleState: FixtureLifecycleState;
  seq: number;
  serverUnixMs: number;
}

export interface BootstrapSnapshot {
  fixtures: Fixture[];
  orders: Order[];
  fixtureStates: Record<string, FixtureQuotingState>;
  feedMode: FeedMode;
  seq: number;
  serverTime: string;
}

export interface SubscribeMessage {
  type: "subscribe";
  clientSeq: number;
  selectedFixtureId: string | null;
  includeActiveWorkspace: boolean;
}

export interface HelloMessage {
  type: "hello";
  seq: number;
  heartbeatIntervalMs: number;
  serverUnixMs: number;
  feedMode: FeedMode;
}

export interface DeltaEnvelope {
  seq: number;
  prevSeq: number;
  serverUnixMs: number;
}

export interface FixtureDeltaMessage extends DeltaEnvelope {
  type: "fixture_delta";
  op: "upsert" | "archive" | "remove";
  fixtures: EventSummary[];
}

export interface WorkspaceActiveDeltaMessage extends DeltaEnvelope {
  type: "workspace_active_delta";
  add: Order[];
  update: Order[];
  remove: string[];
}

export interface FixtureOrdersDeltaMessage extends DeltaEnvelope {
  type: "fixture_orders_delta";
  fixtureId: string;
  add: Order[];
  update: Order[];
  remove: string[];
}

export interface FeedModeDeltaMessage extends DeltaEnvelope {
  type: "feed_mode_delta";
  feedMode: FeedMode;
}

export interface BurstInfoMessage extends DeltaEnvelope {
  type: "burst_info";
  messagesPerSecond: number;
  burstState: "calm" | "burst";
}

export interface ResyncRequiredMessage extends DeltaEnvelope {
  type: "resync_required";
  reason: string;
}

export type DeltaMessage =
  | FixtureDeltaMessage
  | WorkspaceActiveDeltaMessage
  | FixtureOrdersDeltaMessage
  | FeedModeDeltaMessage
  | BurstInfoMessage
  | ResyncRequiredMessage;

export type StreamMessage = HelloMessage | DeltaMessage;

export type EngineBroadcastEvent = {
  message: DeltaMessage;
};

export type CommandAction = "suspend" | "resume";

export const ACTIVE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "Ack",
  "PartiallyFilled",
]);

export const LIVE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "InFlight",
  "Ack",
  "PartiallyFilled",
]);

export const TERMINAL_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "Filled",
  "Canceled",
  "Rejected",
]);

export function isActiveStatus(status: OrderStatus): boolean {
  return ACTIVE_STATUSES.has(status);
}

export function isLiveStatus(status: OrderStatus): boolean {
  return LIVE_STATUSES.has(status);
}

