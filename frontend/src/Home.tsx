import { useCallback, useEffect, useState } from "react";
import BarChart, { type Bar } from "./BarChart";
import {
  fetchDashboard,
  fetchProposals,
  type Dashboard,
  type DashSession,
  type DashWeek,
  type Proposal,
  type Signal,
} from "./api";
import { dayDate, duration, num, parseDay, shortDate, weekday } from "./dates";
import { Deviation, sessionMeta, StatusMark } from "./Session";
import { useSync } from "./useSync";

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) =>
  Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / DAY_MS);

export default function Home() {
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchDashboard>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);

  const load = useCallback(async () => {
    fetchProposals().then((p) => setProposal(p[0] ?? null)).catch(() => {});
    try {
      setData(await fetchDashboard());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
    // A phone keeps the page open for days: refresh when the athlete comes back to it.
    const onShow = () => document.visibilityState === "visible" && load();
    window.addEventListener("j2h4all:plan-changed", load);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.removeEventListener("j2h4all:plan-changed", load);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [load]);

  if (!data)
    return failed ? (
      <div className="panel">
        <h1>Your dashboard didn't load</h1>
        <p>Your plan and training data are still saved. Check your connection, then try again.</p>
        <button onClick={load}>Try again</button>
      </div>
    ) : (
      <p className="quiet loading">Loading your dashboard…</p>
    );

  if (!data.race)
    return (
      <div className="panel">
        <h1>Set your race</h1>
        <p>The whole plan is built backwards from it. The countdown and your training appear here once it's set.</p>
        <a className="button" href="#setup">Set your race</a>
      </div>
    );

  return (
    <>
      <RaceHeader d={data} onSynced={load} stale={failed} />
      {proposal && (
        <a className="proposal-link" href="#plan">
          <span><strong>The coach proposes a change.</strong> {proposal.summary}</span>
          <span className="button">Review the change</span>
        </a>
      )}
      <div className="home">
        <div className="col">
          <Today d={data} />
          <Week d={data} />
        </div>
        <div className="col">
          <LongRuns d={data} />
          <WeeklyVolume d={data} />
          <LastRun d={data} />
        </div>
        <Signals d={data} />
      </div>
    </>
  );
}

function RaceHeader({ d, onSynced, stale }: { d: Dashboard; onSynced: () => void; stale: boolean }) {
  const r = d.race;
  const n = r.days_to_race;
  const when = r.date_window_start
    ? `between ${shortDate(r.date_window_start)} and ${shortDate(r.date)}, date not fixed`
    : `${dayDate(r.date)} ${r.date.slice(0, 4)}`;
  return (
    <header className="race-head">
      <div className="race-top">
        <div className="race-id">
          <h1>{r.name}</h1>
          <p className="race-meta">
            {[r.distance_km && `${r.distance_km} km`, r.elevation_gain_m && `${r.elevation_gain_m} m of climbing`, when,
              r.target_time && `target ${r.target_time}`].filter(Boolean).join(" · ")}
          </p>
          {r.aim && <p className="aim">Goal: {r.aim}</p>}
          {d.secondary_races.map((x) => (
            <p key={x.name + x.date} className="small quiet">
              {x.date <= r.date ? "Before it" : "After it"}: {x.name}{x.distance_km ? `, ${x.distance_km} km` : ""}, {dayDate(x.date)} ({x.days_to_race} days)
            </p>
          ))}
        </div>
        <p className="countdown">
          {n > 0 ? <><strong>{n}</strong> {n === 1 ? "day to go" : "days to go"}</>
            : n === 0 ? <strong>Today</strong> : <>Race was {shortDate(r.date)}</>}
        </p>
      </div>
      {d.phases.length > 0 && <Phases d={d} />}
      <SyncLine onSynced={onSynced} stale={stale} />
    </header>
  );
}

// The build as a track to race day: past phases full, the current one filling up, and a
// marker on today. The names sit under it on wide screens; the current phase is spelled out
// below it everywhere, which is also what a screen reader gets.
function Phases({ d }: { d: Dashboard }) {
  const start = d.phases[0].start_date;
  const total = Math.max(1, daysBetween(start, d.race.date));
  const at = Math.min(1, Math.max(0, daysBetween(start, d.today) / total));
  const i = d.phase_now;
  const now = i === null ? null : d.phases[i];
  const state = (k: number) => (k === i ? "now" : i !== null && k < i ? "past" : "");
  const grow = (k: number) => daysBetween(d.phases[k].start_date, d.phases[k].end_date) + 1;
  const filled = now ? Math.min(1, (daysBetween(now.start_date, d.today) + 1) / grow(i!)) : 0;
  return (
    <div className="phases-now">
      <div className="track" aria-hidden="true">
        {d.phases.map((p, k) => (
          <span key={p.name} className={state(k)} style={{ flexGrow: grow(k) }}>
            {k === i && <b style={{ width: `${filled * 100}%` }} />}
          </span>
        ))}
        <i className="runner" style={{ left: `${at * 100}%` }} />
      </div>
      <ol className="track-names" aria-hidden="true">
        {d.phases.map((p, k) => <li key={p.name} className={state(k)} style={{ flexGrow: grow(k) }}>{p.name}</li>)}
      </ol>
      {now && (
        <details className="phase-note">
          <summary>
            <span>Phase {i! + 1} of {d.phases.length}: <strong>{now.name}</strong></span>
            <span>until {shortDate(now.end_date)}, {now.weekly_km_low} to {now.weekly_km_high} km a week</span>
          </summary>
          <p>{now.focus}</p>
          {now.intensity_note && <p>{now.intensity_note}</p>}
        </details>
      )}
    </div>
  );
}

function SyncLine({ onSynced, stale }: { onSynced: () => void; stale: boolean }) {
  const { status, running, error, sync } = useSync(onSynced);
  const h = status?.staleness_hours;
  const age = h == null ? null : h < 1 ? "less than an hour ago" : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
  const old = h != null && h > 30; // it syncs daily, so past ~a day something is wrong
  return (
    <div className="sync-line">
      <span className={old || error || stale ? "watch-text" : "quiet"} role="status">
        {error ?? (stale ? "Couldn't refresh. Showing the last data loaded."
          : running ? "Syncing with Garmin…" : age ? `Garmin data from ${age}` : "")}
      </span>
      {status?.garmin_sync_enabled !== false && (
        <button className="text" onClick={sync} disabled={running || !status}>Sync Garmin</button>
      )}
    </div>
  );
}

function Today({ d }: { d: Dashboard }) {
  const training = d.today_sessions.filter((s) => s.type !== "rest");
  const rest = d.today_sessions.find((s) => s.type === "rest");
  const next = d.next_session;
  return (
    <section className="panel today" aria-labelledby="today-h">
      <h2 id="today-h">Today, {dayDate(d.today)}</h2>
      {training.map((s) => <SessionDetail key={s.id} s={s} />)}
      {training.length === 0 && (
        <p className="lead">{rest ? "Rest day." : "Nothing planned."} {rest && <span className="quiet">{rest.purpose}</span>}</p>
      )}
      {next && (
        <details className="next">
          <summary>
            <span className="quiet">Next, {dayDate(next.date)}</span>
            <strong>{next.title}</strong>
          </summary>
          <SessionDetail s={next} bare />
        </details>
      )}
      {d.constraints.map((c, i) => (
        <p key={i} className="constraint small">
          <strong>The coach is planning around: {c.kind}</strong>
          {c.since && ` since ${shortDate(c.since)}`}
          {c.until ? ` until ${shortDate(c.until)}` : ", no end date"}.{" "}
          {c.note} <a href="#notes">Tell the coach if this changed</a>
        </p>
      ))}
    </section>
  );
}

function SessionDetail({ s, bare }: { s: DashSession; bare?: boolean }) {
  return (
    <div className="session-detail">
      {!bare && (
        <p className="lead"><strong>{s.title}</strong> <StatusMark status={s.status} type={s.type} /></p>
      )}
      {sessionMeta(s) && <p className="meta">{sessionMeta(s)}</p>}
      <Deviation s={s} />
      <p>{s.purpose}</p>
      {s.fueling_note && <p className="fuel"><strong>Fuel</strong> {s.fueling_note}</p>}
    </div>
  );
}

const KIND: Record<string, string> = {
  long_run: "Long run", easy: "Easy run", recovery: "Recovery run", intervals: "Intervals",
  tempo: "Steady run", strength: "Gym", rest: "Rest", race: "Race",
};

// A day at a glance, for the strip: what the dot shows and what the label under it says.
function dayState(day: Dashboard["week_days"][number], today: string) {
  const shown = day.sessions.filter((s) => s.type !== "rest");
  const runs = shown.filter((s) => s.type !== "strength");
  const gym = shown.length > runs.length;
  const mins = runs.reduce((t, s) => t + (s.duration_min ?? 0), 0);
  if (day.run_km > 0) return { cls: "ran", label: num(day.run_km), says: `ran ${num(day.run_km)} km` };
  if (runs.length) {
    const what = `${KIND[runs[0].type] ?? runs[0].type}${mins ? `, ${duration(mins)}` : ""}${gym ? ", and gym" : ""}`;
    return day.date < today
      ? { cls: "missed", label: "", says: `${what}, not run` }
      : { cls: "planned", label: mins ? duration(mins) : "Run", says: what };
  }
  if (gym) return { cls: "none", label: "Gym", says: "gym" };
  return { cls: "none", label: "", says: day.sessions.length ? "rest" : day.date < today ? "no run" : "nothing planned" };
}

function Week({ d }: { d: Dashboard }) {
  const wk = d.weeks.find((w) => w.is_current);
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState(
    d.week_days.some((x) => x.date === d.today) ? d.today : d.week_days[0]?.date,
  );
  const day = d.week_days.find((x) => x.date === picked);
  const run = wk?.actual_km ?? 0;
  const toCome = wk?.to_come_km ?? 0;
  const shown = day ? day.sessions.filter((s) => s.type !== "rest") : [];
  return (
    <section className="panel" aria-labelledby="week-h">
      <h2 id="week-h">This week</h2>
      {wk && (
        <>
          <p className="figures">
            <span><strong>{num(run)} km</strong> run</span>
            <span><strong>{num(toCome)} km</strong> still to come</span>
          </p>
          {run + toCome > 0 && (
            <div className="week-bar" aria-hidden="true">
              {run > 0 && <b style={{ width: `${(run / (run + toCome)) * 100}%` }} />}
              {toCome > 0 && <i />}
            </div>
          )}
        </>
      )}
      <ol className="strip">
        {d.week_days.map((x) => {
          const st = dayState(x, d.today);
          return (
            <li key={x.date}>
              <button className={`${st.cls}${x.date === d.today ? " is-today" : ""}`}
                aria-pressed={x.date === picked} aria-label={`${dayDate(x.date)}: ${st.says}`}
                onClick={() => { setPicked(x.date); setOpen(null); }}>
                <span className="wd">{weekday(x.date).slice(0, 1)}</span>
                <span className="dn">{parseDay(x.date).getDate()}</span>
                <span className="pip" />
                <span className="pl">{st.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {day && (
        <div className="day-detail" aria-live="polite">
          <h3>{day.date === d.today ? `Today, ${dayDate(day.date)}` : dayDate(day.date)}</h3>
          {shown.map((s) => (
            <div key={s.id}>
              <button className="row-button" aria-expanded={open === String(s.id)}
                onClick={() => setOpen(open === String(s.id) ? null : String(s.id))}>
                <span>{KIND[s.type] ?? s.type}{s.optional && ", optional"}</span>
                <span className="quiet">{s.duration_min ? duration(s.duration_min) : ""}</span>
                <StatusMark status={s.status} type={s.type} />
              </button>
              {open === String(s.id) && <SessionDetail s={s} />}
            </div>
          ))}
          {/* A run with no session behind it still happened. */}
          {day.run_km > 0 && !shown.some((s) => s.actual_km) && (
            <p className="extra">Ran {num(day.run_km)} km{shown.length ? "" : ", not in the plan"}</p>
          )}
          {shown.length === 0 && day.run_km === 0 && (
            <p className="extra quiet">{day.sessions.length ? "Rest" : day.date < d.today ? "No run" : "Nothing planned"}</p>
          )}
        </div>
      )}
    </section>
  );
}

function LastRun({ d }: { d: Dashboard }) {
  const r = d.last_run;
  if (!r) return null;
  return (
    <section className="panel" aria-labelledby="last-h">
      <h2 id="last-h">Last run, {dayDate(r.date)}</h2>
      <p className="meta">
        {[`${num(r.distance_km)} km`, duration(r.duration_min), r.avg_hr && `${r.avg_hr} bpm average`,
          r.feels_c != null && `felt like ${Math.round(r.feels_c)}°C`].filter(Boolean).join(" · ")}
      </p>
      {r.planned_title && <p className="small quiet">Planned as: {r.planned_title}</p>}
      {r.read && <p>{r.read}</p>}
    </section>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <ul className="legend">
      {items.map(([cls, text]) => <li key={cls}><i className={cls} aria-hidden="true" />{text}</li>)}
    </ul>
  );
}

const km = (n: number | null | undefined, estimated = false) =>
  n == null ? "" : `${estimated ? "about " : ""}${num(n)}`;

function LongRuns({ d }: { d: Dashboard }) {
  if (d.long_runs.length === 0) return null;
  const longest = d.long_runs.reduce((a, b) => (b.planned_km > a.planned_km ? b : a));
  const next = d.long_runs.find((r) => r.date >= d.today && (r.status === "planned"));
  const race = d.race.distance_km;
  const bars: Bar[] = d.long_runs.map((r) => {
    const ran = r.actual_km;
    return {
      key: String(r.id), label: shortDate(r.date), name: dayDate(r.date),
      done: ran, ahead: ran == null ? r.planned_km : null, target: ran == null ? null : r.planned_km,
      cap: r === next || r === longest ? num(r.planned_km) : undefined,
      cells: [km(r.planned_km, r.estimated), ran == null ? "" : num(ran)],
      readout: (
        <>
          <strong>{dayDate(r.date)}: {km(r.planned_km, r.estimated)} km{r.duration_min ? ` in about ${duration(r.duration_min)}` : ""}</strong>{" "}
          <StatusMark status={r.status} type={r.type} />
          <span className="quiet">
            {ran != null ? ` You ran ${num(ran)} km. ` : " "}
            {r.second_day ? "The day after a long run, on tired legs." : r.title}
          </span>
        </>
      ),
    };
  });
  // A race several times the longest run (a 100-miler, a backyard) would squash every
  // training bar to a sliver, so there it stays in the sentence above the chart.
  const showRace = race != null && race <= longest.planned_km * 2.5;
  if (showRace) {
    bars.push({
      key: "race", label: "Race", name: `Race, ${dayDate(d.race.date)}`, ahead: race, race: true, cap: num(Math.round(race)),
      cells: [num(race), ""],
      readout: <><strong>{dayDate(d.race.date)}: {race} km</strong> <span className="quiet">{d.race.name}</span></>,
    });
  }
  const lastDraft = d.long_runs[d.long_runs.length - 1].date;
  const undrafted = d.weeks.some((w) => w.range_km && !w.is_race_week);
  return (
    <section className="panel" aria-labelledby="long-h">
      <h2 id="long-h">Long runs up to the race</h2>
      <p className="finding">
        The longest one planned so far is {num(longest.planned_km)} km on {shortDate(longest.date)}
        {race ? `, ${Math.round((longest.planned_km / race) * 100)}% of race distance` : ""}.
        {undrafted && ` The coach hasn't planned the long runs after ${shortDate(lastDraft)} yet.`}
      </p>
      <Legend items={[
        ...(d.long_runs.some((r) => r.actual_km != null) ? ([["done", "Run"], ["target", "What was planned"]] as [string, string][]) : []),
        ["ahead", "Planned"], ...(showRace ? ([["race", "Race"]] as [string, string][]) : []),
      ]} />
      <BarChart bars={bars} initial={String((next ?? d.long_runs[d.long_runs.length - 1]).id)} unit="km"
        label={showRace ? "Long runs and the race, in kilometres" : "Long runs, in kilometres"} columns={["Day", "Planned", "Run"]} />
    </section>
  );
}

// What the pick says about a week, including the jump from the week before: the ramp is
// what breaks legs, and a row of rising bars makes a 60% step look ordinary.
function weekTotal(w: DashWeek): number | null {
  if (w.is_current) return (w.actual_km ?? 0) + (w.to_come_km ?? 0);
  return w.actual_km ?? w.planned_km ?? null;
}

function WeeklyVolume({ d }: { d: Dashboard }) {
  const bars: Bar[] = d.weeks.map((w, i) => {
    const total = weekTotal(w);
    const before = i > 0 ? weekTotal(d.weeks[i - 1]) : null;
    const step = total != null && before != null && !w.is_race_week ? Math.round((total - before) * 10) / 10 : null;
    const phase = w.phase === null ? null : d.phases[w.phase].name;
    const past = w.actual_km != null && !w.is_current;
    return {
      key: w.week, label: shortDate(w.week), name: shortDate(w.week),
      done: w.actual_km, ahead: past ? null : w.is_current ? w.to_come_km : w.planned_km,
      target: past ? w.planned_km : null, range: w.range_km,
      cells: [
        w.actual_km == null ? "" : num(w.actual_km),
        w.range_km ? `${w.range_km[0]} to ${w.range_km[1]}` : km(w.is_current ? w.to_come_km : w.planned_km, w.estimated),
      ],
      readout: (
        <>
          <strong>
            Week of {shortDate(w.week)}:{" "}
            {w.range_km ? `${w.range_km[0]} to ${w.range_km[1]} km`
              : w.is_current ? `${num(w.actual_km ?? 0)} km run, ${num(w.to_come_km ?? 0)} km to come`
                : past ? `${num(w.actual_km ?? 0)} km run${w.planned_km != null ? ` of ${num(w.planned_km)} planned` : ""}`
                  : w.planned_km != null ? `${km(w.planned_km, w.estimated)} km planned` : "nothing planned"}
          </strong>
          <span className="quiet">
            {" "}{phase ? `${phase}. ` : ""}
            {w.range_km ? `The coach's range${w.is_race_week ? ", before the race itself" : ""}. Sessions aren't planned yet.`
              : step ? `${Math.abs(step)} km ${step > 0 ? "more" : "less"} than the week before.` : ""}
          </span>
        </>
      ),
    };
  });
  // The steepest planned step still ahead, next week onward.
  const ahead = d.weeks
    .map((w, i) => ({ w, total: weekTotal(w), before: i ? weekTotal(d.weeks[i - 1]) : null }))
    .filter((x) => x.w.actual_km == null && x.total != null && x.before != null && x.total > x.before!)
    .sort((a, b) => (b.total! - b.before!) - (a.total! - a.before!))[0];
  return (
    <section className="panel" aria-labelledby="vol-h">
      <h2 id="vol-h">Weekly running</h2>
      {ahead && (
        <p className="finding">
          The biggest step up ahead is the week of {shortDate(ahead.w.week)}: {num(ahead.before!)} km
          to {num(ahead.total!)} km.
        </p>
      )}
      <Legend items={[
        ["done", "Run"], ["ahead", "Planned"],
        ...(d.weeks.some((w) => !w.is_current && w.actual_km != null && w.planned_km != null)
          ? ([["target", "What was planned"]] as [string, string][]) : []),
        ...(d.weeks.some((w) => w.range_km) ? ([["range", "Coach's range"]] as [string, string][]) : []),
      ]} />
      <BarChart bars={bars} initial={d.weeks.find((w) => w.is_current)?.week ?? ""} unit="km"
        label="Kilometres per week" columns={["Week of", "Run", "Planned"]} />
      <p className="small quiet">Optional runs and the race itself aren't counted.</p>
    </section>
  );
}

function signalText(s: Signal): { name: string; value: string; text: string } {
  const on = s.as_of ? shortDate(s.as_of) : "";
  const before = s.previous != null ? `${num(s.previous)} in the four weeks before.` : "No earlier average yet.";
  switch (s.key) {
    case "durability":
      return {
        name: "Endurance on long runs", value: `${num(s.value)}%`,
        text: `Efficiency lost in the second half of your ${s.distance_km} km on ${on}. Under ${s.target}% means keep building.`,
      };
    case "easy_load":
      return {
        name: "Easy running", value: String(s.value),
        text: `Garmin's easy load for the past month (${on}). Its target is ${s.target_min} to ${s.target_max}.${
          s.direction === "under" ? " More easy kilometres will fix it." : s.direction === "over" ? " You're above it." : ""}`,
      };
    case "heat":
      return {
        name: "Heat acclimation", value: `${s.value}%`,
        text: `Garmin's reading on ${on}.${s.previous != null && s.previous !== s.value ? ` It was ${s.previous}% before.` : ""} Running outdoors in the heat raises it; the treadmill usually doesn't.`,
      };
    case "hrv":
      return { name: "Heart rate variability", value: `${s.value} ms`, text: `7-day average. ${before}` };
    case "resting_hr":
      return { name: "Resting heart rate", value: `${s.value} bpm`, text: `7-day average. ${before}` };
    case "sleep":
      return { name: "Sleep", value: duration(s.value * 60), text: `Nightly average over 7 days. Aim for ${s.target} hours or more.` };
  }
}

function Signals({ d }: { d: Dashboard }) {
  if (d.signals.length === 0) return null;
  const rank = { watch: 0, ok: 1 };
  const sorted = [...d.signals].sort((a, b) => (a.state ? rank[a.state] : 2) - (b.state ? rank[b.state] : 2));
  const watching = sorted.filter((s) => s.state === "watch").length;
  return (
    <section className="panel signals" aria-labelledby="sig-h">
      <h2 id="sig-h">What could hold you back</h2>
      <p className="finding">
        {watching === 0 ? "Nothing needs attention right now."
          : `${watching} of ${sorted.length} readings need attention.`}
      </p>
      <ul>
        {sorted.map((s) => {
          const t = signalText(s);
          return (
            <li key={s.key}>
              <div className="sig-head">
                <span>{t.name}</span>
                {s.state && <span className={`mark ${s.state === "ok" ? "good" : "watch"}`}>{s.state === "ok" ? "Fine" : "Watch"}</span>}
              </div>
              <strong className="sig-value">{t.value}</strong>
              <p className="small quiet">{t.text}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
