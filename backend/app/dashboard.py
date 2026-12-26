"""The web app's home screen: where the build to the A-race stands today.

One read-only rollup, so the page answers three questions in order — what do I do
today, am I on track for the race, and is anything holding me back. Pure read, no LLM.

It is built from whatever the active goal and macro plan say, so it fits any format
and a goal change needs no code. The placeholder goal a fresh install ships with counts
as no race at all: a countdown to a date nobody chose looks completely normal.

The signals are separate readings on purpose. There is no combined readiness score:
an average would hide the one reading that matters."""

from datetime import date, timedelta
from statistics import mean

from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from .coach import completion, formats
from .coach.missed import OPTIONAL_MARKER
from .coach.redflag import HRV_CRASH_RATIO, RHR_SPIKE_BPM
from .coach.schedule import local_today
from .models import (
    Activity,
    AvailabilityWindow,
    Goal,
    InjuryLog,
    MacroPlan,
    SecondaryRace,
    Session,
    SessionResult,
    WellnessDaily,
)
from .plan.store import RUN_SESSION_TYPES, is_placeholder
from .plan.summary import heat_acclimation, training_load_balance
from .util import RUN_TYPES, as_dt

# Weeks of history shown before the block starts, so the ramp has something to rise from.
LEAD_IN_WEEKS = 4
# Decoupling only means something on a long steady effort, and under ~5% is the line the
# shared doctrine uses for "keep ramping".
LONG_EFFORT_MIN = 75
DECOUPLING_OK_PCT = 5.0
DURABILITY_DAYS = 60
SLEEP_TARGET_H = 7.0
# Used only when there is no recent run to take a pace from.
DEFAULT_MIN_PER_KM = 6.5


def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _pdate(value) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def is_optional(session: Session) -> bool:
    return OPTIONAL_MARKER in (session.title or "").lower()


def _is_run(activity: Activity) -> bool:
    return any((activity.activity_type or "").startswith(p) for p in RUN_TYPES)


def _day(activity: Activity) -> date:
    return (activity.start_time_local or activity.start_time_utc).date()


def _km(activity: Activity) -> float:
    return (activity.distance_m or 0) / 1000.0


def race_name(goal: Goal) -> str:
    """The race in a few words. The goal row has no name, so this describes the format."""
    key = formats.normalize(goal.format)
    if key == formats.DEFAULT_KEY:
        return "Your race"
    # The marathon format also covers the half and other paced road races.
    if key == "road-marathon" and goal.distance_km and goal.distance_km < 40:
        return "Road race"
    name = key.replace("-", " ").capitalize()
    return f"{name}, {goal.target_laps} laps" if key == "backyard-ultra" and goal.target_laps else name


def _min_per_km(runs: list[Activity], today: date) -> float:
    """The athlete's recent average pace: turns a duration-only session into kilometres."""
    recent = [a for a in runs if _day(a) >= today - timedelta(days=60) and a.distance_m and a.duration_s]
    km = sum(_km(a) for a in recent)
    return sum(a.duration_s for a in recent) / 60.0 / km if km else DEFAULT_MIN_PER_KM


def _planned_km(session: Session, pace: float) -> tuple[float, bool]:
    """(kilometres, was it estimated). The coach often prescribes by duration alone."""
    if session.distance_km:
        return session.distance_km, False
    if session.duration_min:
        return session.duration_min / pace, True
    return 0.0, False


def _phase_on(phases: list[dict], d: date) -> int | None:
    for i, p in enumerate(phases):
        start, end = _pdate(p.get("start_date")), _pdate(p.get("end_date"))
        if start and end and start <= d <= end:
            return i
    return None


