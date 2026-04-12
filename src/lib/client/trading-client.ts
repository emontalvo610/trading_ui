import type {
  ActiveOrdersResponse,
  EventsResponse,
  FeedMode,
  Fixture,
  FixtureLifecycleState,
  FixtureOrdersResponse,
  FixtureQuotingState,
  Order,
  OrderStatus,
  StreamMessage,
  WorkspaceActiveDeltaMessage,
  FixtureOrdersDeltaMessage,
} from "../types";

export type ConnectionStatus =
  | "connecting"
  | "open"
  | "reconnecting"
  | "error"
  | "closed";

export interface FixtureSummary {
  fixture: Fixture;
  lifecycleState: FixtureLifecycleState;
  quotingState: FixtureQuotingState;
  activeCount: number;
  totalCount: number;
  lastUpdated: string;
}

export type StatusMetricMap = Record<OrderStatus, number>;

const ORDER_STATUSES: OrderStatus[] = [
  "InFlight",
  "Ack",
  "PartiallyFilled",
  "Filled",
  "Canceled",
  "Rejected",
];

function createEmptyStatusMetrics(): StatusMetricMap {
  return {
    InFlight: 0,
    Ack: 0,
    PartiallyFilled: 0,
    Filled: 0,
    Canceled: 0,
    Rejected: 0,
  };
}

function cloneStatusMetrics(metrics: StatusMetricMap): StatusMetricMap {
  return {
    InFlight: metrics.InFlight,
    Ack: metrics.Ack,
    PartiallyFilled: metrics.PartiallyFilled,
    Filled: metrics.Filled,
    Canceled: metrics.Canceled,
    Rejected: metrics.Rejected,
  };
}

function statusMetricsEqual(left: StatusMetricMap, right: StatusMetricMap): boolean {
  for (const status of ORDER_STATUSES) {
    if (left[status] !== right[status]) {
      return false;
    }
  }
  return true;
}

export interface TradingSnapshot {
  connectionStatus: ConnectionStatus;
  feedMode: FeedMode;
  seq: number;
  serverUnixMs: number;
  framesPerSecond: number;
  messagesPerSecond: number;
  appliedUpdatesPerSecond: number;
  totalMessages: number;
  totalAppliedUpdates: number;
  updatesByStatusPerSecond: StatusMetricMap;
  activeOrdersByStatus: StatusMetricMap;
  burstMessagesPerSecond: number;
  burstState: "calm" | "burst";
  totalActiveOrders: number;
  totalOrders: number;
  fixtureSummaries: FixtureSummary[];
}

export interface AppliedBatch {
  addedOrders: Order[];
  updatedOrders: Order[];
  removedOrders: Order[];
  activeAdded: Order[];
  activeUpdated: Order[];
  activeRemoved: Order[];
  changedFixtureIds: Set<string>;
  seq: number;
}

export type TradingClientEvent =
  | { kind: "batch"; batch: AppliedBatch }
  | { kind: "reset" };

type OrderMutationKind = "add" | "update" | "remove";

interface OrderMutation {
  kind: OrderMutationKind;
  order: Order;
}

