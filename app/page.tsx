import { Suspense } from "react";

import {
  DashboardBootstrap,
  DashboardBootstrapFallback,
} from "@/components/dashboard-bootstrap";

export default function HomePage() {
  return (
    <Suspense fallback={<DashboardBootstrapFallback />}>
      <DashboardBootstrap />
    </Suspense>
  );
}
