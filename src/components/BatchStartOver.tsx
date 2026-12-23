"use client";

import { Button } from "@/components/ui/button";
import type { BatchStartOver as StartOverState } from "@/hooks/useMultichainBatch";
import { formatShortDateTime } from "@/lib/date";
import { formatWalletError } from "@/lib/utils";
import { useEffect, useState } from "react";

/**
 * Drops a saved batch with no payment, wallet send or Safe proposal unresolved, so its form
 * opens again. Signatures that were never paid for do not hold it.
 * Until an unpaid quote for raw calls expires it says when. `startOver` decides again under the
 * batch lock.
 */
export function BatchStartOver({
  saved,
  startOver,
  hidden,
  onDone,
}: {
  saved?: { id: string; completed: number; total: number; startOver?: StartOverState };
  startOver: (id: string) => Promise<void>;
  hidden?: boolean;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = saved?.startOver ?? null;
  const until = state && state !== "ready" ? state.until : null;
  // A form left open offers the button as soon as its quote expires.
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (until === null) return;
    const timer = setTimeout(() => setExpired(until), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  if (!saved || !state || hidden) return null;
  if (until !== null && expired !== until)
    return (
      <p className="mt-2 text-xs text-zinc-600">
        You can start over after {formatShortDateTime(until)}, when the quote expires.
      </p>
    );
  return (
    <div className="mt-2 space-y-2">
      {saved.completed ? (
        <p className="text-xs text-zinc-600">
          {saved.completed} of {saved.total} steps went through and stay as they are.
        </p>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await startOver(saved.id);
            onDone();
          } catch (cause) {
            setError(formatWalletError(cause) || "Could not start over.");
          } finally {
            setBusy(false);
          }
        }}
      >
        Start over
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
