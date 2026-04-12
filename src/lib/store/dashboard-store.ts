import { create } from "zustand";

export type DashboardView = "fixture" | "active";

interface DashboardState {
  selectedFixtureId: string;
  view: DashboardView;
  pendingFixtureId: string | null;
  commandError: string | null;
  initialize: (payload: {
    selectedFixtureId: string;
    view: DashboardView;
  }) => void;
  selectFixture: (fixtureId: string) => void;
  setView: (view: DashboardView) => void;
  setPendingFixtureId: (fixtureId: string | null) => void;
  setCommandError: (message: string | null) => void;
}

export const useDashboardStore = create<DashboardState>((set) => ({
  selectedFixtureId: "",
  view: "active",
  pendingFixtureId: null,
  commandError: null,
  initialize: ({ selectedFixtureId, view }) =>
    set((state) => ({
      ...state,
      selectedFixtureId,
      view,
    })),
  selectFixture: (selectedFixtureId) =>
    set((state) => ({
      ...state,
      selectedFixtureId,
      commandError: null,
    })),
  setView: (view) =>
    set((state) => ({
      ...state,
      view,
    })),
  setPendingFixtureId: (pendingFixtureId) =>
    set((state) => ({
      ...state,
      pendingFixtureId,
    })),
  setCommandError: (commandError) =>
    set((state) => ({
      ...state,
      commandError,
    })),
}));
