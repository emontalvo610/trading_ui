"use client";

import { useEffect, useMemo, useRef } from "react";

import type {
  ColDef,
  GridApi,
  ICellRendererParams,
  GridReadyEvent,
} from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";

import { ensureAgGridModules } from "@/lib/client/ag-grid";
import type { TradingClient } from "@/lib/client/trading-client";
import { formatPrice, formatSignedPoints, formatTimestamp } from "@/lib/format";
import type { Order } from "@/lib/types";

ensureAgGridModules();

const defaultColDef: ColDef<Order> = {
  sortable: true,
  resizable: true,
  filter: true,
  floatingFilter: true,
  suppressHeaderMenuButton: true,
  cellClass: "ag-cell-center-y",
  minWidth: 110,
};

export function FixtureOrdersGrid({
  client,
  fixtureId,
  isBurstMode,
}: {
  client: TradingClient;
  fixtureId: string;
  isBurstMode: boolean;
}) {
  const apiRef = useRef<GridApi<Order> | null>(null);

  const columnDefs = useMemo<ColDef<Order>[]>(
    () => [
      {
        field: "timestamp",
        headerName: "Timestamp",
        sort: "desc",
        valueFormatter: ({ value }) => formatTimestamp(String(value)),
        minWidth: 130,
      },
      {
        field: "status",
        headerName: "Status",
        cellRenderer: StatusCellRenderer,
        width: 150,
      },
      { field: "venue", headerName: "Venue", width: 120 },
      { field: "period", headerName: "Period", width: 110 },
      { field: "market_type", headerName: "Market", width: 120 },
      { field: "selection", headerName: "Selection", width: 110 },
      {
        field: "points",
        headerName: "Points",
        valueFormatter: ({ value }) => formatSignedPoints(value as number | null),
        width: 100,
      },
      { field: "side", headerName: "Side", width: 90 },
      {
        field: "price",
        headerName: "Price",
        valueFormatter: ({ value }) => formatPrice(Number(value)),
        width: 90,
      },
      { field: "size", headerName: "Size", width: 90 },
      {
        field: "fill_size",
        headerName: "Fill Size",
        valueFormatter: ({ value }) =>
          value == null ? "-" : String(value),
        width: 110,
      },
      {
        field: "fill_price",
        headerName: "Fill Price",
        valueFormatter: ({ value }) =>
          value == null ? "-" : formatPrice(Number(value)),
        width: 110,
      },
      {
        field: "client_order_id",
        headerName: "Order ID",
        width: 150,
        cellClass: "mono",
      },
    ],
    [],
  );

  useEffect(() => {
    apiRef.current?.setGridOption("rowData", client.getFixtureOrders(fixtureId));

    return client.subscribeEvents((event) => {
      const api = apiRef.current;
      if (!api) {
        return;
      }

      if (event.kind === "reset") {
        api.setGridOption("rowData", client.getFixtureOrders(fixtureId));
        return;
      }

      if (!event.batch.changedFixtureIds.has(fixtureId)) {
        return;
      }

      const added = event.batch.addedOrders.filter(
        (order) => order.fixture_id === fixtureId,
      );
      const updated = event.batch.updatedOrders.filter(
        (order) => order.fixture_id === fixtureId,
      );
      const removed = event.batch.removedOrders.filter(
        (order) => order.fixture_id === fixtureId,
      );

      if (added.length === 0 && updated.length === 0 && removed.length === 0) {
        return;
      }

      api.applyTransactionAsync({
        add: added,
        update: updated,
        remove: removed,
      });
    });
  }, [client, fixtureId]);

  const onGridReady = (event: GridReadyEvent<Order>) => {
    apiRef.current = event.api;
    event.api.setGridOption("rowData", client.getFixtureOrders(fixtureId));
  };

  return (
    <div className="ag-theme-quartz h-full w-full overflow-hidden rounded-[22px]">
      <AgGridReact
        animateRows={!isBurstMode}
        asyncTransactionWaitMillis={16}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        getRowId={({ data }) => data.client_order_id}
        onGridReady={onGridReady}
        rowHeight={32}
        rowSelection="single"
        suppressCellFocus
        theme="legacy"
      />
    </div>
  );
}

function StatusCellRenderer({ value }: ICellRendererParams<Order, string>) {
  return (
    <span className={`status-cell status-${value}`}>
      {value ?? "Unknown"}
    </span>
  );
}
