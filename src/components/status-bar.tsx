import type {
  TradingSnapshot,
} from "@/lib/client/trading-client";
import { FeedModeToggle } from "./feed-mode-toggle";

const CONNECTION_LABEL: Record<TradingSnapshot["connectionStatus"], string> = {
  connecting: "Connecting",
  open: "Live",
  reconnecting: "Reconnecting",
  error: "Socket Error",
  closed: "Closed",
};

export function StatusBar({
  snapshot,
  pendingFeedMode,
  onFeedModeChange,
}: {
  snapshot: TradingSnapshot;
  pendingFeedMode: "paused" | "normal" | "burst" | null;
  onFeedModeChange: (feedMode: "paused" | "normal" | "burst") => void;
}) {
  return (
    <section className="panel panel-strong rounded-[24px] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[var(--muted)]">
            Trading Operations
          </p>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {CONNECTION_LABEL[snapshot.connectionStatus]} ·{" "}
            {snapshot.framesPerSecond.toLocaleString()} ws frames/s ·{" "}
            {snapshot.messagesPerSecond.toLocaleString()} ws msg/s ·{" "}
            {snapshot.appliedUpdatesPerSecond.toLocaleString()} updates/s ·{" "}
            {snapshot.totalActiveOrders.toLocaleString()} active
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Total {snapshot.totalMessages.toLocaleString()} msg ·{" "}
            {snapshot.totalAppliedUpdates.toLocaleString()} updates
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Update/s by status: InFlight{" "}
            {snapshot.updatesByStatusPerSecond.InFlight.toLocaleString()} · Ack{" "}
            {snapshot.updatesByStatusPerSecond.Ack.toLocaleString()} · PartiallyFilled{" "}
            {snapshot.updatesByStatusPerSecond.PartiallyFilled.toLocaleString()} ·
            Filled {snapshot.updatesByStatusPerSecond.Filled.toLocaleString()} ·
            Canceled {snapshot.updatesByStatusPerSecond.Canceled.toLocaleString()} ·
            Rejected {snapshot.updatesByStatusPerSecond.Rejected.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Active by status: Ack{" "}
            {snapshot.activeOrdersByStatus.Ack.toLocaleString()} ·
            PartiallyFilled{" "}
            {snapshot.activeOrdersByStatus.PartiallyFilled.toLocaleString()}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--muted)]">
            Feed mode
          </p>
          <FeedModeToggle
            feedMode={snapshot.feedMode}
            onChange={onFeedModeChange}
            pendingFeedMode={pendingFeedMode}
          />
        </div>
      </div>
    </section>
  );
}
