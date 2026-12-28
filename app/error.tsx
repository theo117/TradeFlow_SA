"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="grid min-h-screen place-items-center bg-hero-grid px-4">
      <div role="alert" className="max-w-md space-y-4 rounded-[2rem] bg-white p-10 text-center shadow-panel">
        <h1 className="text-3xl font-semibold text-ink">Something went wrong.</h1>
        <p className="text-slate-600">
          The page could not be loaded. Please try again in a moment.
        </p>
        {error.digest ? <p className="text-xs text-slate-400">Reference: {error.digest}</p> : null}
        <Button onClick={reset}>Try again</Button>
      </div>
    </div>
  );
}
