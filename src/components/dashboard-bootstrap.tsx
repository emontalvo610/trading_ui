"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

import { resolveInitialFixtureId } from "@/lib/bootstrap";
import type {
  ActiveOrdersResponse,
  EventsResponse,
} from "@/lib/types";
import { DashboardShell } from "./dashboard-shell";

type BootstrapState =
  | {
      status: "loading";
      events: null;
      activeOrders: null;
      error: null;
    }
  | {
      status: "ready";
      events: EventsResponse;
      activeOrders: ActiveOrdersResponse;
      error: null;
    }
  | {
      status: "error";
      events: null;
      activeOrders: null;
      error: string;
    };

export function DashboardBootstrap() {
  const searchParams = useSearchParams();
  const initialParamsRef = useRef<{
    fixtureParam: string | null;
    viewParam: string | null;
  } | null>(null);
  const [bootstrapState, setBootstrapState] = useState<BootstrapState>({
    status: "loading",
    events: null,
    activeOrders: null,
    error: null,
  });
  const [attempt, setAttempt] = useState(0);

  if (!initialParamsRef.current) {
    initialParamsRef.current = {
      fixtureParam: searchParams.get("fixture"),
      viewParam: searchParams.get("view"),
    };
  }

  useEffect(() => {
    const controller = new AbortController();

    const loadSnapshot = async () => {
      setBootstrapState({
        status: "loading",
        events: null,
        activeOrders: null,
        error: null,
      });

      try {
        const [eventsResponse, activeOrdersResponse] = await Promise.all([
          fetch("/api/events?scope=all", {
            cache: "no-store",
            signal: controller.signal,
          }),
          fetch("/api/orders?active=true", {
            cache: "no-store",
            signal: controller.signal,
          }),
        ]);

        if (!eventsResponse.ok) {
          throw new Error("Failed to load events.");
        }
        if (!activeOrdersResponse.ok) {
          throw new Error("Failed to load active orders.");
        }

        const events = (await eventsResponse.json()) as EventsResponse;
        const activeOrders = (await activeOrdersResponse.json()) as ActiveOrdersResponse;
        setBootstrapState({
          status: "ready",
          events,
          activeOrders,
          error: null,
        });
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        setBootstrapState({
          status: "error",
          events: null,
          activeOrders: null,
          error:
            error instanceof Error
              ? error.message
              : "Failed to load bootstrap snapshot.",
        });
      }
    };

    void loadSnapshot();

    return () => {
      controller.abort();
    };
  }, [attempt]);

  if (bootstrapState.status === "loading") {
    return <DashboardBootstrapFallback />;
  }

  if (bootstrapState.status === "error") {
    return (
      <main className="app-shell">
        <div className="panel panel-strong mx-auto flex min-h-[calc(100vh-40px)] max-w-3xl flex-col items-start justify-center rounded-[32px] px-8 py-10">
          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[var(--muted)]">
            Bootstrap Error
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-[var(--ink)]">
            The trading snapshot did not load.
          </h1>
          <p className="mt-3 max-w-xl text-sm text-[var(--muted)]">
            {bootstrapState.error}
          </p>
          <button
            className="mt-6 rounded-full bg-[var(--ink)] px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-90"
            onClick={() => setAttempt((current) => current + 1)}
            type="button"
          >
            Retry bootstrap fetch
          </button>
        </div>
      </main>
    );
  }

  const initialSelectedFixtureId = resolveInitialFixtureId(
    bootstrapState.events,
    initialParamsRef.current?.fixtureParam ?? null,
  );
  const initialView =
    initialParamsRef.current?.viewParam === "fixture" ? "fixture" : "active";

  return (
    <DashboardShell
      initialEvents={bootstrapState.events}
      initialActiveOrders={bootstrapState.activeOrders}
      initialSelectedFixtureId={initialSelectedFixtureId}
      initialView={initialView}
    />
  );
}

export function DashboardBootstrapFallback() {
  return (
    <main className="app-shell">
      <div className="grid min-h-[calc(100vh-40px)] gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <aside className="panel rounded-[28px] p-4">
          <div className="h-10 w-36 rounded-full bg-white/55" />
          <div className="mt-4 h-12 rounded-2xl bg-white/45" />
          <div className="mt-4 space-y-3">
            <div className="h-20 rounded-2xl bg-white/40" />
            <div className="h-20 rounded-2xl bg-white/40" />
            <div className="h-20 rounded-2xl bg-white/40" />
          </div>
        </aside>

        <section className="flex min-h-0 flex-col gap-4">
          <section className="panel panel-strong rounded-[28px] p-5">
            <div className="h-5 w-28 rounded-full bg-white/55" />
            <div className="mt-3 h-10 w-80 rounded-2xl bg-white/50" />
            <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              <div className="h-20 rounded-2xl bg-white/45" />
              <div className="h-20 rounded-2xl bg-white/45" />
              <div className="h-20 rounded-2xl bg-white/45" />
              <div className="h-20 rounded-2xl bg-white/45" />
              <div className="h-20 rounded-2xl bg-white/45" />
            </div>
          </section>

          <section className="panel rounded-[28px] p-5">
            <div className="h-5 w-36 rounded-full bg-white/55" />
            <div className="mt-3 h-9 w-72 rounded-2xl bg-white/50" />
            <div className="mt-5 grid gap-3 md:grid-cols-3">
              <div className="h-18 rounded-2xl bg-white/45" />
              <div className="h-18 rounded-2xl bg-white/45" />
              <div className="h-18 rounded-2xl bg-white/45" />
            </div>
          </section>

          <section className="panel flex min-h-[78vh] flex-1 flex-col rounded-[28px] p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="h-5 w-24 rounded-full bg-white/55" />
                <div className="mt-3 h-9 w-72 rounded-2xl bg-white/50" />
              </div>
              <div className="h-18 w-80 rounded-2xl bg-white/45" />
            </div>

            <div className="mt-4 flex min-h-[520px] items-center justify-center rounded-[22px] border border-dashed border-[var(--line)] bg-white/40 text-sm text-[var(--muted)]">
              Loading live trading snapshot
            </div>
          </section>
        </section>
      </div>
    </main>
  );
}