def _session_view(s: Session, r: SessionResult | None, today: date) -> dict:
    return {
        "id": s.id, "date": s.date.isoformat(), "type": s.type, "title": s.title,
        "duration_min": s.duration_min, "distance_km": s.distance_km,
        "target_zone": s.target_zone, "target_pace": s.target_pace,
        "purpose": s.purpose, "fueling_note": s.fueling_note,
        "optional": is_optional(s),
        "status": completion.classify(s, r, today),
        "deviation": completion.delta_line(s, r),
        "deviation_reason": r.deviation_reason if r else None,
        "actual_km": r.actual_distance_km if r else None,
        "actual_min": r.actual_duration_min if r else None,
    }


def _weeks(sessions, results, runs, phases, race_date, block_start, today, pace) -> list[dict]:
    """Week by week to race day. Past: run vs planned. This week: run + still to come.
    Ahead: the drafted sessions, or the phase's range where the coach hasn't drafted yet."""
    actual: dict[date, float] = {}
    for a in runs:
        wk = _monday(_day(a))
        actual[wk] = actual.get(wk, 0.0) + _km(a)
    last_drafted = max((s.date for s in sessions), default=None)
    this_week = _monday(today)
    wk = min(_monday(block_start), this_week) - timedelta(weeks=LEAD_IN_WEEKS)
    out = []
    while wk <= max(_monday(race_date), this_week):
        end = wk + timedelta(days=6)
        in_week = [
            s for s in sessions
            if wk <= s.date <= end and s.type in RUN_SESSION_TYPES
            and s.date != race_date and not is_optional(s)
        ]
        # Thursday decides which phase a week belongs to (the ISO-week rule).
        phase = _phase_on(phases, wk + timedelta(days=3))
        drafted = last_drafted is not None and last_drafted >= min(end, race_date - timedelta(days=1))
        planned = [_planned_km(s, pace) for s in in_week]
        to_come = sum(
            _planned_km(s, pace)[0] for s in in_week
            if s.date >= today and s.id not in results
        )
        show_range = wk > this_week and not drafted and phase is not None
        out.append({
            "week": wk.isoformat(),
            "phase": phase,
            "is_current": wk == this_week,
            "is_race_week": wk <= race_date <= end,
            "actual_km": round(actual.get(wk, 0.0), 1) if wk <= this_week else None,
            "to_come_km": round(to_come, 1) if wk == this_week else None,
            "planned_km": round(sum(km for km, _ in planned), 1) if planned and not show_range else None,
            "estimated": any(e for _, e in planned),
            "range_km": [phases[phase].get("weekly_km_low"), phases[phase].get("weekly_km_high")]
            if show_range else None,
        })
        wk += timedelta(weeks=1)
    return out


def _long_runs(sessions, results, today, pace) -> list[dict]:
    longs = [s for s in sessions if s.type == "long_run"]
    dates = {s.date for s in longs}
    out = []
    for s in longs:
        km, estimated = _planned_km(s, pace)
        out.append({
            **_session_view(s, results.get(s.id), today),
            "planned_km": round(km, 1), "estimated": estimated,
            # The shorter run the morning after a long one.
            "second_day": s.date - timedelta(days=1) in dates,
        })
    return out


