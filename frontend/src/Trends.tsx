import { useEffect, useState, type KeyboardEvent } from "react";
import BarChart, { useWidth, type Bar } from "./BarChart";
import { fetchTrends, type LoadBand, type Trends } from "./api";
import { duration, num, shortDate } from "./dates";

const H = 120;
const PAD = 10;
const LEFT = 34;

type Point = { date: string; value: number };

function points(dates: string[], values: (number | null)[]): Point[] {
  return dates.flatMap((date, i) => (values[i] == null ? [] : [{ date, value: values[i]! }]));
}

const time = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/** One measure over time, placed by date so gaps in the data look like gaps. The picked
 * reading (the latest, until you move) is written out above the line. */
function LineChart({ title, help, data, unit, line }: {
  title: string; help?: string; data: Point[]; unit: string; line?: { at: number; name: string };
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [pick, setPick] = useState<number | null>(null);
  if (data.length < 2)
    return (
      <section className="panel trend">
        <h2>{title}</h2>
        <p className="quiet">Not enough readings yet.</p>
      </section>
    );
  const at = Math.min(pick ?? data.length - 1, data.length - 1);
  const vals = data.map((p) => p.value).concat(line ? [line.at] : []);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const t0 = time(data[0].date);
  const t1 = time(data[data.length - 1].date);
  // "13 Jul to 6 Dec" reads as five months when it is seventeen.
  const long = t1 - t0 > 300 * 86_400_000;
  const when = (iso: string) => (long ? `${shortDate(iso)} ${iso.slice(0, 4)}` : shortDate(iso));
  const x = (p: Point) => LEFT + ((time(p.date) - t0) / (t1 - t0 || 1)) * (width - LEFT - PAD);
  const y = (v: number) => H - PAD - ((v - min) / (max - min || 1)) * (H - 2 * PAD);
  const nearest = (clientX: number, box: DOMRect) => {
    const px = clientX - box.left;
    let best = 0;
    data.forEach((p, i) => {
      if (Math.abs(x(p) - px) < Math.abs(x(data[best]) - px)) best = i;
    });
    setPick(best);
  };
  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: data.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setPick(Math.min(data.length - 1, Math.max(0, to)));
  };
  return (
    <section className="panel trend">
      <h2>{title}</h2>
      <p className="trend-now" aria-live="polite">
        <strong>{num(data[at].value)}{unit}</strong> <span className="quiet">on {when(data[at].date)}</span>
      </p>
      {help && <p className="small quiet">{help}</p>}
      <div ref={ref} className="plot" tabIndex={0} role="group" onKeyDown={onKey}
        aria-label={`${title}. Use the left and right arrow keys to read each point.`}>
        {width > 0 && (
          <svg width={width} height={H} aria-hidden="true"
            onPointerMove={(e) => nearest(e.clientX, e.currentTarget.getBoundingClientRect())}
            onPointerDown={(e) => nearest(e.clientX, e.currentTarget.getBoundingClientRect())}
            onPointerLeave={(e) => e.pointerType === "mouse" && setPick(null)}>
            {[min, max].map((v, i) => (
              <g key={i}>
                <line className="grid" x1={LEFT} x2={width} y1={y(v)} y2={y(v)} />
                <text className="tick" x={LEFT - 6} y={y(v) + 4} textAnchor="end">{num(v)}</text>
              </g>
            ))}
            {line && <line className="threshold" x1={LEFT} x2={width} y1={y(line.at)} y2={y(line.at)} />}
            <path className="line" d={data.map((p, i) => `${i ? "L" : "M"}${x(p).toFixed(1)} ${y(p.value).toFixed(1)}`).join("")} />
            <line className="cross" x1={x(data[at])} x2={x(data[at])} y1={PAD} y2={H - PAD} />
            <circle className="dot" cx={x(data[at])} cy={y(data[at].value)} r={5} />
          </svg>
        )}
      </div>
      <p className="axis small quiet"><span>{when(data[0].date)}</span><span>{when(data[data.length - 1].date)}</span></p>
      {line && <p className="small quiet">Dashed line: {line.name}</p>}
    </section>
  );
}

// Garmin's monthly intensity distribution vs its own target bands — an 80/20 read.
function LoadRow({ label, band }: { label: string; band: LoadBand }) {
  const { load, target_min, target_max, status } = band;
  if (load == null || target_min == null || target_max == null)
    return <li className="load"><span>{label}</span><span className="quiet">No data</span></li>;
  const axis = Math.max(target_max, load) * 1.1 || 1;
  const p = (v: number) => `${(v / axis) * 100}%`;
  return (
    <li className="load">
      <span>{label}</span>
      <span><strong>{Math.round(load)}</strong> <span className="quiet small">target {Math.round(target_min)} to {Math.round(target_max)}</span></span>
      <span className={`mark ${status === "in_range" ? "good" : "watch"}`}>
        {status === "in_range" ? "In range" : status === "over" ? "Above" : "Below"}
      </span>
      <div className="load-track" aria-hidden="true">
        <i className="load-band" style={{ left: p(target_min), width: p(target_max - target_min) }} />
        <i className="load-at" style={{ left: p(load) }} />
      </div>
    </li>
  );
}

