"use client";

import dynamic from "next/dynamic";
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import type {
  ConnectionStatus,
  FixtureSummary,
  TradingSnapshot,
} from "@/lib/client/trading-client";
import { TradingClient } from "@/lib/client/trading-client";
import type { DashboardView } from "@/lib/store/dashboard-store";
import { useDashboardStore } from "@/lib/store/dashboard-store";
import type {
  ActiveOrdersResponse,
  CommandAction,
  EventsResponse,
  FeedMode,
  FixtureOrdersResponse,
  StreamMessage,
  SubscribeMessage,
} from "@/lib/types";
import { FixtureHeader } from "./fixture-header";
import { FixtureSidebar } from "./fixture-sidebar";
import { StatusBar } from "./status-bar";

const FixtureOrdersGrid = dynamic(
  () =>
    import("./fixture-orders-grid").then((module) => ({
      default: module.FixtureOrdersGrid,
    })),
  {
    ssr: false,
    loading: () => <GridLoading label="Loading fixture grid" />,
  },
);

const AllActiveGrid = dynamic(
  () =>
    import("./all-active-grid").then((module) => ({
      default: module.AllActiveGrid,
    })),
  {
    ssr: false,
    loading: () => <GridLoading label="Loading active grid" />,
  },
);

const MESSAGE_BATCH_WINDOW_MS = 500;

