import { useEffect, useState } from "react";
import BackupPanel from "./Backup";
import CalendarPanel from "./Calendar";
import { fetchSetup, pingHeartbeat, type Me, type SetupStatus } from "./api";
import { useSync } from "./useSync";

function GarminPanel() {
  const { status, running, error, sync } = useSync();
  const last = status?.last_run;
  const off = status?.garmin_sync_enabled === false;
  return (
    <div className="panel">
      <h2>Garmin sync</h2>
      {error && <p className="err">{error}</p>}
      {status && (
        <p className="quiet">
          {running ? "Syncing…"
            : off ? "Garmin sync is turned off (GARMIN_SYNC_ENABLED=false), so no new data arrives."
              : status.last_success_at ? `Last synced ${new Date(status.last_success_at).toLocaleString()}.`
                : "Not synced yet."}
        </p>
      )}
      {!running && last?.status === "failure" && (
        <p className="err">The last sync failed{last.detail ? `: ${last.detail.split("\n")[0]}` : "."}</p>
      )}
      <button onClick={sync} disabled={off || running || !status}>Sync Garmin</button>
    </div>
  );
}

function SetupLink() {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  useEffect(() => {
    fetchSetup().then(setStatus).catch(() => {});
  }, []);
  const left = status?.steps.filter((s) => !s.done).length ?? 0;
  return (
    <div className="panel">
      <h2>Setup</h2>
      <p className="quiet">
        {left > 0 ? `${left} ${left === 1 ? "step" : "steps"} left. ` : ""}
        Change your race, Garmin token or Telegram link here.
      </p>
      <a className="button secondary" href="#setup">Open setup</a>
    </div>
  );
}

function AccountPanel({ me }: { me: Me }) {
  const [db, setDb] = useState<"checking" | "ok" | "failed">("checking");
  useEffect(() => {
    pingHeartbeat().then(() => setDb("ok")).catch(() => setDb("failed"));
  }, []);
  return (
    <div className="panel">
      <h2>Account</h2>
      <p>Signed in as {me.email}</p>
      <p className={db === "failed" ? "err" : "quiet"}>
        {db === "checking" ? "Checking the database…" : db === "ok" ? "The server and database are working." : "The database didn't answer."}
      </p>
      <a className="button secondary" href="/auth/logout">Sign out</a>
    </div>
  );
}

export default function Settings({ me }: { me: Me }) {
  return (
    <div className="two-up">
      <GarminPanel />
      <CalendarPanel />
      <BackupPanel />
      <SetupLink />
      <AccountPanel me={me} />
    </div>
  );
}