export default function TrendsPanel() {
  const [t, setT] = useState<Trends | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => {
    setFailed(false);
    fetchTrends().then(setT).catch(() => setFailed(true));
  };
  useEffect(load, []);
  if (failed)
    return (
      <div className="panel">
        <p className="err">Your trends didn't load.</p>
        <button onClick={load}>Try again</button>
      </div>
    );
  if (!t) return <p className="quiet loading">Loading your trends…</p>;

  const thisWeek = t.acwr[t.acwr.length - 1]?.week;
  const hours = (m: number | null) => (m == null ? null : Math.round(m / 6) / 10);
  const bars: Bar[] = t.weekly_volume.map((w) => {
    const ran = w.actual_min;
    return {
      key: w.week, label: shortDate(w.week), name: shortDate(w.week),
      done: hours(ran), ahead: ran == null ? hours(w.planned_min) : null,
      target: ran == null ? null : hours(w.planned_min),
      cells: [ran == null ? "" : num(hours(ran)!), w.planned_min == null ? "" : num(hours(w.planned_min)!)],
      readout: (
        <strong>
          Week of {shortDate(w.week)}: {ran != null
            ? w.week === thisWeek
              ? `${duration(ran)} run so far${w.planned_min ? `, ${duration(w.planned_min)} in the plan` : ""}`
              : `${duration(ran)} run${w.planned_min ? ` of ${duration(w.planned_min)} planned` : ""}`
            : w.planned_min ? `${duration(w.planned_min)} planned` : "nothing planned"}
        </strong>
      ),
    };
  });
  const rec = t.recovery.map((r) => r.date);
  const dur = t.durability.map((r) => r.date);
  const lb = t.training_load_balance;
  // Only markers with a real trend (2+ readings): a single blood panel gives one
  // reading per marker, which would render 70+ empty charts.
  const bloods = Object.entries(t.blood_markers).filter(([, r]) => r.length >= 2);

  return (
    <div className="two-up">
      <section className="panel wide">
        <h2>Time on feet each week</h2>
        <ul className="legend">
          <li><i className="done" aria-hidden="true" />Run</li>
          <li><i className="ahead" aria-hidden="true" />Planned</li>
          <li><i className="target" aria-hidden="true" />What was planned</li>
        </ul>
        <BarChart bars={bars} initial={thisWeek ?? bars[0]?.key ?? ""} unit="h" label="Hours run per week" columns={["Week of", "Run", "Planned"]} />
      </section>
      <LineChart title="Endurance" unit="%" data={points(dur, t.durability.map((r) => r.decoupling_pct))}
        help="Efficiency lost in the second half of each run. Lower is better." line={{ at: 5, name: "5%, the coach's limit for building further" }} />
      <LineChart title="Weekly load against the last four weeks" unit="×" data={points(t.acwr.map((a) => a.week), t.acwr.map((a) => a.ratio))}
        help="1 is steady. The current week counts only what you've run so far." line={{ at: 1.3, name: "1.3, ramping fast" }} />
      {lb && (
        <section className="panel">
          <h2>Easy and hard running</h2>
          <p className="small quiet">Garmin's load for the past month{lb.as_of ? `, read on ${shortDate(lb.as_of)}` : ""}</p>
          <ul className="loads">
            <LoadRow label="Easy" band={lb.aerobic_low} />
            <LoadRow label="Hard aerobic" band={lb.aerobic_high} />
            <LoadRow label="Sprint" band={lb.anaerobic} />
          </ul>
        </section>
      )}
      <LineChart title="Heart rate variability" unit=" ms" data={points(rec, t.recovery.map((r) => r.hrv))} help="Nightly average." />
      <LineChart title="Resting heart rate" unit=" bpm" data={points(rec, t.recovery.map((r) => r.rhr))} />
      <LineChart title="VO₂max" unit="" data={points(t.vo2max.map((v) => v.date), t.vo2max.map((v) => v.vo2max))} help="Garmin's estimate, first reading of each month." />
      <LineChart title="Pace steadiness" unit="%" data={points(dur, t.durability.map((r) => r.pace_cv_pct))} help="How much your pace varies from km to km. Lower is steadier." />
      {bloods.map(([name, r]) => (
        <LineChart key={name} title={name} unit={r[r.length - 1].unit ? ` ${r[r.length - 1].unit}` : ""} data={r.map((m) => ({ date: m.date, value: m.value }))} />
      ))}
    </div>
  );
}