export function DashboardShell({
  initialEvents,
  initialActiveOrders,
  initialSelectedFixtureId,
  initialView,
}: {
  initialEvents: EventsResponse;
  initialActiveOrders: ActiveOrdersResponse;
  initialSelectedFixtureId: string;
  initialView: DashboardView;
}) {
  const [client] = useState(
    () => new TradingClient(initialEvents, initialActiveOrders),
  );
  const firstFixtureId = useTradingClientSelector(
    client,
    useCallback(
      (currentSnapshot) =>
        currentSnapshot.fixtureSummaries[0]?.fixture.fixture_id ?? "",
      [],
    ),
  );
  const [pendingFeedMode, setPendingFeedMode] = useState<FeedMode | null>(null);

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const selectedFixtureId = useDashboardStore((state) => state.selectedFixtureId);
  const view = useDashboardStore((state) => state.view);
  const pendingFixtureId = useDashboardStore((state) => state.pendingFixtureId);
  const commandError = useDashboardStore((state) => state.commandError);
  const initialize = useDashboardStore((state) => state.initialize);
  const selectFixture = useDashboardStore((state) => state.selectFixture);
  const setView = useDashboardStore((state) => state.setView);
  const setPendingFixtureId = useDashboardStore(
    (state) => state.setPendingFixtureId,
  );
  const setCommandError = useDashboardStore((state) => state.setCommandError);

  const reconnectTimerRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const queueRef = useRef<StreamMessage[]>([]);
  const socketRef = useRef<WebSocket | null>(null);
  const hasConnectedRef = useRef(false);
  const selectedFixtureRef = useRef<string>(initialSelectedFixtureId);
  const viewRef = useRef<DashboardView>(initialView);

  useEffect(() => {
    selectedFixtureRef.current = selectedFixtureId;
  }, [selectedFixtureId]);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    initialize({
      selectedFixtureId: initialSelectedFixtureId,
      view: initialView,
    });
  }, [initialSelectedFixtureId, initialView, initialize]);

  useEffect(() => {
    return () => {
      client.destroy();
    };
  }, [client]);

  useEffect(() => {
    const expectedView: DashboardView = view === "fixture" ? "fixture" : "active";
    const expectedFixtureId =
      expectedView === "fixture" ? selectedFixtureId || null : null;
    const currentFixtureId = searchParams.get("fixture");
    const currentViewParam = searchParams.get("view");
    const currentView: DashboardView =
      currentViewParam === "fixture" ? "fixture" : "active";

    if (currentView === expectedView && currentFixtureId === expectedFixtureId) {
      return;
    }

    const nextParams = new URLSearchParams(searchParams.toString());
    if (expectedFixtureId) {
      nextParams.set("fixture", expectedFixtureId);
    } else {
      nextParams.delete("fixture");
    }
    nextParams.set("view", expectedView);

    const currentQuery = searchParams.toString();
    const nextQuery = nextParams.toString();
    if (nextQuery === currentQuery) {
      return;
    }

    startTransition(() => {
      router.replace(`${pathname}?${nextQuery}`, { scroll: false });
    });
  }, [pathname, router, searchParams, selectedFixtureId, view]);

  useEffect(() => {
    if (selectedFixtureId && client.hasFixture(selectedFixtureId)) {
      return;
    }

    if (firstFixtureId) {
      selectFixture(firstFixtureId);
      return;
    }

    if (selectedFixtureId && !client.hasFixture(selectedFixtureId)) {
      selectFixture("");
      setView("active");
    }
  }, [client, firstFixtureId, selectFixture, selectedFixtureId, setView]);

  useEffect(() => {
    let isUnmounted = false;
    let reconnectDelay = 1000;

    const cancelReconnect = () => {
      if (reconnectTimerRef.current == null) {
        return;
      }
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    };

    const cancelFlush = () => {
      if (flushTimerRef.current == null) {
        return;
      }
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null; 
    };

    const setConnectionStatus = (status: ConnectionStatus) => {
      client.setConnectionStatus(status);
    };

    const subscribeSocket = (clientSeq: number) => {
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return;
      }

      const payload: SubscribeMessage = {
        type: "subscribe",
        clientSeq,
        selectedFixtureId:
          viewRef.current === "fixture" ? selectedFixtureRef.current || null : null,
        includeActiveWorkspace: true,
      };
      socket.send(JSON.stringify(payload));
    };

    const loadFixtureHistory = async (fixtureId: string) => {
      if (!fixtureId) {
        return;
      }

      const response = await fetch(`/api/fixtures/${fixtureId}/orders`, {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error("Failed to fetch fixture orders.");
      }

      const fixtureOrders = (await response.json()) as FixtureOrdersResponse;
      client.applyFixtureOrdersBootstrap(fixtureOrders);
    };

    const resync = async () => {
      const [eventsResponse, activeOrdersResponse] = await Promise.all([
        fetch("/api/events?scope=all", {
          cache: "no-store",
        }),
        fetch("/api/orders?active=true", {
          cache: "no-store",
        }),
      ]);

      if (!eventsResponse.ok || !activeOrdersResponse.ok) {
        throw new Error("Failed to resync snapshot.");
      }

      const events = (await eventsResponse.json()) as EventsResponse;
      const activeOrders = (await activeOrdersResponse.json()) as ActiveOrdersResponse;
      client.applyBootstrap(events, activeOrders);

      if (viewRef.current === "fixture" && selectedFixtureRef.current) {
        await loadFixtureHistory(selectedFixtureRef.current);
      }

      subscribeSocket(client.getSeq());
    };

    const flushQueue = () => {
      flushTimerRef.current = null;
      const queuedMessages = queueRef.current.splice(0, queueRef.current.length);
      if (queuedMessages.length === 0) {
        return;
      }

      if (queuedMessages.some((message) => message.type === "resync_required")) {
        void resync().catch(() => {
          setConnectionStatus("error");
        });
        return;
      }

      const bufferedMessages: StreamMessage[] = [];
      let lastAppliedSeq = client.getSeq();

      console.log("queuedMessages", queuedMessages)
      for (const message of queuedMessages) {
        if (message.type === "hello") {
          bufferedMessages.push(message);
          continue;
        }

        if (message.seq <= lastAppliedSeq) {
          continue;
        }

        // The server stream is subscription-filtered, so `prevSeq` can skip values
        // for messages this client does not subscribe to. Treat only backwards
        // linkage as invalid (out-of-order/stale), and allow forward jumps.
        if (message.prevSeq !== lastAppliedSeq) {
          void resync().catch(() => {
            setConnectionStatus("error");
          });
          return;
        }

        bufferedMessages.push(message);
        lastAppliedSeq = message.seq;
      }

      if (bufferedMessages.length === 0) {
        return;
      }

      client.applyMessagesBatch(bufferedMessages);
    };

    const scheduleFlush = (delayMs = MESSAGE_BATCH_WINDOW_MS) => {
      if (flushTimerRef.current != null) {
        if (delayMs === 0) {
          window.clearTimeout(flushTimerRef.current);
          flushTimerRef.current = window.setTimeout(flushQueue, 0);
        }
        return;
      }
      flushTimerRef.current = window.setTimeout(flushQueue, delayMs);
    };

    const connect = () => {
      cancelReconnect();
      setConnectionStatus(hasConnectedRef.current ? "reconnecting" : "connecting");

      const socket = new WebSocket(getWebSocketUrl());
      socketRef.current = socket;

      socket.addEventListener("open", () => {
        reconnectDelay = 1000;
        setConnectionStatus("open");

        const clientSeq = hasConnectedRef.current ? client.getSeq() : -1;
        subscribeSocket(clientSeq);
        hasConnectedRef.current = true;
      });

      socket.addEventListener("message", (event) => {
        try {
          const payload = JSON.parse(event.data as string) as
            | StreamMessage
            | StreamMessage[];
          const messages = Array.isArray(payload) ? payload : [payload];
          client.recordInboundMessage(messages.length);
          let hasBatchedMessage = false;

          for (const message of messages) {
            if (message.type === "hello") {
              cancelFlush();
              queueRef.current = [];
              client.applyMessage(message);
              continue;
            }

            if (message.type === "resync_required") {
              void resync().catch(() => {
                setConnectionStatus("error");
              });
              continue;
            }

            queueRef.current.push(message);
            hasBatchedMessage = true;
          }

          if (hasBatchedMessage) {
            scheduleFlush(MESSAGE_BATCH_WINDOW_MS);
          }
        } catch {
          void resync().catch(() => {
            setConnectionStatus("error");
          });
        }
      });

      socket.addEventListener("close", () => {
        if (isUnmounted) {
          return;
        }

        setConnectionStatus("reconnecting");
        reconnectTimerRef.current = window.setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 5000);
      });

      socket.addEventListener("error", () => {
        setConnectionStatus("error");
      });
    };

    connect();

    return () => {
      isUnmounted = true;
      cancelReconnect();
      cancelFlush();
      queueRef.current = [];
      socketRef.current?.close();
      socketRef.current = null;
      client.setConnectionStatus("closed");
    };
  }, [client]);

  const handleSelectFixture = useCallback(
    async (fixtureId: string) => {
      selectFixture(fixtureId);
      setView("fixture");
      setCommandError(null);

      try {
        const response = await fetch(`/api/fixtures/${fixtureId}/orders`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error("Failed to fetch fixture orders.");
        }

        const payload = (await response.json()) as FixtureOrdersResponse;
        client.applyFixtureOrdersBootstrap(payload);

        if (socketRef.current?.readyState === WebSocket.OPEN) {
          const subscribePayload: SubscribeMessage = {
            type: "subscribe",
            clientSeq: client.getSeq(),
            selectedFixtureId: fixtureId,
            includeActiveWorkspace: true,
          };
          socketRef.current.send(JSON.stringify(subscribePayload));
        }
      } catch (error) {
        setCommandError(
          error instanceof Error ? error.message : "Failed to fetch fixture orders.",
        );
      }
    },
    [client, selectFixture, setCommandError, setView],
  );

  const handleShowAllActive = useCallback(() => {
    setView("active");
    setCommandError(null);

    if (socketRef.current?.readyState === WebSocket.OPEN) {
      const subscribePayload: SubscribeMessage = {
        type: "subscribe",
        clientSeq: client.getSeq(),
        selectedFixtureId: null,
        includeActiveWorkspace: true,
      };
      socketRef.current.send(JSON.stringify(subscribePayload));
    }
  }, [client, setCommandError, setView]);

  useEffect(() => {
    if (view !== "fixture" || !selectedFixtureId) {
      return;
    }

    if (client.getFixtureOrders(selectedFixtureId).length > 0) {
      return;
    }

    void handleSelectFixture(selectedFixtureId);
  }, [client, handleSelectFixture, selectedFixtureId, view]);

  const handleCommand = async (command: CommandAction) => {
    const selectedSummary = selectedFixtureId
      ? client.getFixtureSummary(selectedFixtureId)
      : null;
    if (!selectedSummary) {
      return;
    }

    setCommandError(null);
    setPendingFixtureId(selectedSummary.fixture.fixture_id);

    try {
      const response = await fetch(
        `/api/fixtures/${selectedSummary.fixture.fixture_id}/command`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ command }),
        },
      );

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(payload?.error ?? "Command failed.");
      }
    } catch (error) {
      setCommandError(
        error instanceof Error ? error.message : "Command request failed.",
      );
    } finally {
      setPendingFixtureId(null);
    }
  };

  const handleFeedModeChange = async (feedMode: FeedMode) => {
    setPendingFeedMode(feedMode);

    try {
      const response = await fetch("/api/feed-mode", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ feedMode }),
      });

      if (!response.ok) {
        throw new Error("Failed to update feed mode.");
      }
    } finally {
      setPendingFeedMode(null);
    }
  };

  return (
    <main className="app-shell">
      <div className="grid min-h-[calc(100vh-40px)] gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <DashboardSidebarRegion
          client={client}
          onSelect={handleSelectFixture}
          onShowAllActive={handleShowAllActive}
          selectedFixtureId={selectedFixtureId}
          view={view}
        />
        <DashboardMainRegion
          client={client}
          commandError={commandError}
          onCommand={handleCommand}
          onFeedModeChange={handleFeedModeChange}
          pendingFeedMode={pendingFeedMode}
          pendingFixtureId={pendingFixtureId}
          selectedFixtureId={selectedFixtureId}
          view={view}
        />
      </div>
    </main>
  );
}

