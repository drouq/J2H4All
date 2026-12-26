import { useCallback, useEffect, useState } from "react";
import { fetchSyncStatus, startSync, type SyncStatus } from "./api";

/** Garmin sync state, polled while a sync runs. `onDone` fires when one finishes. */
export function useSync(onDone?: () => void) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await fetchSyncStatus());
      setError(null);
    } catch {
      setError("Couldn't check the Garmin sync.");
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const running = status?.running ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(async () => {
      const next = await fetchSyncStatus().catch(() => null);
      if (!next) return;
      setStatus(next);
      if (!next.running) onDone?.();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [running, onDone]);

  const sync = async () => {
    try {
      await startSync("incremental");
      // The sync starts on a thread: show it at once instead of racing its first row.
      setStatus((s) => (s ? { ...s, running: true } : s));
      setError(null);
    } catch {
      setError("The Garmin sync didn't start. Try again.");
    }
  };

  return { status, running, error, sync };
}
