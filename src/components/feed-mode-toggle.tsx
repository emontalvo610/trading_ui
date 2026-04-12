import clsx from "clsx";

import type { FeedMode } from "@/lib/types";

const MODES: FeedMode[] = ["paused", "normal", "burst"];

export function FeedModeToggle({
  feedMode,
  pendingFeedMode,
  onChange,
}: {
  feedMode: FeedMode;
  pendingFeedMode: FeedMode | null;
  onChange: (feedMode: FeedMode) => void;
}) {
  return (
    <div className="inline-flex rounded-full border border-[var(--line)] bg-white/50 p-1">
      {MODES.map((mode) => {
        const isActive = mode === feedMode;
        const isPending = pendingFeedMode === mode;

        return (
          <button
            key={mode}
            className={clsx(
              "rounded-full px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] transition",
              isActive
                ? "bg-[var(--ink)] text-white"
                : "text-[var(--muted)] hover:bg-white/70",
              isPending && "opacity-60",
            )}
            disabled={isPending}
            onClick={() => onChange(mode)}
            type="button"
          >
            {mode}
          </button>
        );
      })}
    </div>
  );
}