const DashboardSidebarRegion = memo(function DashboardSidebarRegion({
  client,
  onSelect,
  onShowAllActive,
  selectedFixtureId,
  view,
}: {
  client: TradingClient;
  onSelect: (fixtureId: string) => void | Promise<void>;
  onShowAllActive: () => void;
  selectedFixtureId: string;
  view: DashboardView;
}) {
  const fixtureSummaries = useTradingClientSelector(
    client,
    useCallback((snapshot) => snapshot.fixtureSummaries, []),
    areFixtureSummariesEqual,
  );

  return (
    <FixtureSidebar
      onSelect={onSelect}
      onShowAllActive={onShowAllActive}
      selectedFixtureId={selectedFixtureId}
      summaries={fixtureSummaries}
      view={view}
    />
  );
});

const DashboardMainRegion = memo(function DashboardMainRegion({
  client,
  view,
  selectedFixtureId,
  pendingFixtureId,
  commandError,
  pendingFeedMode,
  onFeedModeChange,
  onCommand,
}: {
  client: TradingClient;
  view: DashboardView;
  selectedFixtureId: string;
  pendingFixtureId: string | null;
  commandError: string | null;
  pendingFeedMode: FeedMode | null;
  onFeedModeChange: (feedMode: FeedMode) => void;
  onCommand: (command: CommandAction) => void;
}) {
  const snapshot = useTradingClientSelector(
    client,
    useCallback((currentSnapshot) => currentSnapshot, []),
  );
  const selectedSummary = useMemo(
    () =>
      snapshot.fixtureSummaries.find(
        (summary) => summary.fixture.fixture_id === selectedFixtureId,
      ) ?? null,
    [selectedFixtureId, snapshot.fixtureSummaries],
  );

  return (
    <section className="flex min-h-0 flex-col gap-4">
      <StatusBar
        onFeedModeChange={onFeedModeChange}
        pendingFeedMode={pendingFeedMode}
        snapshot={snapshot}
      />

      {view === "fixture" ? (
        <FixtureHeader
          commandError={commandError}
          onCommand={onCommand}
          pendingFixtureId={pendingFixtureId}
          summary={selectedSummary}
        />
      ) : (
        <section className="panel rounded-[24px] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[var(--muted)]">
                  All Active Workspace
                </p>
                <span className="rounded-full bg-[rgba(21,115,71,0.12)] px-2.5 py-1 text-xs font-semibold text-[var(--positive)]">
                  Live
                </span>
              </div>
              <h2 className="mt-1 text-lg font-semibold tracking-tight text-[var(--ink)]">
                All resting exposure
              </h2>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Streaming active orders across all fixtures.
              </p>
            </div>
            <div className="text-xs font-semibold text-[var(--muted)]">
              {snapshot.totalActiveOrders.toLocaleString()} active ·{" "}
              {snapshot.messagesPerSecond.toLocaleString()} ws msg/s ·{" "}
              {snapshot.appliedUpdatesPerSecond.toLocaleString()} updates/s
            </div>
          </div>
        </section>
      )}

      <section className="panel flex min-h-[78vh] flex-1 flex-col rounded-[28px] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[var(--muted)]">
              Workspace
            </p>
            <h3 className="mt-2 text-xl font-semibold tracking-tight">
              {view === "fixture"
                ? "Selected fixture order flow"
                : "All resting exposure"}
            </h3>
          </div>
        </div>

        <div className="mt-4 min-h-0 flex-1">
          {view === "fixture" && selectedFixtureId ? (
            <FixtureOrdersGrid
              client={client}
              fixtureId={selectedFixtureId}
              isBurstMode={snapshot.burstState === "burst"}
            />
          ) : (
            <AllActiveGrid client={client} />
          )}
        </div>
      </section>
    </section>
  );
});

