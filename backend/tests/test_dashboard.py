"""The home screen rollup (app/dashboard.py): the numbers must reconcile with the plan."""
from datetime import date, datetime, timedelta

import pytest

from app import dashboard, trends
from app.coach import formats
from app.models import Activity, FitnessMarker, Goal, MacroPlan, SecondaryRace, SessionResult, WellnessDaily
from app.models import Session as PlanSession
from app.plan import store as plan_store
from app.util import as_dt, utcnow

# A Wednesday, in the second week of a block that began on Saturday 26 Dec.
_TODAY = date(2027, 1, 6)
_RACE = date(2027, 2, 6)
_PHASES = [
    {"name": "Re-base", "start_date": "2026-12-26", "end_date": "2027-01-10",
     "focus": "f", "weekly_km_low": 25, "weekly_km_high": 42, "intensity_note": "n"},
    {"name": "Build", "start_date": "2027-01-11", "end_date": "2027-01-31",
     "focus": "f", "weekly_km_low": 45, "weekly_km_high": 62, "intensity_note": "n"},
    {"name": "Taper", "start_date": "2027-02-01", "end_date": "2027-02-06",
     "focus": "f", "weekly_km_low": 20, "weekly_km_high": 28, "intensity_note": "n"},
]


def _goal(db, **kw):
    db.add(Goal(**{"format": "road-ultra", "distance_km": 50.0, "race_date": _RACE,
                   "status": "active", "created_at": utcnow(), **kw}))
    db.add(MacroPlan(goal_id=1, status="active", phases=_PHASES, created_at=utcnow()))
    db.commit()


def _session(db, d, km=10.0, mins=60, type_="easy", title="Easy", **kw):
    s = PlanSession(date=d, type=type_, title=title, purpose="p", duration_min=mins, distance_km=km,
                    **{"status": "planned", **kw}, created_at=utcnow(), updated_at=utcnow())
    db.add(s)
    db.commit()
    return s


def _run(db, id_, d, km=10.0, mins=60, session=None, metrics=None, type_="running"):
    db.add(Activity(id=id_, start_time_utc=as_dt(d), start_time_local=datetime(d.year, d.month, d.day, 18),
                    activity_type=type_, distance_m=km * 1000, duration_s=mins * 60,
                    stream_metrics=metrics, raw={}, synced_at=utcnow()))
    if session:
        db.add(SessionResult(session_id=session.id, activity_id=id_, completed=True,
                             actual_distance_km=km, actual_duration_min=mins, created_at=utcnow()))
    db.commit()


def _week(view, monday):
    return next(w for w in view["weeks"] if w["week"] == monday)


def _signal(view, key):
    return next((s for s in view["signals"] if s["key"] == key), None)


def test_no_goal_is_not_an_error(db):
    assert dashboard.build(db, _TODAY)["race"] is None


def test_placeholder_goal_is_not_a_race(db):
    plan_store.ensure_seed(db)
    assert dashboard.build(db, _TODAY)["race"] is None


def test_race_comes_from_the_active_goal(db):
    _goal(db)
    race = dashboard.build(db, _TODAY)["race"]
    assert (race["days_to_race"], race["distance_km"]) == (31, 50.0)


@pytest.mark.parametrize("key", [*formats.FORMATS, "something-unknown"])
def test_every_format_renders(db, key):
    _goal(db, format=key)
    race = dashboard.build(db, _TODAY)["race"]
    assert race["name"] and ("backyard" in race["name"].lower()) == (key == "backyard-ultra")


def test_a_half_marathon_is_not_called_a_marathon(db):
    _goal(db, format="road-marathon", distance_km=21.1)
    assert dashboard.build(db, _TODAY)["race"]["name"] == "Road race"


def test_backyard_shows_laps_and_its_total_distance(db):
    _goal(db, format="backyard-ultra", distance_km=None, loop_km=6.706, target_laps=24)
    race = dashboard.build(db, _TODAY)["race"]
    assert race["name"].endswith("24 laps") and race["distance_km"] == 160.9


def test_only_secondary_races_still_ahead_are_listed(db):
    _goal(db)
    for name, d in (("Past", date(2027, 1, 1)), ("Ahead", date(2027, 1, 20))):
        db.add(SecondaryRace(name=name, date=d, distance_km=21.0, created_at=utcnow()))
    db.commit()
    races = dashboard.build(db, _TODAY)["secondary_races"]
    assert [(r["name"], r["days_to_race"]) for r in races] == [("Ahead", 14)]


def test_heat_is_reported_without_a_verdict(db):
    _goal(db)
    db.add(FitnessMarker(date=_TODAY, kind="training_status", synced_at=utcnow(), value={
        "mostRecentVO2Max": {"heatAltitudeAcclimation": {"heatAcclimationPercentage": 0}}}))
    db.commit()
    heat = _signal(dashboard.build(db, _TODAY), "heat")
    assert (heat["value"], heat["state"]) == (0, None)


def test_goal_without_a_plan_still_renders(db):
    db.add(Goal(format="road-ultra", distance_km=50.0, race_date=_RACE, status="active", created_at=utcnow()))
    db.commit()
    view = dashboard.build(db, _TODAY)
    assert view["phases"] == [] and view["phase_now"] is None and view["weeks"]


