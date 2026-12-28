"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

// Keeps the sidebar usable when one dashboard page fails to load.
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Card role="alert" className="space-y-4 p-8 text-center">
      <h1 className="text-2xl font-semibold text-ink">This page could not be loaded.</h1>
      <p className="text-slate-600">Please try again. If it keeps happening, contact support.</p>
      {error.digest ? <p className="text-xs text-slate-400">Reference: {error.digest}</p> : null}
      <Button onClick={reset}>Try again</Button>
    </Card>
  );
}
