from datetime import datetime, timedelta

from ..utils import as_naive

SLA_HOURS = {"local": 72, "outside": 96, "far": 96}


def sla_hours_for_band(distance_band: str) -> int:
    return SLA_HOURS.get(distance_band or "local", 72)


def sla_deadline_for(created_at: datetime, distance_band: str) -> datetime:
    return created_at + timedelta(hours=sla_hours_for_band(distance_band))


def is_overdue(complaint) -> bool:
    if complaint.status in ("closed", "cancelled"):
        return False
    if not complaint.sla_deadline:
        return False
    return datetime.utcnow() > as_naive(complaint.sla_deadline)
