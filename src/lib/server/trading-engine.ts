import fs from "node:fs";
import path from "node:path";

import type {
  ActiveOrdersResponse,
  CommandAction,
  DeltaMessage,
  EngineBroadcastEvent,
  EventSummary,
  EventsResponse,
  FeedMode,
  FeedModeDeltaMessage,
  Fixture,
  FixtureLifecycleState,
  FixtureOrdersDeltaMessage,
  FixtureOrdersResponse,
  FixtureQuotingState,
  FixtureDeltaMessage,
  HelloMessage,
  Order,
  WorkspaceActiveDeltaMessage,
  BurstInfoMessage,
  ResyncRequiredMessage,
} from "../types";
import { isActiveStatus, isLiveStatus } from "../types";

interface TradingEngineOptions {
  fixtures: Fixture[];
  orders: Order[];
  autoStart?: boolean;
  tickIntervalMs?: number;
  random?: () => number;
  now?: () => Date;
}

interface FixtureRuntime {
  fixture: Fixture;
  lifecycleState: FixtureLifecycleState;
  quotingState: FixtureQuotingState;
  totalOrders: number;
  activeOrders: number;
  lastUpdated: string;
  closedAtUnixMs: number | null;
  archivedAtUnixMs: number | null;
  orderCapReachedAtUnixMs: number | null;
  activeDrainedAtUnixMs: number | null;
  createdAtUnixMs: number;
}

type Subscriber = (event: EngineBroadcastEvent) => void;

const HEARTBEAT_INTERVAL_MS = 15000;
const REPLAY_WINDOW_MAX_MESSAGES = 6000;
const ARCHIVE_AFTER_MS = 2 * 60 * 60 * 1000;
const REMOVE_AFTER_MS = 24 * 60 * 60 * 1000;
const CATALOG_MUTATION_TICKS = 20;
const MAX_TOTAL_ORDERS_PER_FIXTURE = 1000;
const ORDER_CAP_CLOSE_DELAY_MS = 5000;
const NORMAL_CLOSE_ORDER_THRESHOLD = 50;
const CLOSED_REMOVE_AFTER_MS = 5000;
const STATUS_TRANSITION_MIN_DELAY_MS = 4000;
const STATUS_TRANSITION_MAX_DELAY_MS = 5000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function sample<T>(items: T[], random: () => number): T {
  return items[Math.floor(random() * items.length)]!;
}

function randomInt(min: number, max: number, random: () => number): number {
  return Math.floor(random() * (max - min + 1)) + min;
}

function sortOrdersDesc(left: Order, right: Order): number {
  return (
    Date.parse(right.timestamp) - Date.parse(left.timestamp) ||
    right.client_order_id.localeCompare(left.client_order_id)
  );
}

export class TradingEngine {
  private readonly fixturesById = new Map<string, FixtureRuntime>();
  private readonly templateOrdersByFixture = new Map<string, Order[]>();
  private readonly ordersById = new Map<string, Order>();
  private readonly orderIdsByFixture = new Map<string, Set<string>>();
  private readonly liveOrderIdsByFixture = new Map<string, Set<string>>();
  private readonly activeOrderIdsByFixture = new Map<string, Set<string>>();
  private readonly nextStatusTransitionUnixMsByOrderId = new Map<string, number>();
  private readonly activeOrderIds = new Set<string>();
  private readonly subscribers = new Set<Subscriber>();
  private readonly deltaLog: DeltaMessage[] = [];
  private readonly random: () => number;
  private readonly now: () => Date;
  private readonly tickIntervalMs: number;
  private tickTimer: NodeJS.Timeout | null = null;
  private burstInfoTimer: NodeJS.Timeout | null = null;
  private seq = 0;
  private feedMode: FeedMode = "normal";
  private syntheticOrderSequence: number;
  private fixtureIdSequence = Date.now();
  private tickCount = 0;
  private messagesThisSecond = 0;

  constructor({
    fixtures,
    orders,
    autoStart = false,
    tickIntervalMs = 50,
    random = Math.random,
    now = () => new Date(),
  }: TradingEngineOptions) {
    this.random = random;
    this.now = now;
    this.tickIntervalMs = tickIntervalMs;
    this.syntheticOrderSequence = orders.length;

    for (const fixture of fixtures) {
      this.initializeFixtureRuntime(fixture, "live");
    }

    const ordersByFixture = new Map<string, Order[]>();
    for (const order of orders) {
      const fixtureOrders = ordersByFixture.get(order.fixture_id) ?? [];
      fixtureOrders.push(order);
      ordersByFixture.set(order.fixture_id, fixtureOrders);
      this.applyOrder(order);
    }

    for (const [fixtureId, fixtureOrders] of ordersByFixture.entries()) {
      this.templateOrdersByFixture.set(fixtureId, fixtureOrders);
    }
    this.ensureStartupFixturesWithoutActiveOrders(8);

    if (autoStart) {
      this.start();
    }
  }

