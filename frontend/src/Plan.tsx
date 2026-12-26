import { useEffect, useState } from "react";
import {
  approveProposal,
  draftPlan,
  fetchPlan,
  fetchProposals,
  rejectProposal,
  reviseProposal,
  type Phase,
  type PlanView,
  type Proposal,
  type SessionStatus,
} from "./api";
import { dayDate, isoDay, shortDate, weekStart } from "./dates";
import { Deviation, sessionMeta, StatusMark } from "./Session";

type SessionRow = {
  date: string;
  type: string;
  title: string;
  purpose: string;
  fueling_note: string | null;
  duration_min: number | null;
  distance_km: number | null;
  target_zone: string | null;
  target_pace: string | null;
  status?: SessionStatus;
  deviation?: string | null;
  deviation_reason?: string | null;
};

function groupByWeek<T extends { date: string }>(sessions: T[]): { week: string; items: T[] }[] {
  const groups: { week: string; items: T[] }[] = [];
  const idx: Record<string, number> = {};
  for (const s of sessions) {
    const w = weekStart(s.date);
    if (idx[w] === undefined) {
      idx[w] = groups.length;
      groups.push({ week: w, items: [] });
    }
    groups[idx[w]].items.push(s);
  }
  return groups;
}

export default function PlanPanel() {
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = async () => {
    setLoadFailed(false);
    // Distinguish a load FAILURE from a genuinely-empty plan: swallowing the error
    // into null would render the "No plan yet — Draft my plan" CTA over an existing
    // plan and invite a needless ~1-min redraft that supersedes it on approval.
    try {
      setPlan(await fetchPlan());
    } catch {
      setPlan(null);
      setLoadFailed(true);
    }
    const pend = await fetchProposals().catch(() => []);
    // Show any pending proposal — the onboarding draft, or a weekly-review /
    // red-flag change. Onboarding drafts take priority if several exist.
    setProposal(pend.find((p) => p.kind === "onboarding_draft") ?? pend[0] ?? null);
  };
  useEffect(() => {
    load();
  }, []);

  const onDraft = async () => {
    setBusy(true);
    setError(null);
    try {
      setProposal(await draftPlan());
    } catch (e) {
      setError(String(e).replace("Error: ", ""));
    } finally {
      setBusy(false);
    }
  };

  const onApprove = async () => {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    try {
      const { plan: next, applied } = await approveProposal(proposal.id);
      setPlan(next);
      setProposal(null);
      // Approval pushed to calendar/Garmin — tell the (already-mounted) Calendar panel
      // to refresh its "last push" / unsynced state instead of showing stale values.
      window.dispatchEvent(new Event("j2h4all:plan-changed"));
      // The plan is saved either way, but a failed calendar/Garmin push must be
      // visible (degrade loudly) — the Telegram card shows this; the web didn't.
      const issues: string[] = [];
      if (applied?.calendar?.error) issues.push(`calendar sync failed (${applied.calendar.error})`);
      if (applied?.garmin_workouts?.error)
        issues.push(`Garmin workout push failed (${applied.garmin_workouts.error})`);
      if (issues.length)
        setError(`Plan saved, but ${issues.join(" and ")} — use "Push plan" in Settings to retry.`);
    } catch (e) {
      setError(String(e).replace("Error: ", ""));
    } finally {
      setBusy(false);
    }
  };

  const onReject = async () => {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    try {
      await rejectProposal(proposal.id);
      setProposal(null);
    } catch (e) {
      // Already resolved elsewhere (409) or transient — surface it and refresh so the
      // card reflects reality instead of throwing an unhandled rejection silently.
      setError(String(e).replace("Error: ", ""));
      await load();
    } finally {
      setBusy(false);
    }
  };

  // Correct the draft in conversation (PRD §11/§14): redraft per free-text feedback.
  const onRevise = async (instruction: string) => {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    try {
      setProposal(await reviseProposal(proposal.id, instruction));
    } catch (e) {
      setError(String(e).replace("Error: ", ""));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="plan">
      {error && <p className="err">{error}</p>}

      {/* Load failed → don't masquerade as an empty plan; offer a retry. */}
      {loadFailed && (
        <div className="panel review">
          <p className="err">
            Couldn't load your plan just now — it's still saved. Check your connection and try again.
          </p>
          <button disabled={busy} onClick={load}>
            Retry
          </button>
        </div>
      )}

      {/* No plan yet + no pending draft → offer to generate (only when the load succeeded) */}
      {!loadFailed && !plan?.macro_plan && !proposal && (
        <div className="panel review">
          <p className="muted">
            No plan yet. The coach can draft a full periodized plan to race day from your Garmin history
            and context — you review and approve before anything is saved.
          </p>
          <button disabled={busy} onClick={onDraft}>
            {busy ? "Drafting, about a minute…" : "Draft my plan"}
          </button>
        </div>
      )}

      {/* Pending proposal → review + approve/edit/reject (PRD §11) */}
      {proposal && (
        <ProposalReview
          proposal={proposal}
          busy={busy}
          onApprove={onApprove}
          onReject={onReject}
          onRevise={onRevise}
        />
      )}

      {/* Active plan */}
      {plan?.macro_plan && !proposal && <ActivePlan plan={plan} onRedraft={onDraft} busy={busy} />}
    </div>
  );
}

function ProposalReview({
  proposal,
  busy,
  onApprove,
  onReject,
  onRevise,
}: {
  proposal: Proposal;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
  onRevise: (instruction: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [instruction, setInstruction] = useState("");
  const mp = proposal.payload.macro_plan;
  const phases = mp?.phases ?? [];
  const sessions = proposal.payload.sessions ?? [];
  const changeNote = proposal.payload.change_note;
  const originLabel =
    proposal.origin === "weekly_review" ? "Weekly review" :
    proposal.origin === "red_flag" ? "Red flag" : "Draft";

  const submitRevision = () => {
    const text = instruction.trim();
    if (!text) return;
    onRevise(text);
    setInstruction("");
    setEditing(false);
  };

  return (
    <div className="panel review">
      <p className="muted">
        <strong>{originLabel}.</strong> Nothing is saved until you approve.
      </p>
      <p>{proposal.summary}</p>
      {mp?.b_race_approach && (
        <p className="ff">
          <strong>B-race:</strong> {mp.b_race_approach}
        </p>
      )}
      {phases.length > 0 && <PhaseList phases={phases} />}
      {mp && phases.length === 0 && (
        <p className="err">
          This draft came back without its phase breakdown (malformed model output) — reject it and
          draft again.
        </p>
      )}
      {changeNote && (
        <p className="ff">
          <strong>What changed:</strong> {changeNote}
        </p>
      )}
      <h3>{mp ? `First ${sessions.length} days` : `${sessions.length} sessions`}</h3>
      <SessionList sessions={sessions} today={isoDay(new Date())} />

      {editing && (
        <div className="revise">
          <textarea
            aria-label="What the coach should change"
            placeholder="Tell the coach what to change, e.g. 'move the long run to Sunday and keep it easier'"
            value={instruction}
            disabled={busy}
            onChange={(e) => setInstruction(e.target.value)}
            rows={2}
          />
          <div className="row">
            <button disabled={busy || !instruction.trim()} onClick={submitRevision}>
              {busy ? "Redrafting…" : "Redraft"}
            </button>
            <button className="secondary" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {!editing && (
        <div className="row">
          <button disabled={busy} onClick={onApprove}>
            Approve &amp; save
          </button>
          <button className="secondary" disabled={busy} onClick={() => setEditing(true)}>
            Suggest a change
          </button>
          <button className="secondary" disabled={busy} onClick={onReject}>
            Reject
          </button>
        </div>
      )}
    </div>
  );
}

function ActivePlan({ plan, onRedraft, busy }: { plan: PlanView; onRedraft: () => void; busy: boolean }) {
  const [asking, setAsking] = useState(false);
  const mp = plan.macro_plan!;
  return (
    <div className="plan-grid">
      <section className="panel" aria-labelledby="sessions-h">
        <h2 id="sessions-h">Next 30 days</h2>
        <SessionList sessions={plan.upcoming_sessions} today={isoDay(new Date())} />
      </section>
      <section className="panel" aria-labelledby="phases-h">
        <h2 id="phases-h">Phases to race day</h2>
        <PhaseList phases={mp.phases ?? []} />
        <details className="why">
          <summary>Why the coach built it this way</summary>
          <p>{mp.rationale}</p>
        </details>
        <div className="redraft">
          {asking ? (
            <>
              <p>The coach writes a new plan from scratch, which takes about a minute. Your current plan stays until you approve the new one.</p>
              <div className="row">
                <button disabled={busy} onClick={onRedraft}>{busy ? "Drafting…" : "Draft a new plan"}</button>
                <button className="secondary" disabled={busy} onClick={() => setAsking(false)}>Keep this plan</button>
              </div>
            </>
          ) : (
            <button className="secondary" onClick={() => setAsking(true)}>Draft a new plan</button>
          )}
        </div>
      </section>
    </div>
  );
}

function PhaseList({ phases }: { phases: Phase[] }) {
  const today = isoDay(new Date());
  return (
    <ol className="phases">
      {phases.map((p, i) => (
        <li key={i} className={p.start_date <= today && today <= p.end_date ? "now" : ""}>
          <div className="phase-h">
            <strong>{p.name}</strong>
            <span className="quiet small">
              {shortDate(p.start_date)} to {shortDate(p.end_date)} · {p.weekly_km_low} to {p.weekly_km_high} km a week
            </span>
          </div>
          <p className="small">{p.focus}</p>
          {p.intensity_note && (
            <details>
              <summary className="small">How to run this phase</summary>
              <p className="small">{p.intensity_note}</p>
            </details>
          )}
        </li>
      ))}
    </ol>
  );
}

function SessionList({ sessions, today }: { sessions: SessionRow[]; today?: string }) {
  return (
    <div className="sessions">
      {groupByWeek(sessions).map((g) => (
        <div className="week" key={g.week}>
          <h3>Week of {shortDate(g.week)}</h3>
          {g.items.map((s, i) => (
            <details key={i} className={`session t-${s.type}${s.type === "rest" ? " rest" : ""}${s.date === today ? " is-today" : ""}`}>
              <summary>
                <span className="sdate">{s.date === today ? "Today" : dayDate(s.date)}</span>
                <span className="stitle">{s.title}</span>
                <StatusMark status={s.status} type={s.type} />
              </summary>
              {sessionMeta(s) && <p className="meta">{sessionMeta(s)}</p>}
              <Deviation s={s} />
              <p>{s.purpose}</p>
              {s.fueling_note && <p className="fuel"><strong>Fuel</strong> {s.fueling_note}</p>}
            </details>
          ))}
        </div>
      ))}
    </div>
  );
}
