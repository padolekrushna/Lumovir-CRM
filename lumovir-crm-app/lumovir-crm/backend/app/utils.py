"""Shared helpers: serial/complaint/challan numbers, pagination, serialisation,
activity logging, centre-scoping checks."""
from datetime import date, datetime
from fastapi import HTTPException
from sqlalchemy.orm import Session
from . import models


def as_naive(dt):
    """Strip tzinfo for comparisons.

    The schema uses TIMESTAMPTZ, so Postgres returns timezone-aware datetimes,
    while SQLite returns naive ones. All app code uses naive UTC (datetime.utcnow()),
    so normalise DB values to naive before any Python-side comparison. Works on both DBs.
    """
    if dt is not None and getattr(dt, "tzinfo", None) is not None:
        return dt.replace(tzinfo=None)
    return dt


def model_to_dict(obj):
    if obj is None:
        return None
    out = {}
    for col in obj.__table__.columns:
        v = getattr(obj, col.name)
        if isinstance(v, datetime):
            v = v.isoformat()
        elif isinstance(v, date):
            v = v.isoformat()
        out[col.name] = v
    return out


def paginate(query, page: int = 1, page_size: int = 20):
    page = max(page, 1)
    page_size = max(min(page_size, 100), 1)
    total = query.count()
    items = query.offset((page - 1) * page_size).limit(page_size).all()
    return {"items": [model_to_dict(i) for i in items], "total": total,
            "page": page, "page_size": page_size}


def log_activity(db: Session, actor_name, actor_role, action,
                 related_type=None, related_id=None, old_value=None, new_value=None):
    db.add(models.ActivityLog(
        actor_name=actor_name, actor_role=actor_role, action=action,
        related_type=related_type, related_id=related_id,
        old_value=old_value, new_value=new_value))
    db.commit()


def next_serial(db: Session, model, series: str, mfg_date) -> str:
    """Serial: LUM-{PR|SG}-{MODEL_CODE}-{YYMMDD}-{SEQ:04d}, per (model, series)."""
    seq = db.query(models.SerialSequence).filter_by(
        model_id=model.id, series=series).with_for_update().first()
    if not seq:
        seq = models.SerialSequence(model_id=model.id, series=series, last_seq=0)
        db.add(seq)
        db.flush()
    seq.last_seq += 1
    db.flush()
    yymmdd = mfg_date.strftime("%y%m%d") if mfg_date else datetime.utcnow().strftime("%y%m%d")
    return f"LUM-{series}-{model.code}-{yymmdd}-{seq.last_seq:04d}"


def next_complaint_no(db: Session) -> str:
    row = db.query(models.ComplaintSequence).filter_by(id=1).with_for_update().first()
    if not row:
        row = models.ComplaintSequence(id=1, last_seq=0)
        db.add(row)
        db.flush()
    row.last_seq += 1
    db.flush()
    return f"LUM-CMP-{datetime.utcnow().year}-{row.last_seq:05d}"


def next_challan_no(db: Session) -> str:
    row = db.query(models.ChallanSequence).filter_by(id=1).with_for_update().first()
    if not row:
        row = models.ChallanSequence(id=1, last_seq=0)
        db.add(row)
        db.flush()
    row.last_seq += 1
    db.flush()
    return f"LUM-CH-{datetime.utcnow().year}-{row.last_seq:04d}"


def next_batch_no(db: Session) -> str:
    last = db.query(models.SerialBatch).order_by(models.SerialBatch.id.desc()).first()
    n = 1043
    if last and last.batch_no and last.batch_no.startswith("B-"):
        try:
            n = max(n, int(last.batch_no[2:]) + 1)
        except ValueError:
            pass
    return f"B-{n:04d}"


def complaint_to_dict(c: models.Complaint, db: Session = None):
    d = model_to_dict(c)
    # Never expose the Happy Code hash to any API consumer.
    d.pop("happy_code_hash", None)
    if db is not None:
        serial = db.query(models.Serial).filter_by(id=c.serial_id).first()
        d["serial_no"] = serial.serial_no if serial else None
        cust = db.query(models.Customer).filter_by(id=c.customer_id).first()
        d["customer_name"] = cust.name if cust else None
        d["customer_mobile"] = cust.mobile if cust else None
        centre = db.query(models.Centre).filter_by(id=c.centre_id).first() if c.centre_id else None
        d["centre_name"] = centre.name if centre else None
        tech = db.query(models.StaffUser).filter_by(id=c.technician_id).first() if c.technician_id else None
        d["technician_name"] = tech.name if tech else None
        events = db.query(models.ComplaintEvent).filter_by(complaint_id=c.id).order_by(models.ComplaintEvent.created_at).all()
        d["events"] = [model_to_dict(e) for e in events]
    return d


def require_reason(reason, field="reason"):
    if not reason or not str(reason).strip():
        raise HTTPException(400, f"{field} is compulsory")
