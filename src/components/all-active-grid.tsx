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
import {
  formatPrice,
  formatSignedPoints,
  formatTimestamp,
  getRemainingSize,
} from "@/lib/format";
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

export function AllActiveGrid({ client }: { client: TradingClient }) {
  const apiRef = useRef<GridApi<Order> | null>(null);

  const columnDefs = useMemo<ColDef<Order>[]>(
    () => [
      { field: "fixture_id", headerName: "Fixture ID", width: 150, cellClass: "mono" },
      { field: "venue", headerName: "Venue",width: 120 },
      { field: "market_type", headerName: "Market", width: 120 },
      { field: "selection", headerName: "Selection", width: 100 },
      {
        field: "points",
        headerName: "Points",
        valueFormatter: ({ value }) => formatSignedPoints(value as number | null),
        width: 95,
      },
      { field: "side", headerName: "Side", width: 90 },
      {
        field: "status",
        headerName: "Status",
        cellRenderer: StatusCellRenderer,
        width: 150,
      },
      {
        field: "price",
        headerName: "Price",
        valueFormatter: ({ value }) => formatPrice(Number(value)),
        width: 90,
      },
      { field: "size", headerName: "Size", width: 90 },
      {
        headerName: "Remaining",
        valueGetter: ({ data }) => (data ? getRemainingSize(data) : 0),
        width: 110,
      },
      {
        field: "timestamp",
        headerName: "Updated",
        valueFormatter: ({ value }) => formatTimestamp(String(value)),
        minWidth: 130,
      },
      {
        field: "client_order_id",
        headerName: "Order ID",
        minWidth: 150,
        cellClass: "mono",
      },
    ],
    [],
  );

  useEffect(() => {
    apiRef.current?.setGridOption("rowData", client.getActiveOrders());

    return client.subscribeEvents((event) => {
      const api = apiRef.current;
      if (!api) {
        return;
      }

      if (event.kind === "reset") {
        api.setGridOption("rowData", client.getActiveOrders());
        return;
      }

      const { activeAdded, activeUpdated, activeRemoved } = event.batch;
      console.log("activeAdded", activeAdded);
      console.log("activeUpdated", activeUpdated);
      console.log("activeRemoved", activeRemoved);
      if (
        activeAdded.length === 0 &&
        activeUpdated.length === 0 &&
        activeRemoved.length === 0
      ) {
        return;
      }

      api.applyTransactionAsync({
        add: activeAdded,
        update: activeUpdated,
        remove: activeRemoved,
      });
    });
  }, [client]);

  const onGridReady = (event: GridReadyEvent<Order>) => {
    apiRef.current = event.api;
    event.api.setGridOption("rowData", client.getActiveOrders());
  };

  return (
    <div className="ag-theme-quartz h-full w-full overflow-hidden rounded-[22px]">
      <AgGridReact
        asyncTransactionWaitMillis={16}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        getRowId={({ data }) => data.client_order_id}
        onGridReady={onGridReady}
        rowHeight={32}
        rowSelection="single"
        suppressCellFocus
        animateRows={false}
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