function useTradingClientSelector<T>(
  client: TradingClient,
  selector: (snapshot: TradingSnapshot) => T,
  isEqual: (left: T, right: T) => boolean = Object.is,
): T {
  const cacheRef = useRef<{ snapshot: TradingSnapshot; selectedValue: T } | null>(
    null,
  );

  const subscribe = useCallback(
    (listener: () => void) => client.subscribeSnapshot(listener),
    [client],
  );
  const getSelectedSnapshot = useCallback(
    () => {
      const snapshot = client.getSnapshot();
      const cached = cacheRef.current;
      if (cached && Object.is(cached.snapshot, snapshot)) {
        return cached.selectedValue;
      }

      const selectedValue = selector(snapshot);
      if (cached && isEqual(cached.selectedValue, selectedValue)) {
        cacheRef.current = { snapshot, selectedValue: cached.selectedValue };
        return cached.selectedValue;
      }

      cacheRef.current = { snapshot, selectedValue };
      return selectedValue;
    },
    [client, isEqual, selector],
  );

  return useSyncExternalStore(subscribe, getSelectedSnapshot, getSelectedSnapshot);
}

function areFixtureSummariesEqual(
  left: FixtureSummary[],
  right: FixtureSummary[],
): boolean {
  if (left === right) {
    return true;
  }

  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }

  return true;
}

function GridLoading({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-[520px] items-center justify-center rounded-[22px] border border-dashed border-[var(--line)] bg-white/40 text-sm text-[var(--muted)]">
      {label}
    </div>
  );
}

function getWebSocketUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/ws`;
}