def test_current_week_splits_into_run_and_still_to_come(db):
    _goal(db)
    done = _session(db, date(2027, 1, 4), km=9.0)
    _run(db, 1, date(2027, 1, 4), km=9.5, session=done)
    _session(db, date(2027, 1, 5), km=5.0)                              # missed: not still to come
    _session(db, _TODAY, km=10.0)
    _session(db, date(2027, 1, 8), km=6.5, title="[Optional] Easy")     # optional: never owed
    _session(db, date(2027, 1, 9), km=22.0, type_="long_run", title="Long")
    wk = _week(dashboard.build(db, _TODAY), "2027-01-04")
    assert wk["is_current"]
    assert (wk["actual_km"], wk["to_come_km"], wk["planned_km"]) == (9.5, 32.0, 46.0)


def test_session_run_a_day_early_is_not_still_to_come(db):
    _goal(db)
    early = _session(db, date(2027, 1, 7), km=8.0)
    _run(db, 1, _TODAY, km=8.0, session=early)
    wk = _week(dashboard.build(db, _TODAY), "2027-01-04")
    assert (wk["actual_km"], wk["to_come_km"]) == (8.0, 0)


def test_past_week_keeps_its_plan(db):
    _goal(db)
    _session(db, date(2026, 12, 29), km=7.0)
    wk = _week(dashboard.build(db, _TODAY), "2026-12-28")
    assert (wk["actual_km"], wk["planned_km"], wk["to_come_km"]) == (0.0, 7.0, None)


def test_undrafted_weeks_show_the_phase_range(db):
    _goal(db)
    _session(db, date(2027, 1, 11), km=10.0)   # the draft stops on this Monday
    view = dashboard.build(db, _TODAY)
    part_drafted = _week(view, "2027-01-11")
    assert part_drafted["range_km"] == [45, 62] and part_drafted["planned_km"] is None
    assert view["weeks"][-1]["is_race_week"] and view["weeks"][-1]["range_km"] == [20, 28]


def test_race_is_not_counted_as_training_volume(db):
    _goal(db)
    _session(db, date(2027, 2, 2), km=6.0)
    _session(db, _RACE, km=50.0, type_="race", title="Race")
    assert dashboard.build(db, _TODAY)["weeks"][-1]["planned_km"] == 6.0


def test_duration_only_session_is_estimated_and_says_so(db):
    _goal(db)
    _run(db, 1, date(2027, 1, 2), km=10.0, mins=70)
    _session(db, date(2027, 1, 9), km=None, mins=140, type_="long_run", title="Long")
    long_run = dashboard.build(db, _TODAY)["long_runs"][0]
    assert long_run["planned_km"] == 20.0 and long_run["estimated"]


def test_superseded_and_pre_block_sessions_are_left_out(db):
    _goal(db)
    _session(db, date(2026, 12, 20), type_="long_run")
    _session(db, date(2027, 1, 9), type_="long_run", status="superseded")
    assert dashboard.build(db, _TODAY)["long_runs"] == []


def test_back_to_back_second_day_is_marked(db):
    _goal(db)
    _session(db, date(2027, 1, 16), type_="long_run")
    _session(db, date(2027, 1, 17), type_="long_run")
    assert [r["second_day"] for r in dashboard.build(db, _TODAY)["long_runs"]] == [False, True]


def test_durability_reads_the_last_long_effort_only(db):
    _goal(db)
    _run(db, 1, date(2027, 1, 2), mins=120, metrics={"aerobic_decoupling_pct": 7.5})
    _run(db, 2, date(2027, 1, 4), mins=45, metrics={"aerobic_decoupling_pct": 1.0})
    sig = _signal(dashboard.build(db, _TODAY), "durability")
    assert (sig["value"], sig["state"]) == (7.5, "watch")


def test_recovery_compares_this_week_with_the_four_before(db):
    _goal(db)
    for i in range(35):
        recent = i < 7
        db.add(WellnessDaily(date=_TODAY - timedelta(days=i), resting_hr=54 if recent else 48,
                             hrv_last_night_avg=66, sleep_seconds=int(6.5 * 3600), raw={}, synced_at=utcnow()))
    db.commit()
    view = dashboard.build(db, _TODAY)
    rhr = _signal(view, "resting_hr")
    assert (rhr["value"], rhr["previous"], rhr["state"]) == (54, 48, "watch")
    assert _signal(view, "hrv")["state"] == "ok"
    assert _signal(view, "sleep")["state"] == "watch"


def test_missing_data_leaves_signals_out(db):
    _goal(db)
    view = dashboard.build(db, _TODAY)
    assert view["signals"] == [] and view["last_run"] is None


def test_trends_keeps_the_plan_for_finished_weeks(db):
    _session(db, date(2026, 12, 29), km=7.0, mins=45)
    weeks = {w["week"]: w for w in trends.weekly_volume(db, _TODAY)}
    assert weeks["2026-12-28"]["planned_min"] == 45
