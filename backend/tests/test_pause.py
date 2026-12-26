"""Coaching pause (off-season) and the daily-beats switch: the coach goes quiet, the
plumbing keeps running."""
from datetime import date, datetime

from app.coach import adapt, pause, schedule
from app.config import get_settings
from app.context.store import _is_internal_pref


def _stub(monkeypatch):
    fired, watchdogs = [], []
    monkeypatch.setattr(adapt, "send_morning_brief", lambda *a, **k: fired.append("brief"))
    monkeypatch.setattr(adapt, "send_daily_debrief", lambda *a, **k: fired.append("debrief"))
    monkeypatch.setattr(adapt, "run_weekly_review", lambda *a, **k: fired.append("review"))
    from app import monitor
    monkeypatch.setattr(monitor, "check_stale", lambda db: watchdogs.append("stale"))
    monkeypatch.setattr(monitor, "check_workout_push_stale", lambda db: watchdogs.append("push"))
    return fired, watchdogs


def test_pause_round_trip(db):
    assert pause.is_paused(db) is False
    pause.set_paused(db, True, today=date(2026, 12, 18))
    assert pause.paused_since(db) == date(2026, 12, 18)
    pause.set_paused(db, True, today=date(2026, 12, 20))  # re-pausing keeps the start
    assert pause.paused_since(db) == date(2026, 12, 18)
    pause.set_paused(db, False)
    assert pause.is_paused(db) is False


def test_pause_flag_is_machine_state_not_a_chat_preference():
    assert _is_internal_pref(pause.KEY)


def test_tick_fires_no_beats_while_paused(db, monkeypatch):
    fired, watchdogs = _stub(monkeypatch)
    pause.set_paused(db, True, today=date(2026, 12, 18))
    assert schedule.run_tick(db, datetime(2026, 12, 20, 23, 0)) == []  # Sunday: review due
    assert fired == []
    assert watchdogs == ["stale", "push"]  # the watchdogs keep running
    pause.set_paused(db, False)
    assert "weekly_review" in schedule.run_tick(db, datetime(2026, 12, 20, 23, 0))


def test_post_sync_coaching_is_skipped_while_paused(db, monkeypatch):
    from app.coach import postrun, redflag
    called = []
    monkeypatch.setattr(postrun, "run_reads", lambda *a: called.append("reads"))
    monkeypatch.setattr(postrun, "ask_about_deviations", lambda *a: called.append("ask"))
    monkeypatch.setattr(redflag, "check_and_propose", lambda *a: called.append("flag"))
    pause.set_paused(db, True, today=date(2026, 12, 18))
    adapt.post_sync_coaching(db)
    assert called == []
    pause.set_paused(db, False)
    adapt.post_sync_coaching(db)
    assert called == ["reads", "ask", "flag"]


def test_daily_beats_follow_the_setting(db, monkeypatch):
    fired, _ = _stub(monkeypatch)
    monkeypatch.setattr(get_settings(), "daily_beats_enabled", True)   # the default
    assert schedule.run_tick(db, datetime(2026, 12, 23, 10, 0)) == ["morning_brief"]
    assert schedule.run_tick(db, datetime(2026, 12, 23, 22, 0)) == ["daily_debrief"]
    monkeypatch.setattr(get_settings(), "daily_beats_enabled", False)
    assert schedule.run_tick(db, datetime(2026, 12, 24, 10, 0)) == []
    assert schedule.run_tick(db, datetime(2026, 12, 24, 22, 0)) == []
