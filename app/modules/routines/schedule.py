from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

MIN_INTERVAL_MINUTES = 5
MAX_INTERVAL_MINUTES = 7 * 24 * 60


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _parse_time(value) -> time:
    try:
        hour, minute = str(value).split(":")
        if len(hour) != 2 or len(minute) != 2:
            raise ValueError
        return time(int(hour), int(minute))
    except ValueError:
        raise ValueError("time must be HH:MM in 24-hour format, e.g. 09:00") from None


def validate_schedule(schedule, tz_name: str) -> None:
    try:
        ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        raise ValueError(f"unknown timezone '{tz_name}'") from None

    kind = schedule.get("kind") if isinstance(schedule, dict) else None
    if kind == "manual":
        return
    if kind == "interval":
        minutes = schedule.get("minutes")
        if not _is_int(minutes) or not MIN_INTERVAL_MINUTES <= minutes <= MAX_INTERVAL_MINUTES:
            raise ValueError(
                f"interval minutes must be a whole number from {MIN_INTERVAL_MINUTES} "
                f"to {MAX_INTERVAL_MINUTES}"
            )
        return
    if kind == "daily":
        _parse_time(schedule.get("time"))
        days = schedule.get("days")
        if (
            not isinstance(days, list)
            or not days
            or len(set(days)) != len(days)
            or not all(_is_int(d) and 0 <= d <= 6 for d in days)
        ):
            raise ValueError("days must be a non-empty list of distinct weekdays 0-6 (0 = Monday)")
        return
    raise ValueError("schedule kind must be 'interval', 'daily' or 'manual'")


def next_run_after(schedule: dict, tz_name: str, after: datetime) -> datetime | None:
    kind = schedule["kind"]
    if kind == "interval":
        return (after + timedelta(minutes=schedule["minutes"])).astimezone(timezone.utc)
    if kind != "daily":
        return None

    tz = ZoneInfo(tz_name)
    at = _parse_time(schedule["time"])
    first_day = after.astimezone(tz).date()
    # Today may already be past; a week later is always the same weekday again.
    for offset in range(8):
        day = first_day + timedelta(days=offset)
        if day.weekday() not in schedule["days"]:
            continue
        # A wall-clock time skipped by DST maps through fold=0 to a real instant.
        candidate = datetime.combine(day, at, tzinfo=tz).astimezone(timezone.utc)
        if candidate > after:
            return candidate
    return None
