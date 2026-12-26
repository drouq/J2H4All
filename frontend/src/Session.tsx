import type { SessionStatus } from "./api";
import { duration, num } from "./dates";

type Meta = {
  duration_min: number | null;
  distance_km: number | null;
  target_zone: string | null;
  target_pace: string | null;
};

// Matches the training calendar. `missed` says so in words but isn't a cross: a missed
// session can still be run and turn into "Done" (backend coach/completion.py).
const STATUS: Record<SessionStatus, { text: string; tone: string } | null> = {
  planned: null,
  done: { text: "Done", tone: "good" },
  partial: { text: "Off plan", tone: "watch" },
  missed: { text: "Not done yet", tone: "watch" },
  abandoned: { text: "Not done", tone: "quiet" },
};

export function StatusMark({ status, type }: { status?: SessionStatus; type?: string }) {
  const s = status && type !== "rest" ? STATUS[status] : null;
  return s ? <span className={`mark ${s.tone}`}>{s.text}</span> : null;
}

export function sessionMeta(s: Meta): string {
  return [
    s.duration_min ? duration(s.duration_min) : null,
    s.distance_km ? `${num(s.distance_km)} km` : null,
    s.target_zone,
    s.target_pace,
  ].filter(Boolean).join(" · ");
}

export function Deviation({ s }: { s: { status?: SessionStatus; deviation?: string | null; deviation_reason?: string | null } }) {
  if (s.status !== "partial" || !s.deviation) return null;
  return (
    <p className="small watch-text">
      {s.deviation}. {s.deviation_reason ? `Your reason: ${s.deviation_reason}` : "No reason logged yet."}
    </p>
  );
}