  start(): void {
    if (this.tickTimer) {
      return;
    }

    this.tickTimer = setInterval(() => {
      this.tick();
    }, this.tickIntervalMs);

    this.burstInfoTimer = setInterval(() => {
      this.publishBurstInfo();
      this.messagesThisSecond = 0;
    }, 1000);
  }

  stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    if (this.burstInfoTimer) {
      clearInterval(this.burstInfoTimer);
      this.burstInfoTimer = null;
    }
  }

  subscribe(listener: Subscriber): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  getCurrentSeq(): number {
    return this.seq;
  }

  getHelloMessage(): HelloMessage {
    return {
      type: "hello",
      seq: this.seq,
      heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
      serverUnixMs: this.getNowUnixMs(),
      feedMode: this.feedMode,
    };
  }

  getMessagesSince(seq: number): DeltaMessage[] | null {
    if (seq < 0 || this.deltaLog.length === 0) {
      return [];
    }

    const oldestSeq = this.deltaLog[0]?.seq ?? this.seq;
    if (seq < oldestSeq - 1) {
      return null;
    }

    return this.deltaLog.filter((message) => message.seq > seq);
  }

  getEvents(scope = "all"): EventsResponse {
    const events = [...this.fixturesById.values()]
      .filter((runtime) => runtime.lifecycleState !== "removed")
      .map((runtime) => this.toEventSummary(runtime))
      .sort(
        (left, right) =>
          left.fixture.sport.localeCompare(right.fixture.sport) ||
          left.fixture.league.localeCompare(right.fixture.league) ||
          Date.parse(left.fixture.start_time) - Date.parse(right.fixture.start_time) ||
          left.fixture.fixture_id.localeCompare(right.fixture.fixture_id),
      );

    if (scope !== "all") {
      return {
        events,
        seq: this.seq,
        serverUnixMs: this.getNowUnixMs(),
        feedMode: this.feedMode,
      };
    }

    return {
      events,
      seq: this.seq,
      serverUnixMs: this.getNowUnixMs(),
      feedMode: this.feedMode,
    };
  }

  getActiveOrdersSnapshot(): ActiveOrdersResponse {
    const orders = [...this.activeOrderIds]
      .map((orderId) => this.ordersById.get(orderId))
      .filter((order): order is Order => Boolean(order))
      .sort(sortOrdersDesc);

    return {
      orders,
      seq: this.seq,
      serverUnixMs: this.getNowUnixMs(),
    };
  }

  getFixtureOrdersSnapshot(fixtureId: string): FixtureOrdersResponse {
    const runtime = this.fixturesById.get(fixtureId);
    if (!runtime || runtime.lifecycleState === "removed") {
      throw new Error(`Unknown fixture: ${fixtureId}`);
    }

    const orders = [...(this.orderIdsByFixture.get(fixtureId) ?? new Set<string>())]
      .map((orderId) => this.ordersById.get(orderId))
      .filter((order): order is Order => Boolean(order))
      .sort(sortOrdersDesc);

    return {
      fixtureId,
      orders,
      lifecycleState: runtime.lifecycleState,
      seq: this.seq,
      serverUnixMs: this.getNowUnixMs(),
    };
  }

  commandFixture(
    fixtureId: string,
    command: CommandAction,
  ): { ok: true; fixtureId: string; quotingState: FixtureQuotingState } {
    const runtime = this.fixturesById.get(fixtureId);
    if (!runtime || runtime.lifecycleState === "removed") {
      throw new Error(`Unknown fixture: ${fixtureId}`);
    }

    if (command === "suspend") {
      runtime.quotingState = "suspended";
      this.publishFixtureDelta("upsert", [runtime]);

      const activeOrders = [
        ...(this.activeOrderIdsByFixture.get(fixtureId) ?? new Set<string>()),
      ]
        .map((orderId) => this.ordersById.get(orderId))
        .filter((order): order is Order => Boolean(order))
        .map((order) => ({
          ...order,
          status: "Canceled" as const,
          timestamp: this.getNowIso(),
        }));

      if (activeOrders.length > 0) {
        this.publishOrderUpdates(activeOrders);
      }

      return { ok: true, fixtureId, quotingState: "suspended" };
    }

    runtime.quotingState = "running";
    this.publishFixtureDelta("upsert", [runtime]);
    const seededOrders = this.seedResumeOrders(fixtureId);
    if (seededOrders.length > 0) {
      this.publishOrderUpdates(seededOrders);
    }

    return { ok: true, fixtureId, quotingState: "running" };
  }

  setFeedMode(feedMode: FeedMode): FeedMode {
    if (this.feedMode === feedMode) {
      return this.feedMode;
    }

    this.feedMode = feedMode;
    this.publishFeedMode();
    return this.feedMode;
  }

  private tick(): void {
    this.tickCount += 1;
    this.runLifecycleTransitions();
    this.runSimulationTick();

    if (this.tickCount % CATALOG_MUTATION_TICKS === 0) {
      this.maybeMutateFixtureCatalog();
    }
  }

  runSimulationTick(): number {
    const dueStatusTransitionCount = this.countDueStatusTransitions();
    const statusTransitionCap = this.getStatusTransitionCapPerTick();
    const targetStatusTransitions = Math.max(
      this.getTargetStatusTransitionsPerTick(),
      Math.min(dueStatusTransitionCount, statusTransitionCap),
    );
    let targetNewOrders = this.getTargetNewOrdersPerTick();
    if (dueStatusTransitionCount > statusTransitionCap) {
      targetNewOrders = Math.floor(targetNewOrders * 0.5);
    }
    if (dueStatusTransitionCount > statusTransitionCap * 1.5) {
      targetNewOrders = Math.floor(targetNewOrders * 0.25);
    }
    if (targetNewOrders === 0 && targetStatusTransitions === 0) {
      return 0;
    }

    const updates: Order[] = [];
    const pendingNewOrdersByFixture = new Map<string, number>();
    let spawned = 0;
    let spawnAttempts = targetNewOrders * 8;

    while (spawned < targetNewOrders && spawnAttempts > 0) {
      spawnAttempts -= 1;
      const fixtureId = this.pickSpawnFixtureId();
      if (!fixtureId) {
        break;
      }

      const runtime = this.fixturesById.get(fixtureId);
      if (!runtime) {
        continue;
      }

      const canSpawnNewOrders =
        runtime.quotingState === "running" &&
        runtime.orderCapReachedAtUnixMs == null &&
        runtime.totalOrders + (pendingNewOrdersByFixture.get(fixtureId) ?? 0) <
          MAX_TOTAL_ORDERS_PER_FIXTURE &&
        (runtime.lifecycleState === "scheduled" || runtime.lifecycleState === "live");
      if (!canSpawnNewOrders) {
        continue;
      }

      const nextOrder = this.spawnSyntheticOrder(fixtureId, "InFlight");
      updates.push(nextOrder);
      spawned += 1;
      pendingNewOrdersByFixture.set(
        fixtureId,
        (pendingNewOrdersByFixture.get(fixtureId) ?? 0) + 1,
      );
    }

    const statusUpdates = this.collectEligibleStatusTransitions(
      targetStatusTransitions,
    );
    if (statusUpdates.length > 0) {
      updates.push(...statusUpdates);
    }

    if (updates.length > 0) {
      this.publishOrderUpdates(updates);
    }

    return updates.length;
  }

  private getTargetNewOrdersPerTick(): number {
    if (this.feedMode === "paused") {
      return 0;
    }

    if (this.feedMode === "burst") {
      return randomInt(90, 110, this.random);
    }

    const seconds = Math.floor(this.getNowUnixMs() / 1000);
    const phase = seconds % 16;
    return phase < 10
      ? randomInt(1, 2, this.random)
      : randomInt(2, 3, this.random);
  }

  private getTargetStatusTransitionsPerTick(): number {
    if (this.feedMode === "paused") {
      return 0;
    }

    if (this.feedMode === "burst") {
      return randomInt(220, 280, this.random);
    }

    const seconds = Math.floor(this.getNowUnixMs() / 1000);
    const phase = seconds % 16;
    return phase < 10
      ? randomInt(1, 2, this.random)
      : randomInt(3, 4, this.random);
  }

  private getStatusTransitionCapPerTick(): number {
    if (this.feedMode === "paused") {
      return 0;
    }

    return this.feedMode === "burst" ? 360 : 10;
  }

  private countDueStatusTransitions(): number {
    const now = this.getNowUnixMs();
    let due = 0;
    for (const nextTransitionUnixMs of this.nextStatusTransitionUnixMsByOrderId.values()) {
      if (nextTransitionUnixMs <= now) {
        due += 1;
      }
    }
    return due;
  }

  private collectEligibleStatusTransitions(limit: number): Order[] {
    if (limit <= 0) {
      return [];
    }

    const now = this.getNowUnixMs();
    const eligibleOrderIds: string[] = [];
    for (const [orderId, nextTransitionUnixMs] of this.nextStatusTransitionUnixMsByOrderId) {
      if (nextTransitionUnixMs <= now) {
        eligibleOrderIds.push(orderId);
      }
    }

    if (eligibleOrderIds.length === 0) {
      return [];
    }

    const updates: Order[] = [];
    const target = Math.min(limit, eligibleOrderIds.length);
    for (let index = 0; index < target; index += 1) {
      const pickIndex = randomInt(0, eligibleOrderIds.length - 1, this.random);
      const [orderId] = eligibleOrderIds.splice(pickIndex, 1);
      if (!orderId) {
        continue;
      }

      const order = this.ordersById.get(orderId);
      if (!order || !isLiveStatus(order.status)) {
        this.nextStatusTransitionUnixMsByOrderId.delete(orderId);
        continue;
      }

      updates.push(this.advanceOrder(order));
    }

    return updates;
  }

  private ensureStartupFixturesWithoutActiveOrders(targetCount: number): void {
    let remaining = targetCount;
    const runtimes = [...this.fixturesById.values()]
      .filter((runtime) => runtime.activeOrders > 0)
      .sort(
        (left, right) =>
          right.activeOrders - left.activeOrders ||
          right.totalOrders - left.totalOrders ||
          left.fixture.fixture_id.localeCompare(right.fixture.fixture_id),
      );

    for (const runtime of runtimes) {
      if (remaining <= 0) {
        break;
      }

      const fixtureId = runtime.fixture.fixture_id;
      const activeOrderIds = [...(this.activeOrderIdsByFixture.get(fixtureId) ?? new Set())];
      if (activeOrderIds.length === 0) {
        continue;
      }

      const timestamp = this.getNowIso();
      for (const orderId of activeOrderIds) {
        const order = this.ordersById.get(orderId);
        if (!order) {
          continue;
        }

        const nextOrder: Order = {
          ...order,
          status: "Canceled",
          timestamp,
        };
        this.applyOrder(nextOrder);
      }

      remaining -= 1;
    }
  }

  private runLifecycleTransitions(): void {
    const now = this.getNowUnixMs();

    for (const runtime of this.fixturesById.values()) {
      if (runtime.lifecycleState === "removed") {
        continue;
      }

      const liveOrdersForFixture =
        this.liveOrderIdsByFixture.get(runtime.fixture.fixture_id)?.size ?? 0;

      if (
        (runtime.lifecycleState === "scheduled" || runtime.lifecycleState === "live") &&
        runtime.totalOrders >= NORMAL_CLOSE_ORDER_THRESHOLD &&
        runtime.activeOrders === 0 &&
        liveOrdersForFixture === 0
      ) {
        runtime.lifecycleState = "closed";
        runtime.closedAtUnixMs = now;
        this.publishFixtureDelta("upsert", [runtime]);
        continue;
      }

      if (
        runtime.orderCapReachedAtUnixMs != null &&
        (runtime.lifecycleState === "scheduled" || runtime.lifecycleState === "live")
      ) {
        if (liveOrdersForFixture === 0) {
          if (runtime.activeDrainedAtUnixMs == null) {
            runtime.activeDrainedAtUnixMs = now;
          }

          if (now - runtime.activeDrainedAtUnixMs >= ORDER_CAP_CLOSE_DELAY_MS) {
            runtime.lifecycleState = "removed";
            runtime.closedAtUnixMs = now;
            runtime.archivedAtUnixMs = now;
            runtime.activeDrainedAtUnixMs = null;
            this.publishFixtureDelta("remove", [runtime]);
            continue;
          }
        } else {
          runtime.activeDrainedAtUnixMs = null;
        }
      }

      if (runtime.lifecycleState === "scheduled") {
        const startUnix = Date.parse(runtime.fixture.start_time);
        if (!Number.isNaN(startUnix) && startUnix <= now) {
          runtime.lifecycleState = "live";
          this.publishFixtureDelta("upsert", [runtime]);
        }
        continue;
      }

      if (
        runtime.lifecycleState === "live" &&
        runtime.orderCapReachedAtUnixMs == null &&
        this.random() < 0.0006 &&
        liveOrdersForFixture === 0
      ) {
        runtime.lifecycleState = "closed";
        runtime.closedAtUnixMs = now;
        this.publishFixtureDelta("upsert", [runtime]);
        continue;
      }

      if (runtime.lifecycleState === "closed") {
        const hasLiveOrders = liveOrdersForFixture > 0;
        if (hasLiveOrders || runtime.closedAtUnixMs == null) {
          continue;
        }

        if (now - runtime.closedAtUnixMs >= CLOSED_REMOVE_AFTER_MS) {
          runtime.lifecycleState = "removed";
          runtime.archivedAtUnixMs = now;
          this.publishFixtureDelta("remove", [runtime]);
        }
        continue;
      }

      if (runtime.lifecycleState === "archived") {
        const hasLiveOrders = liveOrdersForFixture > 0;
        if (hasLiveOrders || runtime.archivedAtUnixMs == null) {
          continue;
        }

        if (now - runtime.archivedAtUnixMs >= REMOVE_AFTER_MS) {
          runtime.lifecycleState = "removed";
          this.publishFixtureDelta("remove", [runtime]);
        }
      }
    }
  }

  private maybeMutateFixtureCatalog(): void {
    if (this.random() < 0.6) {
      this.spawnSyntheticFixture();
    }

    if (this.random() < 0.05) {
      this.removeScheduledFixtureFromProviderCancel();
    }
  }

  private spawnSyntheticFixture(): void {
    const candidates = [...this.fixturesById.values()].filter(
      (runtime) => runtime.lifecycleState !== "removed",
    );
    if (candidates.length === 0) {
      return;
    }

    const template = sample(candidates, this.random).fixture;
    const teams = candidates.flatMap((runtime) => [
      runtime.fixture.home_team,
      runtime.fixture.away_team,
    ]);
    const homeTeam = sample(teams, this.random);
    let awayTeam = sample(teams, this.random);
    if (awayTeam === homeTeam) {
      awayTeam = `${awayTeam} B`;
    }

    const fixtureId = String(++this.fixtureIdSequence);
    const startUnix = this.getNowUnixMs() + randomInt(20, 140, this.random) * 60_000;
    const fixture: Fixture = {
      fixture_id: fixtureId,
      sport: template.sport,
      league: template.league,
      home_team: homeTeam,
      away_team: awayTeam,
      start_time: new Date(startUnix).toISOString(),
      event_title: `${awayTeam} at ${homeTeam}`,
    };

    const runtime = this.initializeFixtureRuntime(fixture, "scheduled");
    const templateOrders = this.templateOrdersByFixture.get(template.fixture_id);
    if (templateOrders) {
      this.templateOrdersByFixture.set(
        fixtureId,
        templateOrders.map((order) => ({
          ...order,
          fixture_id: fixtureId,
        })),
      );
    }

    this.publishFixtureDelta("upsert", [runtime]);
  }

  private removeScheduledFixtureFromProviderCancel(): void {
    const candidate = [...this.fixturesById.values()].find((runtime) => {
      if (runtime.lifecycleState !== "scheduled") {
        return false;
      }

      const hasLiveOrders =
        (this.liveOrderIdsByFixture.get(runtime.fixture.fixture_id)?.size ?? 0) > 0;
      return !hasLiveOrders && runtime.totalOrders === 0;
    });

    if (!candidate) {
      return;
    }

    candidate.lifecycleState = "removed";
    this.publishFixtureDelta("remove", [candidate]);
  }

  private seedResumeOrders(fixtureId: string): Order[] {
    return Array.from({ length: 6 }, () =>
      this.spawnSyntheticOrder(fixtureId, "InFlight"),
    );
  }

  private progressExistingLiveOrder(
    liveIds: string[],
    seenIds: Set<string>,
  ): Order | null {
    const candidateIds = liveIds.filter((orderId) => !seenIds.has(orderId));
    if (candidateIds.length === 0) {
      return null;
    }

    const orderId = sample(candidateIds, this.random);
    const order = this.ordersById.get(orderId);
    if (!order) {
      return null;
    }

    return this.advanceOrder(order);
  }

  private advanceOrder(order: Order): Order {
    const timestamp = this.getNowIso();

    if (order.status === "InFlight") {
      return {
        ...order,
        status: "Ack",
        fill_price: null,
        fill_size: null,
        timestamp,
      };
    }

    if (order.status === "Ack") {
      if (order.size <= 1) {
        return {
          ...order,
          status: "Filled",
          fill_price: this.computeFillPrice(order.price),
          fill_size: order.size,
          timestamp,
        };
      }

      const partialFill = clamp(
        Math.max(1, Math.round(order.size * (0.2 + this.random() * 0.45))),
        1,
        Math.max(order.size - 1, 1),
      );

      return {
        ...order,
        status: "PartiallyFilled",
        fill_price: this.computeFillPrice(order.price),
        fill_size: partialFill,
        timestamp,
      };
    }

    const currentFill = order.fill_size ?? 0;
    const remaining = Math.max(order.size - currentFill, 0);

    if (remaining <= 1 || this.random() < 0.82) {
      return {
        ...order,
        status: "Filled",
        fill_price: order.fill_price ?? this.computeFillPrice(order.price),
        fill_size: order.size,
        timestamp,
      };
    }

    return {
      ...order,
      status: "Canceled",
      timestamp,
    };
  }

  private spawnSyntheticOrder(
    fixtureId: string,
    status: "InFlight" | "Ack" | "PartiallyFilled",
  ): Order {
    const templates = this.templateOrdersByFixture.get(fixtureId);
    const fallbackTemplate =
      templates && templates.length > 0
        ? sample(templates, this.random)
        : this.getFallbackTemplate(fixtureId);

    const size = clamp(
      Math.round(fallbackTemplate.size * (0.6 + this.random() * 1.2)),
      2,
      100,
    );
    const price = clamp(
      Math.round(fallbackTemplate.price + this.random() * 12 - 6),
      1,
      99,
    );
    const timestamp = this.getNowIso();
    const clientOrderId = `SIM-${String(++this.syntheticOrderSequence).padStart(6, "0")}`;

    if (status === "PartiallyFilled") {
      const partialFill = clamp(
        Math.max(1, Math.round(size * (0.2 + this.random() * 0.4))),
        1,
        Math.max(size - 1, 1),
      );

      return {
        ...fallbackTemplate,
        client_order_id: clientOrderId,
        fixture_id: fixtureId,
        size,
        price,
        status,
        fill_price: this.computeFillPrice(price),
        fill_size: partialFill,
        timestamp,
      };
    }

    return {
      ...fallbackTemplate,
      client_order_id: clientOrderId,
      fixture_id: fixtureId,
      size,
      price,
      status,
      fill_price: null,
      fill_size: null,
      timestamp,
    };
  }

  private getFallbackTemplate(fixtureId: string): Order {
    const firstTemplate = this.ordersById.values().next().value as Order | undefined;
    if (firstTemplate) {
      return { ...firstTemplate, fixture_id: fixtureId };
    }

    return {
      client_order_id: "SIM-000000",
      fixture_id: fixtureId,
      venue: "Kalshi",
      period: "FullGame",
      market_type: "Moneyline",
      selection: "Home",
      points: null,
      side: "Buy",
      price: 50,
      size: 10,
      status: "InFlight",
      fill_price: null,
      fill_size: null,
      timestamp: this.getNowIso(),
    };
  }

  private computeFillPrice(price: number): number {
    return clamp(Math.round(price + this.random() * 4 - 2), 1, 99);
  }

  private nextStatusTransitionUnixMs(): number {
    return (
      this.getNowUnixMs() +
      randomInt(
        STATUS_TRANSITION_MIN_DELAY_MS,
        STATUS_TRANSITION_MAX_DELAY_MS,
        this.random,
      )
    );
  }

  private pickSpawnFixtureId(): string | null {
    const candidates = [...this.fixturesById.values()].filter((runtime) => {
      if (runtime.lifecycleState === "removed" || runtime.lifecycleState === "archived") {
        return false;
      }

      return (
        (runtime.lifecycleState === "scheduled" || runtime.lifecycleState === "live") &&
        runtime.quotingState === "running" &&
        runtime.orderCapReachedAtUnixMs == null &&
        runtime.totalOrders < MAX_TOTAL_ORDERS_PER_FIXTURE
      );
    });

    if (candidates.length === 0) {
      return null;
    }

    let totalWeight = 0;
    const weightedFixtures = candidates.map((runtime) => {
      const remainingCapacity = MAX_TOTAL_ORDERS_PER_FIXTURE - runtime.totalOrders;
      const weight = clamp(remainingCapacity / 60, 1, 8);
      totalWeight += weight;
      return { fixtureId: runtime.fixture.fixture_id, weight };
    });

    let threshold = this.random() * totalWeight;
    for (const weightedFixture of weightedFixtures) {
      threshold -= weightedFixture.weight;
      if (threshold <= 0) {
        return weightedFixture.fixtureId;
      }
    }

    return weightedFixtures[weightedFixtures.length - 1]?.fixtureId ?? null;
  }

  private publishOrderUpdates(updates: Order[]): void {
    const activeAdd: Order[] = [];
    const activeUpdate: Order[] = [];
    const activeRemove: string[] = [];
    const fixtureChanges = new Map<
      string,
      { add: Order[]; update: Order[]; remove: string[] }
    >();
    const changedFixtureIds = new Set<string>();

    for (const order of updates) {
      const previous = this.ordersById.get(order.client_order_id);
      const previousActive = previous ? isActiveStatus(previous.status) : false;
      const nextActive = isActiveStatus(order.status);
      const fixtureBucket = fixtureChanges.get(order.fixture_id) ?? {
        add: [],
        update: [],
        remove: [],
      };

      if (!previous) {
        fixtureBucket.add.push(order);
      } else {
        fixtureBucket.update.push(order);
      }

      if (!previousActive && nextActive) {
        activeAdd.push(order);
      } else if (previousActive && !nextActive) {
        activeRemove.push(order.client_order_id);
      } else if (nextActive) {
        activeUpdate.push(order);
      }

      this.applyOrder(order);
      changedFixtureIds.add(order.fixture_id);
      fixtureChanges.set(order.fixture_id, fixtureBucket);
    }

    if (activeAdd.length > 0 || activeUpdate.length > 0 || activeRemove.length > 0) {
      const activeDelta: WorkspaceActiveDeltaMessage = {
        type: "workspace_active_delta",
        ...this.createEnvelope(),
        add: activeAdd,
        update: activeUpdate,
        remove: activeRemove,
      };
      this.emit(activeDelta);
    }

    for (const [fixtureId, bucket] of fixtureChanges.entries()) {
      if (bucket.add.length === 0 && bucket.update.length === 0 && bucket.remove.length === 0) {
        continue;
      }

      const fixtureDelta: FixtureOrdersDeltaMessage = {
        type: "fixture_orders_delta",
        ...this.createEnvelope(),
        fixtureId,
        add: bucket.add,
        update: bucket.update,
        remove: bucket.remove,
      };
      this.emit(fixtureDelta);
    }

    if (changedFixtureIds.size > 0) {
      const summaries = [...changedFixtureIds]
        .map((fixtureId) => this.fixturesById.get(fixtureId))
        .filter((runtime): runtime is FixtureRuntime => Boolean(runtime))
        .filter((runtime) => runtime.lifecycleState !== "removed");

      if (summaries.length > 0) {
        this.publishFixtureDelta("upsert", summaries);
      }
    }

    this.messagesThisSecond += updates.length;
  }

  private publishFixtureDelta(
    op: FixtureDeltaMessage["op"],
    runtimes: FixtureRuntime[],
  ): void {
    const message: FixtureDeltaMessage = {
      type: "fixture_delta",
      ...this.createEnvelope(),
      op,
      fixtures: runtimes.map((runtime) => this.toEventSummary(runtime)),
    };
    this.emit(message);
  }

  private publishFeedMode(): void {
    const message: FeedModeDeltaMessage = {
      type: "feed_mode_delta",
      ...this.createEnvelope(),
      feedMode: this.feedMode,
    };
    this.emit(message);
  }

  private publishBurstInfo(): void {
    const burstState =
      this.feedMode === "burst" || this.messagesThisSecond >= 1500 ? "burst" : "calm";
    const message: BurstInfoMessage = {
      type: "burst_info",
      ...this.createEnvelope(),
      messagesPerSecond: this.messagesThisSecond,
      burstState,
    };
    this.emit(message);
  }

  getResyncRequired(reason: string): ResyncRequiredMessage {
    return {
      type: "resync_required",
      seq: this.seq,
      prevSeq: this.seq,
      serverUnixMs: this.getNowUnixMs(),
      reason,
    };
  }

  private emit(message: DeltaMessage): void {
    this.deltaLog.push(message);
    if (this.deltaLog.length > REPLAY_WINDOW_MAX_MESSAGES) {
      this.deltaLog.splice(0, this.deltaLog.length - REPLAY_WINDOW_MAX_MESSAGES);
    }

    for (const subscriber of this.subscribers) {
      subscriber({ message });
    }
  }

  private applyOrder(order: Order): void {
    const runtime = this.fixturesById.get(order.fixture_id);
    if (!runtime) {
      return;
    }

    const previous = this.ordersById.get(order.client_order_id);
    const previousActive = previous ? isActiveStatus(previous.status) : false;
    const nextActive = isActiveStatus(order.status);
    const previousLive = previous ? isLiveStatus(previous.status) : false;
    const nextLive = isLiveStatus(order.status);

    if (!previous) {
      runtime.totalOrders += 1;
      this.orderIdsByFixture.get(order.fixture_id)?.add(order.client_order_id);

      if (
        runtime.orderCapReachedAtUnixMs == null &&
        runtime.totalOrders >= MAX_TOTAL_ORDERS_PER_FIXTURE
      ) {
        runtime.orderCapReachedAtUnixMs = this.getNowUnixMs();
        runtime.activeDrainedAtUnixMs = null;
      }
    }

    this.ordersById.set(order.client_order_id, order);

    if (!previousActive && nextActive) {
      runtime.activeOrders += 1;
      this.activeOrderIds.add(order.client_order_id);
      this.activeOrderIdsByFixture.get(order.fixture_id)?.add(order.client_order_id);
    }

    if (previousActive && !nextActive) {
      runtime.activeOrders = Math.max(runtime.activeOrders - 1, 0);
      this.activeOrderIds.delete(order.client_order_id);
      this.activeOrderIdsByFixture.get(order.fixture_id)?.delete(order.client_order_id);
    }

    if (!previousLive && nextLive) {
      this.liveOrderIdsByFixture.get(order.fixture_id)?.add(order.client_order_id);
      this.nextStatusTransitionUnixMsByOrderId.set(
        order.client_order_id,
        this.nextStatusTransitionUnixMs(),
      );
    }

    if (previousLive && nextLive) {
      this.nextStatusTransitionUnixMsByOrderId.set(
        order.client_order_id,
        this.nextStatusTransitionUnixMs(),
      );
    }

    if (previousLive && !nextLive) {
      this.liveOrderIdsByFixture.get(order.fixture_id)?.delete(order.client_order_id);
      this.nextStatusTransitionUnixMsByOrderId.delete(order.client_order_id);
    }

    runtime.lastUpdated = order.timestamp;
  }

  private initializeFixtureRuntime(
    fixture: Fixture,
    lifecycleState: FixtureLifecycleState,
  ): FixtureRuntime {
    const now = this.getNowUnixMs();
    const runtime: FixtureRuntime = {
      fixture,
      lifecycleState,
      quotingState: "running",
      totalOrders: 0,
      activeOrders: 0,
      lastUpdated: fixture.start_time,
      closedAtUnixMs: null,
      archivedAtUnixMs: null,
      orderCapReachedAtUnixMs: null,
      activeDrainedAtUnixMs: null,
      createdAtUnixMs: now,
    };

    this.fixturesById.set(fixture.fixture_id, runtime);
    this.orderIdsByFixture.set(fixture.fixture_id, new Set());
    this.liveOrderIdsByFixture.set(fixture.fixture_id, new Set());
    this.activeOrderIdsByFixture.set(fixture.fixture_id, new Set());
    return runtime;
  }

  private toEventSummary(runtime: FixtureRuntime): EventSummary {
    return {
      fixture: runtime.fixture,
      lifecycleState: runtime.lifecycleState,
      quotingState: runtime.quotingState,
      activeOrders: runtime.activeOrders,
      totalOrders: runtime.totalOrders,
      lastUpdated: runtime.lastUpdated,
    };
  }

  private createEnvelope(): {
    seq: number;
    prevSeq: number;
    serverUnixMs: number;
  } {
    const prevSeq = this.seq;
    const seq = this.nextSeq();
    return {
      seq,
      prevSeq,
      serverUnixMs: this.getNowUnixMs(),
    };
  }

  private getNowIso(): string {
    return this.now().toISOString();
  }

  private getNowUnixMs(): number {
    return this.now().getTime();
  }

  private nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }
}

export function loadSeedData(rootDir = process.cwd()): {
  fixtures: Fixture[];
  orders: Order[];
} {
  const fixtures = JSON.parse(
    fs.readFileSync(path.join(rootDir, "fixtures.json"), "utf8"),
  ) as Fixture[];
  const orders = JSON.parse(
    fs.readFileSync(path.join(rootDir, "orders.json"), "utf8"),
  ) as Order[];

  return { fixtures, orders };
}

export const engineHeartbeatIntervalMs = HEARTBEAT_INTERVAL_MS;
