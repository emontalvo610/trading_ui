import clsx from "clsx";

import type { DashboardView } from "@/lib/store/dashboard-store";

const TABS: { id: DashboardView; label: string; description: string }[] = [
  {
    id: "fixture",
    label: "Fixture Orders",
    description: "Inspect the full order book history for the selected fixture.",
  },
  {
    id: "active",
    label: "All Active",
    description: "Resting exposure across every fixture and venue right now.",
  },
];

export function ViewTabs({
  view,
  onChange,
}: {
  view: DashboardView;
  onChange: (view: DashboardView) => void;
}) {
  return (
    <div className="flex flex-wrap gap-3">
      {TABS.map((tab) => {
        const isActive = view === tab.id;
        return (
          <button
            key={tab.id}
            className={clsx(
              "rounded-2xl border px-4 py-3 text-left transition",
              isActive
                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-[var(--line)] bg-white/45 hover:bg-white/70",
            )}
            onClick={() => onChange(tab.id)}
            type="button"
          >
            <p className="text-sm font-semibold text-[var(--ink)]">
              {tab.label}
            </p>
            <p className="mt-1 text-xs text-[var(--muted)]">{tab.description}</p>
          </button>
        );
      })}
    </div>
  );
}
