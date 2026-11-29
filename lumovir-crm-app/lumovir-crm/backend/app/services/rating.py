"""Monthly centre rating: Feedback 40%, Resolution Time 25%,
Pending Complaints 20%, Spare Parts Return Compliance 15%.
Grades: A 90-100, B 75-89, C <75. No technician rating."""
from datetime import datetime
from sqlalchemy import func
from .. import models


def grade(score: float) -> str:
    if score >= 90:
        return "A"
    if score >= 75:
        return "B"
    return "C"


def centre_rating(db, centre_id: int, month: str):
    """month: 'YYYY-MM'. Returns component scores + weighted total + grade."""
    try:
        year, mon = [int(x) for x in month.split("-")]
    except Exception:
        now = datetime.utcnow()
        year, mon = now.year, now.month
    start = datetime(year, mon, 1)
    end = datetime(year + 1, 1, 1) if mon == 12 else datetime(year, mon + 1, 1)

    fb = db.query(models.Feedback).filter(
        models.Feedback.centre_id == centre_id,
        models.Feedback.created_at >= start, models.Feedback.created_at < end).all()
    feedback_score = (sum(f.stars for f in fb) / len(fb) / 5 * 100) if fb else 50.0

    closed = db.query(models.Complaint).filter(
        models.Complaint.centre_id == centre_id,
        models.Complaint.status == "closed",
        models.Complaint.closed_at >= start, models.Complaint.closed_at < end).all()
    if closed:
        on_time = sum(1 for c in closed if c.closed_at and c.sla_deadline and c.closed_at <= c.sla_deadline)
        resolution_score = on_time / len(closed) * 100
    else:
        resolution_score = 100.0

    pending = db.query(models.Complaint).filter(
        models.Complaint.centre_id == centre_id,
        models.Complaint.status.in_(["registered", "centre_assigned", "technician_assigned", "in_progress", "reopened"])).count()
    total = db.query(models.Complaint).filter(models.Complaint.centre_id == centre_id).count()
    pending_score = 100.0 if total == 0 else max(0.0, 100.0 - (pending / max(total, 1) * 100))

    # Return compliance: returns confirmed vs returns requested (challans type return)
    returns = db.query(models.Challan).filter(
        models.Challan.centre_id == centre_id, models.Challan.type == "return",
        models.Challan.created_at >= start, models.Challan.created_at < end).all()
    if returns:
        confirmed = sum(1 for r in returns if r.status in ("received", "confirmed"))
        return_score = confirmed / len(returns) * 100
    else:
        return_score = 100.0

    total_score = round(
        feedback_score * 0.40 + resolution_score * 0.25 +
        pending_score * 0.20 + return_score * 0.15, 2)
    return {
        "centre_id": centre_id, "month": f"{year:04d}-{mon:02d}",
        "feedback_score": round(feedback_score, 2),
        "resolution_time_score": round(resolution_score, 2),
        "pending_complaints_score": round(pending_score, 2),
        "spare_parts_return_score": round(return_score, 2),
        "score": total_score, "grade": grade(total_score),
    }
