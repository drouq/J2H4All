"""Coaching pause: an off-season switch.

While paused, the coach stops reaching out on its own: no scheduled beats (brief,
debrief, Sunday review) and no post-sync reads, deviation questions or red flags.
Everything that is plumbing keeps running: the Garmin sync (the history keeps
filling), calendar/watch reconcile, the staleness and push watchdogs, backups and the
monthly export. Anything the athlete asks for explicitly (/brief, /debrief, free-text
chat) still works: a pause silences the coach, it doesn't lock the athlete out of it.

In the reference deployment it was used between a goal race and the next goal: with
no plan running, every proactive message was noise.

Stored as a Preference row so it needs no migration; the value is the ISO date the
pause began (for "paused since ...")."""

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from ..models import Preference
from ..util import utcnow

KEY = "coaching_paused_since"


def paused_since(db: DbSession) -> date | None:
    row = db.scalar(select(Preference).where(Preference.key == KEY))
    if row is None or not row.value:
        return None
    try:
        return date.fromisoformat(row.value)
    except ValueError:
        return date.min  # unreadable value: still treat as paused, never as active


def is_paused(db: DbSession) -> bool:
    return paused_since(db) is not None


def set_paused(db: DbSession, paused: bool, today: date | None = None) -> None:
    row = db.scalar(select(Preference).where(Preference.key == KEY))
    if paused:
        if row is None:
            from .schedule import local_today
            db.add(Preference(key=KEY, value=(today or local_today(db)).isoformat(),
                              updated_at=utcnow()))
    elif row is not None:
        db.delete(row)
    db.commit()