export class TradingClient {
  private readonly fixturesById = new Map<string, FixtureSummary>();
  private readonly activeOrdersById = new Map<string, Order>();
  private readonly activeOrderFirstSeenRankById = new Map<string, number>();
  private readonly fixtureOrdersByFixture = new Map<string, Map<string, Order>>();
  private readonly snapshotListeners = new Set<() => void>();
  private readonly eventListeners = new Set<(event: TradingClientEvent) => void>();
  private connectionStatus: ConnectionStatus = "connecting";
  private feedMode: FeedMode;
  private seq: number;
  private serverUnixMs: number;
  private burstMessagesPerSecond = 0;
  private burstState: "calm" | "burst" = "calm";
  private cachedSnapshot!: TradingSnapshot;
  private isSnapshotDirty = false;
  private inboundFramesThisSecond = 0;
  private framesPerSecond = 0;
  private inboundMessagesThisSecond = 0;
  private messagesPerSecond = 0;
  private totalMessages = 0;
  private totalAppliedUpdates = 0;
  private updateKeysThisSecond = new Set<string>();
  private appliedUpdatesThisSecond = 0;
  private appliedUpdatesPerSecond = 0;
  private updatesByStatusThisSecond = createEmptyStatusMetrics();
  private updatesByStatusPerSecond = createEmptyStatusMetrics();
  private nextActiveOrderRank = 0;
  private snapshotEmitQueued = false;
  private isBatchingEvents = false;
  private pendingBatchedPatch: AppliedBatch | null = null;
  private readonly rateIntervalId: ReturnType<typeof setInterval>;

  constructor(events: EventsResponse, activeOrders: ActiveOrdersResponse) {
    this.feedMode = events.feedMode;
    this.seq = Math.max(events.seq, activeOrders.seq);
    this.serverUnixMs = Math.max(events.serverUnixMs, activeOrders.serverUnixMs);
    this.hydrate(events, activeOrders);
    this.cachedSnapshot = this.buildSnapshot();

    this.rateIntervalId = setInterval(() => {
      const nextFramesPerSecond = this.inboundFramesThisSecond;
      const nextMessagesPerSecond = this.inboundMessagesThisSecond;
      const nextAppliedUpdatesPerSecond = this.appliedUpdatesThisSecond;
      const nextUpdatesByStatusPerSecond = cloneStatusMetrics(
        this.updatesByStatusThisSecond,
      );
      const didChange =
        this.framesPerSecond !== nextFramesPerSecond ||
        this.messagesPerSecond !== nextMessagesPerSecond ||
        this.appliedUpdatesPerSecond !== nextAppliedUpdatesPerSecond ||
        !statusMetricsEqual(
          this.updatesByStatusPerSecond,
          nextUpdatesByStatusPerSecond,
        );

      if (didChange) {
        this.framesPerSecond = nextFramesPerSecond;
        this.messagesPerSecond = nextMessagesPerSecond;
        this.appliedUpdatesPerSecond = nextAppliedUpdatesPerSecond;
        this.updatesByStatusPerSecond = nextUpdatesByStatusPerSecond;
        this.markSnapshotDirty();
      }

      this.inboundFramesThisSecond = 0;
      this.inboundMessagesThisSecond = 0;
      this.appliedUpdatesThisSecond = 0;
      this.updatesByStatusThisSecond = createEmptyStatusMetrics();
      this.updateKeysThisSecond.clear();
    }, 1000);
  }

  destroy(): void {
    clearInterval(this.rateIntervalId);
  }

  subscribeSnapshot(listener: () => void): () => void {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  }