def _signals(db: DbSession, runs: list[Activity], today: date) -> list[dict]:
    """Readings that can hold the build back. `state` is ok | watch, or None when the
    data can't say. Thresholds come from the coach's own rules wherever one exists."""
    out: list[dict] = []

    efforts = [
        a for a in runs
        if (a.duration_s or 0) >= LONG_EFFORT_MIN * 60
        and _day(a) >= today - timedelta(days=DURABILITY_DAYS)
        and (a.stream_metrics or {}).get("aerobic_decoupling_pct") is not None
    ]
    if efforts:
        last = efforts[-1]
        pct = last.stream_metrics["aerobic_decoupling_pct"]
        out.append({
            "key": "durability", "value": pct, "target": DECOUPLING_OK_PCT,
            "state": "ok" if pct <= DECOUPLING_OK_PCT else "watch",
            "as_of": _day(last).isoformat(), "distance_km": round(_km(last), 1),
        })

    load = training_load_balance(db, today)
    if load and load["aerobic_low"]["load"] is not None:
        band = load["aerobic_low"]
        out.append({
            "key": "easy_load", "value": band["load"],
            "target_min": band["target_min"], "target_max": band["target_max"],
            "state": None if band["status"] is None else "ok" if band["status"] == "in_range" else "watch",
            "direction": band["status"], "as_of": load["as_of"],
        })

    heat = heat_acclimation(db, today)
    if heat:
        pct = heat["heat_acclimation_pct"]
        out.append({
            "key": "heat", "value": pct, "previous": heat["previous_pct"],
            # No verdict: 0% is a problem for a tropical race and irrelevant for a cold
            # one, and the goal doesn't record the race's climate.
            "state": None, "as_of": heat["as_of"],
        })

    # Last 7 days against the 28 before them.
    rows = db.scalars(
        select(WellnessDaily)
        .where(WellnessDaily.date > today - timedelta(days=35), WellnessDaily.date <= today)
        .order_by(WellnessDaily.date)
    ).all()

    def compare(attr: str) -> tuple[float | None, float | None]:
        split = today - timedelta(days=7)
        recent = [getattr(r, attr) for r in rows if r.date > split and getattr(r, attr) is not None]
        before = [getattr(r, attr) for r in rows if r.date <= split and getattr(r, attr) is not None]
        return (mean(recent) if recent else None), (mean(before) if before else None)

    latest = rows[-1].date.isoformat() if rows else None
    hrv, hrv_before = compare("hrv_last_night_avg")
    if hrv is not None:
        out.append({
            "key": "hrv", "value": round(hrv), "previous": round(hrv_before) if hrv_before else None,
            "state": None if not hrv_before else "watch" if hrv < HRV_CRASH_RATIO * hrv_before else "ok",
            "as_of": latest,
        })
    rhr, rhr_before = compare("resting_hr")
    if rhr is not None:
        out.append({
            "key": "resting_hr", "value": round(rhr), "previous": round(rhr_before) if rhr_before else None,
            "state": None if not rhr_before else "watch" if rhr >= rhr_before + RHR_SPIKE_BPM else "ok",
            "as_of": latest,
        })
    sleep, sleep_before = compare("sleep_seconds")
    if sleep is not None:
        out.append({
            "key": "sleep", "value": round(sleep / 3600, 1),
            "previous": round(sleep_before / 3600, 1) if sleep_before else None,
            "target": SLEEP_TARGET_H,
            "state": "ok" if sleep / 3600 >= SLEEP_TARGET_H else "watch", "as_of": latest,
        })
    return out


def _last_run(db: DbSession, runs: list[Activity]) -> dict | None:
    if not runs:
        return None
    a = runs[-1]
    r = db.scalars(select(SessionResult).where(SessionResult.activity_id == a.id)).first()
    s = db.get(Session, r.session_id) if r and r.session_id else None
    return {
        "date": _day(a).isoformat(), "name": a.name,
        "distance_km": round(_km(a), 1), "duration_min": round((a.duration_s or 0) / 60),
        "avg_hr": a.avg_hr, "feels_c": a.weather_feels_c,
        "decoupling_pct": (a.stream_metrics or {}).get("aerobic_decoupling_pct"),
        "planned_title": s.title if s else None,
        "read": r.read_summary if r else None,
    }