  subscribeEvents(listener: (event: TradingClientEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  getSnapshot = (): TradingSnapshot => {
    if (this.isSnapshotDirty) {
      this.cachedSnapshot = this.buildSnapshot();
      this.isSnapshotDirty = false;
    }

    return this.cachedSnapshot;
  };

  getSeq(): number {
    return this.seq;
  }

  hasFixture(fixtureId: string): boolean {
    return this.fixturesById.has(fixtureId);
  }

  getFixtureOrders(fixtureId: string): Order[] {
    const orders = this.fixtureOrdersByFixture.get(fixtureId);
    if (!orders) {
      return [];
    }

    return [...orders.values()].sort(
      (left, right) =>
        Date.parse(right.timestamp) - Date.parse(left.timestamp) ||
        right.client_order_id.localeCompare(left.client_order_id),
    );
  }

  getActiveOrders(): Order[] {
    return [...this.activeOrdersById.values()].sort(
      (left, right) =>
        this.getActiveOrderRank(left.client_order_id) -
          this.getActiveOrderRank(right.client_order_id) ||
        right.client_order_id.localeCompare(left.client_order_id),
    );
  }

  getFixtureSummary(fixtureId: string): FixtureSummary | null {
    return this.fixturesById.get(fixtureId) ?? null;
  }

  setConnectionStatus(status: ConnectionStatus): void {
    if (this.connectionStatus === status) {
      return;
    }

    this.connectionStatus = status;
    this.markSnapshotDirty();
  }

  recordInboundMessage(count = 1): void {
    if (count <= 0) {
      return;
    }
    this.inboundFramesThisSecond += 1;
    this.inboundMessagesThisSecond += count;
    this.totalMessages += count;
  }

  applyBootstrap(events: EventsResponse, activeOrders: ActiveOrdersResponse): void {
    this.feedMode = events.feedMode;
    this.seq = Math.max(events.seq, activeOrders.seq);
    this.serverUnixMs = Math.max(events.serverUnixMs, activeOrders.serverUnixMs);
    this.hydrate(events, activeOrders);
    this.emitEvent({ kind: "reset" });
    this.markSnapshotDirty();
  }

  applyFixtureOrdersBootstrap(snapshot: FixtureOrdersResponse): void {
    const ordersById = new Map<string, Order>();
    for (const order of snapshot.orders) {
      ordersById.set(order.client_order_id, order);
    }

    this.fixtureOrdersByFixture.set(snapshot.fixtureId, ordersById);
    this.seq = Math.max(this.seq, snapshot.seq);
    this.serverUnixMs = Math.max(this.serverUnixMs, snapshot.serverUnixMs);

    const fixture = this.fixturesById.get(snapshot.fixtureId);
    if (fixture) {
      fixture.totalCount = Math.max(fixture.totalCount, snapshot.orders.length);
      fixture.lifecycleState = snapshot.lifecycleState;
      this.fixturesById.set(snapshot.fixtureId, { ...fixture });
    }

    this.emitEvent({ kind: "reset" });
    this.markSnapshotDirty();
  }

  applyMessage(message: StreamMessage): TradingClientEvent | null {
    if (message.type === "hello") {
      this.seq = message.seq;
      this.serverUnixMs = Math.max(this.serverUnixMs, message.serverUnixMs);
      this.feedMode = message.feedMode;
      this.markSnapshotDirty();
      return null;
    }

    if (message.type === "resync_required") {
      return null;
    }

    this.seq = Math.max(this.seq, message.seq);
    this.serverUnixMs = Math.max(this.serverUnixMs, message.serverUnixMs);

    if (message.type === "feed_mode_delta") {
      this.feedMode = message.feedMode;
      this.markSnapshotDirty();
      return null;
    }

    if (message.type === "burst_info") {
      this.burstMessagesPerSecond = message.messagesPerSecond;
      this.burstState = message.burstState;
      this.markSnapshotDirty();
      return null;
    }

    if (message.type === "fixture_delta") {
      for (const event of message.fixtures) {
        const summary: FixtureSummary = {
          fixture: event.fixture,
          lifecycleState: event.lifecycleState,
          quotingState: event.quotingState,
          activeCount: event.activeOrders,
          totalCount: event.totalOrders,
          lastUpdated: event.lastUpdated,
        };

        if (message.op === "remove" || summary.lifecycleState === "removed") {
          this.fixturesById.delete(summary.fixture.fixture_id);
          this.fixtureOrdersByFixture.delete(summary.fixture.fixture_id);
          continue;
        }

        this.fixturesById.set(summary.fixture.fixture_id, summary);
      }

      this.markSnapshotDirty();
      return null;
    }

    if (message.type === "workspace_active_delta") {
      const batch = this.applyWorkspaceActiveDelta(message);
      return this.dispatchBatchEvent(batch);
    }

    const batch = this.applyFixtureOrdersDelta(message);
    return this.dispatchBatchEvent(batch);
  }

  applyMessagesBatch(messages: StreamMessage[]): TradingClientEvent | null {
    if (messages.length === 0) {
      return null;
    }

    if (messages.length === 1) {
      return this.applyMessage(messages[0]!);
    }

    this.isBatchingEvents = true;
    this.pendingBatchedPatch = null;
    let lastEvent: TradingClientEvent | null = null;

    try {
      for (const message of messages) {
        lastEvent = this.applyMessage(message);
      }
    } finally {
      this.isBatchingEvents = false;
    }

    const pendingPatch = this.pendingBatchedPatch;
    this.pendingBatchedPatch = null;

    if (!pendingPatch) {
      return lastEvent;
    }

    const event: TradingClientEvent = { kind: "batch", batch: pendingPatch };
    this.emitEvent(event);
    return event;
  }

  private hydrate(events: EventsResponse, activeOrders: ActiveOrdersResponse): void {
    this.fixturesById.clear();
    this.activeOrdersById.clear();
    this.activeOrderFirstSeenRankById.clear();
    this.nextActiveOrderRank = 0;
    this.fixtureOrdersByFixture.clear();

    for (const event of events.events) {
      this.fixturesById.set(event.fixture.fixture_id, {
        fixture: event.fixture,
        lifecycleState: event.lifecycleState,
        quotingState: event.quotingState,
        activeCount: event.activeOrders,
        totalCount: event.totalOrders,
        lastUpdated: event.lastUpdated,
      });
    }

    for (const order of activeOrders.orders) {
      this.activeOrdersById.set(order.client_order_id, order);
      this.ensureActiveOrderRank(order.client_order_id);
    }
  }

  private applyWorkspaceActiveDelta(
    message: WorkspaceActiveDeltaMessage,
  ): AppliedBatch {
    const activeAdded: Order[] = [];
    const activeUpdated: Order[] = [];
    const activeRemoved: Order[] = [];

    for (const order of message.add) {
      this.activeOrdersById.set(order.client_order_id, order);
      this.ensureActiveOrderRank(order.client_order_id);
      activeAdded.push(order);
    }

    for (const order of message.update) {
      this.activeOrdersById.set(order.client_order_id, order);
      this.ensureActiveOrderRank(order.client_order_id);
      activeUpdated.push(order);
    }

    for (const orderId of message.remove) {
      const previous = this.activeOrdersById.get(orderId);
      this.activeOrdersById.delete(orderId);
      this.activeOrderFirstSeenRankById.delete(orderId);
      if (previous) {
        activeRemoved.push(previous);
      }
    }

    this.trackOrderUpdates(message.seq, message.add, message.update, message.remove);
    this.markSnapshotDirty();

    return {
      addedOrders: [],
      updatedOrders: [],
      removedOrders: [],
      activeAdded,
      activeUpdated,
      activeRemoved,
      changedFixtureIds: new Set<string>(),
      seq: message.seq,
    };
  }

  private applyFixtureOrdersDelta(
    message: FixtureOrdersDeltaMessage,
  ): AppliedBatch {
    const ordersById =
      this.fixtureOrdersByFixture.get(message.fixtureId) ?? new Map<string, Order>();
    const addedOrders: Order[] = [];
    const updatedOrders: Order[] = [];
    const removedOrders: Order[] = [];

    for (const order of message.add) {
      ordersById.set(order.client_order_id, order);
      addedOrders.push(order);
    }

    for (const order of message.update) {
      ordersById.set(order.client_order_id, order);
      updatedOrders.push(order);
    }

    for (const orderId of message.remove) {
      const previous = ordersById.get(orderId);
      ordersById.delete(orderId);
      if (previous) {
        removedOrders.push(previous);
      }
    }

    this.fixtureOrdersByFixture.set(message.fixtureId, ordersById);
    this.trackOrderUpdates(message.seq, message.add, message.update, message.remove);
    this.markSnapshotDirty();

    return {
      addedOrders,
      updatedOrders,
      removedOrders,
      activeAdded: [],
      activeUpdated: [],
      activeRemoved: [],
      changedFixtureIds: new Set<string>([message.fixtureId]),
      seq: message.seq,
    };
  }

  private trackOrderUpdates(
    seq: number,
    added: Order[],
    updated: Order[],
    removed: string[],
  ): void {
    for (const order of [...added, ...updated]) {
      const updateKey = `${seq}:${order.client_order_id}:${order.status}`;
      if (this.updateKeysThisSecond.has(updateKey)) {
        continue;
      }

      this.updateKeysThisSecond.add(updateKey);
      this.appliedUpdatesThisSecond += 1;
      this.totalAppliedUpdates += 1;
      this.updatesByStatusThisSecond[order.status] += 1;
    }

    for (const orderId of removed) {
      const updateKey = `${seq}:${orderId}:removed`;
      if (this.updateKeysThisSecond.has(updateKey)) {
        continue;
      }

      this.updateKeysThisSecond.add(updateKey);
      this.appliedUpdatesThisSecond += 1;
      this.totalAppliedUpdates += 1;
    }
  }

  private emitEvent(event: TradingClientEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }

  private dispatchBatchEvent(batch: AppliedBatch): TradingClientEvent {
    const event: TradingClientEvent = { kind: "batch", batch };

    if (!this.isBatchingEvents) {
      this.emitEvent(event);
      return event;
    }

    this.pendingBatchedPatch = this.pendingBatchedPatch
      ? this.mergeAppliedBatch(this.pendingBatchedPatch, batch)
      : this.cloneAppliedBatch(batch);

    return event;
  }

  private cloneAppliedBatch(batch: AppliedBatch): AppliedBatch {
    return {
      addedOrders: [...batch.addedOrders],
      updatedOrders: [...batch.updatedOrders],
      removedOrders: [...batch.removedOrders],
      activeAdded: [...batch.activeAdded],
      activeUpdated: [...batch.activeUpdated],
      activeRemoved: [...batch.activeRemoved],
      changedFixtureIds: new Set<string>(batch.changedFixtureIds),
      seq: batch.seq,
    };
  }

  private mergeAppliedBatch(left: AppliedBatch, right: AppliedBatch): AppliedBatch {
    const fixtureMutations = this.mergeOrderMutations(
      left.addedOrders,
      left.updatedOrders,
      left.removedOrders,
      right.addedOrders,
      right.updatedOrders,
      right.removedOrders,
    );
    const activeMutations = this.mergeOrderMutations(
      left.activeAdded,
      left.activeUpdated,
      left.activeRemoved,
      right.activeAdded,
      right.activeUpdated,
      right.activeRemoved,
    );

    return {
      addedOrders: fixtureMutations.add,
      updatedOrders: fixtureMutations.update,
      removedOrders: fixtureMutations.remove,
      activeAdded: activeMutations.add,
      activeUpdated: activeMutations.update,
      activeRemoved: activeMutations.remove,
      changedFixtureIds: new Set<string>([
        ...left.changedFixtureIds,
        ...right.changedFixtureIds,
      ]),
      seq: Math.max(left.seq, right.seq),
    };
  }

  private mergeOrderMutations(
    leftAdd: Order[],
    leftUpdate: Order[],
    leftRemove: Order[],
    rightAdd: Order[],
    rightUpdate: Order[],
    rightRemove: Order[],
  ): { add: Order[]; update: Order[]; remove: Order[] } {
    const state = new Map<string, OrderMutation>();

    const apply = (kind: OrderMutationKind, order: Order) => {
      const orderId = order.client_order_id;
      const previous = state.get(orderId);

      if (!previous) {
        state.set(orderId, { kind, order });
        return;
      }

      if (kind === "add") {
        if (previous.kind === "remove") {
          state.set(orderId, { kind: "update", order });
          return;
        }

        state.set(orderId, { kind: previous.kind, order });
        return;
      }

      if (kind === "update") {
        if (previous.kind === "add") {
          state.set(orderId, { kind: "add", order });
          return;
        }

        if (previous.kind === "remove") {
          return;
        }

        state.set(orderId, { kind: "update", order });
        return;
      }

      if (previous.kind === "add") {
        state.delete(orderId);
        return;
      }

      state.set(orderId, { kind: "remove", order });
    };

    for (const order of leftAdd) {
      apply("add", order);
    }
    for (const order of leftUpdate) {
      apply("update", order);
    }
    for (const order of leftRemove) {
      apply("remove", order);
    }

    for (const order of rightAdd) {
      apply("add", order);
    }
    for (const order of rightUpdate) {
      apply("update", order);
    }
    for (const order of rightRemove) {
      apply("remove", order);
    }

    const add: Order[] = [];
    const update: Order[] = [];
    const remove: Order[] = [];

    for (const mutation of state.values()) {
      if (mutation.kind === "add") {
        add.push(mutation.order);
        continue;
      }

      if (mutation.kind === "update") {
        update.push(mutation.order);
        continue;
      }

      remove.push(mutation.order);
    }

    return { add, update, remove };
  }

  private buildSnapshot(): TradingSnapshot {
    const fixtureSummaries = [...this.fixturesById.values()].sort(
      (left, right) =>
        left.fixture.sport.localeCompare(right.fixture.sport) ||
        left.fixture.league.localeCompare(right.fixture.league) ||
        Date.parse(left.fixture.start_time) - Date.parse(right.fixture.start_time) ||
        left.fixture.event_title.localeCompare(right.fixture.event_title),
    );

    const totalOrders = fixtureSummaries.reduce(
      (sum, summary) => sum + summary.totalCount,
      0,
    );
    const activeOrdersByStatus = createEmptyStatusMetrics();
    for (const order of this.activeOrdersById.values()) {
      activeOrdersByStatus[order.status] += 1;
    }

    return {
      connectionStatus: this.connectionStatus,
      feedMode: this.feedMode,
      seq: this.seq,
      serverUnixMs: this.serverUnixMs,
      framesPerSecond: this.framesPerSecond,
      messagesPerSecond: this.messagesPerSecond,
      appliedUpdatesPerSecond: this.appliedUpdatesPerSecond,
      totalMessages: this.totalMessages,
      totalAppliedUpdates: this.totalAppliedUpdates,
      updatesByStatusPerSecond: cloneStatusMetrics(this.updatesByStatusPerSecond),
      activeOrdersByStatus,
      burstMessagesPerSecond: this.burstMessagesPerSecond,
      burstState: this.burstState,
      totalActiveOrders: this.activeOrdersById.size,
      totalOrders,
      fixtureSummaries,
    };
  }

  private ensureActiveOrderRank(orderId: string): void {
    if (this.activeOrderFirstSeenRankById.has(orderId)) {
      return;
    }

    this.activeOrderFirstSeenRankById.set(orderId, this.nextActiveOrderRank);
    this.nextActiveOrderRank += 1;
  }

  private getActiveOrderRank(orderId: string): number {
    return this.activeOrderFirstSeenRankById.get(orderId) ?? Number.MAX_SAFE_INTEGER;
  }

  private markSnapshotDirty(): void {
    this.isSnapshotDirty = true;
    if (this.snapshotEmitQueued) {
      return;
    }
    this.snapshotEmitQueued = true;

    const emit = () => {
      this.snapshotEmitQueued = false;
      this.getSnapshot();
      for (const listener of this.snapshotListeners) {
        listener();
      }
    };

    if (typeof queueMicrotask === "function") {
      queueMicrotask(emit);
      return;
    }

    void Promise.resolve().then(emit);
  }
}