def build(db: DbSession, today: date | None = None) -> dict:
    today = today or local_today(db)
    goal = db.scalar(select(Goal).where(Goal.status == "active").limit(1))
    if goal is None or is_placeholder(goal):
        return {"today": today.isoformat(), "race": None}
    mp = db.scalar(select(MacroPlan).where(MacroPlan.status == "active").limit(1))
    phases = sorted(
        (p for p in (mp.phases or []) if _pdate(p.get("start_date")) and _pdate(p.get("end_date"))),
        key=lambda p: p["start_date"],
    ) if mp else []
    block_start = _pdate(phases[0]["start_date"]) if phases else today

    since = min(_monday(block_start), _monday(today)) - timedelta(weeks=max(LEAD_IN_WEEKS, 9))
    runs = [
        a for a in db.scalars(
            select(Activity).where(Activity.start_time_utc >= as_dt(since - timedelta(days=1)))
            .order_by(Activity.start_time_utc)
        ).all() if _is_run(a) and _day(a) <= today
    ]
    # Only this block's sessions: rows left from an earlier goal are not part of it.
    sessions = db.scalars(
        select(Session).where(
            Session.status == "planned", Session.date >= block_start, Session.date <= goal.race_date,
        ).order_by(Session.date, Session.id)
    ).all()
    ids = [s.id for s in sessions]
    results = {
        r.session_id: r for r in db.scalars(
            select(SessionResult).where(
                SessionResult.session_id.in_(ids), SessionResult.completed.is_(True)
            ).order_by(SessionResult.id)
        ).all()
    } if ids else {}
    pace = _min_per_km(runs, today)

    monday = _monday(today)
    days = []
    for i in range(7):
        d = monday + timedelta(days=i)
        days.append({
            "date": d.isoformat(),
            "sessions": [_session_view(s, results.get(s.id), today) for s in sessions if s.date == d],
            "run_km": round(sum(_km(a) for a in runs if _day(a) == d), 1),
        })
    upcoming = [s for s in sessions if s.date > today and s.type != "rest"]

    windows = db.scalars(
        select(AvailabilityWindow).where(AvailabilityWindow.start_date <= today)
        .order_by(AvailabilityWindow.start_date)
    ).all()
    injuries = db.scalars(select(InjuryLog).where(InjuryLog.status == "active")).all()

    return {
        "today": today.isoformat(),
        "race": {
            "name": race_name(goal), "date": goal.race_date.isoformat(),
            "days_to_race": (goal.race_date - today).days,
            "date_window_start": goal.date_window_start.isoformat() if goal.date_window_start else None,
            "distance_km": goal.distance_km
            or (round(goal.loop_km * goal.target_laps, 1) if goal.loop_km and goal.target_laps else None),
            "elevation_gain_m": goal.elevation_gain_m,
            "target_time": goal.target_time, "aim": goal.floor_note,
        },
        "secondary_races": [
            {"name": r.name, "date": r.date.isoformat(), "distance_km": r.distance_km,
             "days_to_race": (r.date - today).days}
            for r in db.scalars(
                select(SecondaryRace).where(SecondaryRace.date >= today).order_by(SecondaryRace.date)
            ).all()
        ],
        "phases": [
            {k: p.get(k) for k in ("name", "start_date", "end_date", "focus",
                                   "weekly_km_low", "weekly_km_high", "intensity_note")}
            for p in phases
        ],
        "phase_now": _phase_on(phases, today),
        "today_sessions": [_session_view(s, results.get(s.id), today) for s in sessions if s.date == today],
        "next_session": _session_view(upcoming[0], results.get(upcoming[0].id), today) if upcoming else None,
        "week_days": days,
        "weeks": _weeks(sessions, results, runs, phases, goal.race_date, block_start, today, pace),
        "long_runs": _long_runs(sessions, results, today, pace),
        "signals": _signals(db, runs, today),
        "last_run": _last_run(db, runs),
        "constraints": [
            {"kind": w.type, "since": w.start_date.isoformat(),
             "until": w.end_date.isoformat() if w.end_date else None, "note": w.note}
            for w in windows if w.end_date is None or w.end_date >= today
        ] + [
            {"kind": "injury", "since": i.start_date.isoformat() if i.start_date else None,
             "until": None, "note": f"{i.body_part}: {i.notes}" if i.notes else i.body_part}
            for i in injuries
        ],
    }
