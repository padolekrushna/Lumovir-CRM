"""Owner endpoints: dashboard, alerts, products/models, serials, users,
centres, PIN mappings, dealers, warranties, complaints, replacements,
activity log, settings, notifications, happy-code reset/override, SLA check."""
from datetime import date, datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session
from .. import models
from ..auth import hash_password
from ..complaint_logic import run_sla_check, OPEN_STATUSES
from ..database import get_db
from ..deps import CurrentUser, require_role, owner_only, assert_centre_access
from ..services import happy_code as hc
from ..services.notifications import notify_customer
from ..services.payments import create_payment_on_closure
from ..utils import (model_to_dict, paginate, log_activity, next_serial,
                     next_batch_no, complaint_to_dict, require_reason)

router = APIRouter(prefix="/api/v1", tags=["owner"])
Owner = Depends(owner_only)
Staff = Depends(require_role("owner", "centre_admin", "customer_care"))


# ---------- Dashboard / alerts ----------
@router.get("/dashboard/owner")
def owner_dashboard(period: str = "today", centre_id: int | None = None,
                    district: str | None = None, product_id: int | None = None,
                    user: CurrentUser = Owner, db: Session = Depends(get_db)):
    run_sla_check(db)
    today = datetime.utcnow().date()
    start = datetime.combine(today, datetime.min.time())
    if period == "weekly":
        start = start - timedelta(days=7)
    elif period == "monthly":
        start = start - timedelta(days=30)
    elif period == "yearly":
        start = start - timedelta(days=365)
    q = db.query(models.Complaint)
    if centre_id:
        q = q.filter_by(centre_id=centre_id)
    if district:
        q = q.filter_by(district=district)
    total_complaints = q.count()
    pending = q.filter(models.Complaint.status.in_(OPEN_STATUSES)).count()
    closed = q.filter_by(status="closed").count()
    new_today = db.query(models.Complaint).filter(models.Complaint.created_at >= start).count()
    regs_today = db.query(models.Warranty).filter(models.Warranty.created_at >= start).count()
    district_rows = db.query(models.Complaint.district, func.count()).group_by(
        models.Complaint.district).all()
    return {
        "todays_warranty_registrations": regs_today,
        "new_complaints": new_today,
        "pending_complaints": pending,
        "closed_complaints": closed,
        "district_wise_complaints": {d or "Unknown": n for d, n in district_rows},
        "centre_performance": _centre_performance(db),
        "replacement_requests": db.query(models.Replacement).filter_by(status="requested").count(),
        "warehouse_stock": _warehouse_totals(db),
        "centre_stock": _centre_stock_totals(db),
        "centre_payments": {"pending": db.query(models.Payment).filter_by(status="pending").count(),
                            "approved": db.query(models.Payment).filter_by(status="approved").count(),
                            "paid": db.query(models.Payment).filter_by(status="paid").count()},
        "customer_feedback": db.query(models.Feedback).count(),
        "failed_notifications": db.query(models.Notification).filter_by(status="failed").count(),
        "unassigned_complaints": db.query(models.Complaint).filter_by(centre_id=None).filter(
            models.Complaint.status.in_(OPEN_STATUSES)).count(),
        "total_complaints": total_complaints,
    }


def _centre_performance(db):
    out = []
    for c in db.query(models.Centre).all():
        total = db.query(models.Complaint).filter_by(centre_id=c.id).count()
        closed = db.query(models.Complaint).filter_by(centre_id=c.id, status="closed").count()
        out.append({"centre_id": c.id, "centre_name": c.name, "total": total, "closed": closed})
    return out


def _warehouse_totals(db):
    rows = db.query(models.WarehouseStock).all()
    return {"good": sum(r.good_qty for r in rows), "defective": sum(r.defective_qty for r in rows)}


def _centre_stock_totals(db):
    rows = db.query(models.CentreStock).all()
    return {"good": sum(r.good_qty for r in rows), "defective": sum(r.defective_qty for r in rows)}


@router.get("/alerts")
def list_alerts(page: int = 1, page_size: int = 20, user: CurrentUser = Staff,
                db: Session = Depends(get_db)):
    q = db.query(models.Alert).order_by(models.Alert.created_at.desc())
    if user.role == "centre_admin":
        # centre sees only alerts tied to its complaints — approximate via related complaints
        ids = [c.id for c in db.query(models.Complaint).filter_by(centre_id=user.centre_id).all()]
        q = q.filter(models.Alert.related_id.in_(ids)) if ids else q.filter(False)
    return paginate(q, page, page_size)


@router.post("/alerts/{alert_id}/read")
def read_alert(alert_id: int, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    a = db.query(models.Alert).filter_by(id=alert_id).first()
    if not a:
        raise HTTPException(404, "Alert not found")
    a.is_read = True
    db.commit()
    return {"ok": True}


@router.post("/admin/sla-check")
def sla_check(user: CurrentUser = Owner, db: Session = Depends(get_db)):
    return {"overdue_alerts_created": run_sla_check(db)}


# ---------- Products / models ----------
@router.get("/products")
def list_products(user: CurrentUser = Staff, db: Session = Depends(get_db)):
    return {"items": [model_to_dict(p) for p in db.query(models.Product).all()]}


@router.post("/products")
def create_product(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    p = models.Product(code=body["code"], name=body["name"],
                       default_warranty_months=body.get("default_warranty_months", 24),
                       motor_warranty_months=body.get("motor_warranty_months"),
                       electrical_warranty_months=body.get("electrical_warranty_months"))
    db.add(p)
    db.commit()
    return model_to_dict(p)


@router.get("/products/{pid}")
def get_product(pid: int, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    p = db.query(models.Product).filter_by(id=pid).first()
    if not p:
        raise HTTPException(404, "Product not found")
    return model_to_dict(p)


@router.put("/products/{pid}")
def update_product(pid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    p = db.query(models.Product).filter_by(id=pid).first()
    if not p:
        raise HTTPException(404, "Product not found")
    for k in ("code", "name", "default_warranty_months", "motor_warranty_months",
              "electrical_warranty_months", "active"):
        if k in body:
            setattr(p, k, body[k])
    db.commit()
    return model_to_dict(p)


@router.get("/models")
def list_models(product_id: int | None = None, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    q = db.query(models.Model)
    if product_id:
        q = q.filter_by(product_id=product_id)
    return {"items": [model_to_dict(m) for m in q.all()]}


@router.post("/models")
def create_model(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    m = models.Model(**{k: body.get(k) for k in
                        ("product_id", "code", "name", "series", "size", "colour",
                         "warranty_months", "motor_warranty_months", "electrical_warranty_months", "active")
                        if k in body})
    db.add(m)
    db.commit()
    return model_to_dict(m)


@router.get("/models/{mid}")
def get_model(mid: int, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    m = db.query(models.Model).filter_by(id=mid).first()
    if not m:
        raise HTTPException(404, "Model not found")
    return model_to_dict(m)


@router.put("/models/{mid}")
def update_model(mid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    m = db.query(models.Model).filter_by(id=mid).first()
    if not m:
        raise HTTPException(404, "Model not found")
    for k in ("product_id", "code", "name", "series", "size", "colour",
              "warranty_months", "motor_warranty_months", "electrical_warranty_months", "active"):
        if k in body:
            setattr(m, k, body[k])
    db.commit()
    return model_to_dict(m)


# ---------- Serials ----------
class SerialGenerate(BaseModel):
    model_id: int
    series: str
    quantity: int
    mfg_date: str | None = None


@router.post("/serials/generate")
def generate_serials(body: SerialGenerate, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    if body.quantity < 1 or body.quantity > 10000:
        raise HTTPException(400, "quantity must be 1..10000")
    model = db.query(models.Model).filter_by(id=body.model_id).first()
    if not model:
        raise HTTPException(404, "Model not found")
    mfg = date.fromisoformat(body.mfg_date) if body.mfg_date else date.today()
    batch_no = next_batch_no(db)
    batch = models.SerialBatch(batch_no=batch_no, model_id=model.id, series=body.series,
                               mfg_date=mfg, quantity=body.quantity, created_by=user.name)
    db.add(batch)
    db.flush()
    serials = []
    for _ in range(body.quantity):
        no = next_serial(db, model, body.series, mfg)
        s = models.Serial(serial_no=no, model_id=model.id, series=body.series,
                          batch_id=batch.id, mfg_date=mfg, status="active")
        db.add(s)
        serials.append(no)
    db.commit()
    log_activity(db, user.name, user.role, f"Generated {body.quantity} serials batch {batch_no}",
                 related_type="serial_batch", related_id=batch.id)
    return {"batch_no": batch_no, "batch_id": batch.id, "serials": serials, "count": len(serials)}


@router.get("/serials/batches")
def list_batches(user: CurrentUser = Staff, db: Session = Depends(get_db)):
    out = []
    for b in db.query(models.SerialBatch).order_by(models.SerialBatch.id.desc()).all():
        total = db.query(models.Serial).filter_by(batch_id=b.id).count()
        out.append({**model_to_dict(b), "total": total,
                    "active": db.query(models.Serial).filter_by(batch_id=b.id, status="active").count(),
                    "registered": db.query(models.Serial).filter_by(batch_id=b.id, status="registered").count(),
                    "cancelled": db.query(models.Serial).filter_by(batch_id=b.id, status="cancelled").count()})
    return {"items": out}


@router.get("/serials")
def list_serials(batch_id: int | None = None, status: str | None = None,
                 model_id: int | None = None, page: int = 1, page_size: int = 20,
                 user: CurrentUser = Staff, db: Session = Depends(get_db)):
    q = db.query(models.Serial)
    if batch_id:
        q = q.filter_by(batch_id=batch_id)
    if status:
        q = q.filter_by(status=status)
    if model_id:
        q = q.filter_by(model_id=model_id)
    return paginate(q.order_by(models.Serial.id), page, page_size)


@router.post("/serials/{serial_no}/cancel")
def cancel_serial(serial_no: str, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    require_reason(body.get("reason"))
    s = db.query(models.Serial).filter_by(serial_no=serial_no).first()
    if not s:
        raise HTTPException(404, "Serial not found")
    if db.query(models.Warranty).filter_by(serial_id=s.id).first():
        raise HTTPException(409, "Cannot cancel: a warranty exists on this serial")
    if db.query(models.Complaint).filter_by(serial_id=s.id).first():
        raise HTTPException(409, "Cannot cancel: a complaint exists on this serial")
    s.status = "cancelled"
    s.cancel_reason = body["reason"]
    db.commit()
    log_activity(db, user.name, user.role, f"Serial {serial_no} cancelled",
                 related_type="serial", related_id=s.id, new_value=body["reason"])
    return model_to_dict(s)


@router.get("/serials/export")
def export_serials(batch_id: int | None = None, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    from fastapi.responses import StreamingResponse
    from ..services.exports import to_xlsx
    q = db.query(models.Serial)
    if batch_id:
        q = q.filter_by(batch_id=batch_id)
    rows = [[s.serial_no, s.series, s.status, str(s.mfg_date)] for s in q.all()]
    data = to_xlsx("Serials", ["serial_no", "series", "status", "mfg_date"], rows)
    return StreamingResponse(iter([data]),
                             media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition": "attachment; filename=serials.xlsx"})


# ---------- Users / centres / PIN mappings / dealers ----------
@router.get("/users")
def list_users(user: CurrentUser = Owner, db: Session = Depends(get_db)):
    return {"items": [{**model_to_dict(u), "password_hash": "***"} for u in db.query(models.StaffUser).all()]}


@router.post("/users")
def create_user(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    if db.query(models.StaffUser).filter_by(email=body["email"]).first():
        raise HTTPException(409, "Email already exists")
    if body.get("role") == "customer":
        raise HTTPException(400, "Dealer/customer have no login — no such role exists")
    u = models.StaffUser(name=body["name"], email=body["email"], mobile=body.get("mobile"),
                         password_hash=hash_password(body.get("password", "Demo@1234")),
                         role=body["role"], centre_id=body.get("centre_id"))
    db.add(u)
    db.commit()
    log_activity(db, user.name, user.role, f"User {u.email} created", related_type="staff_user", related_id=u.id)
    return model_to_dict(u)


@router.put("/users/{uid}")
def update_user(uid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    u = db.query(models.StaffUser).filter_by(id=uid).first()
    if not u:
        raise HTTPException(404, "User not found")
    for k in ("name", "email", "mobile", "role", "centre_id"):
        if k in body:
            setattr(u, k, body[k])
    db.commit()
    return model_to_dict(u)


@router.post("/users/{uid}/block")
def block_user(uid: int, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    u = db.query(models.StaffUser).filter_by(id=uid).first()
    if not u:
        raise HTTPException(404, "User not found")
    u.is_blocked = True
    db.commit()
    return {"ok": True}


@router.post("/users/{uid}/reactivate")
def reactivate_user(uid: int, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    u = db.query(models.StaffUser).filter_by(id=uid).first()
    if not u:
        raise HTTPException(404, "User not found")
    u.is_blocked = False
    db.commit()
    return {"ok": True}


@router.post("/users/{uid}/reset-password")
def reset_password(uid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    u = db.query(models.StaffUser).filter_by(id=uid).first()
    if not u:
        raise HTTPException(404, "User not found")
    u.password_hash = hash_password(body.get("new_password", "Demo@1234"))
    db.commit()
    log_activity(db, user.name, user.role, f"Password reset for {u.email}", related_type="staff_user", related_id=u.id)
    return {"ok": True}


@router.get("/centres")
def list_centres(user: CurrentUser = Staff, db: Session = Depends(get_db)):
    return {"items": [model_to_dict(c) for c in db.query(models.Centre).all()]}


@router.post("/centres")
def create_centre(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    c = models.Centre(**{k: body.get(k) for k in
                         ("name", "city", "district", "state", "pin_code", "address", "mobile", "email", "active")
                         if k in body})
    db.add(c)
    db.commit()
    return model_to_dict(c)


@router.put("/centres/{cid}")
def update_centre(cid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    c = db.query(models.Centre).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Centre not found")
    for k in ("name", "city", "district", "state", "pin_code", "address", "mobile", "email", "active"):
        if k in body:
            setattr(c, k, body[k])
    db.commit()
    return model_to_dict(c)


@router.get("/pin-mappings")
def list_pin_mappings(user: CurrentUser = Staff, db: Session = Depends(get_db)):
    return {"items": [model_to_dict(p) for p in db.query(models.PinMapping).all()]}


@router.post("/pin-mappings")
def create_pin_mapping(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    if db.query(models.PinMapping).filter_by(pin_code=body["pin_code"]).first():
        raise HTTPException(409, "PIN mapping already exists")
    p = models.PinMapping(pin_code=body["pin_code"], centre_id=body["centre_id"],
                          distance_band=body.get("distance_band", "local"))
    db.add(p)
    db.commit()
    return model_to_dict(p)


@router.put("/pin-mappings/{pid}")
def update_pin_mapping(pid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    p = db.query(models.PinMapping).filter_by(id=pid).first()
    if not p:
        raise HTTPException(404, "PIN mapping not found")
    for k in ("pin_code", "centre_id", "distance_band", "active"):
        if k in body:
            setattr(p, k, body[k])
    db.commit()
    return model_to_dict(p)


@router.delete("/pin-mappings/{pid}")
def delete_pin_mapping(pid: int, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    """Delete = deactivate mapping only; the row stays in history."""
    p = db.query(models.PinMapping).filter_by(id=pid).first()
    if not p:
        raise HTTPException(404, "PIN mapping not found")
    p.active = False
    db.commit()
    return {"ok": True, "deactivated": True}


@router.get("/dealers")
def list_dealers(user: CurrentUser = Staff, db: Session = Depends(get_db)):
    return {"items": [model_to_dict(d) for d in db.query(models.Dealer).all()]}


@router.post("/dealers")
def create_dealer(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    if db.query(models.Dealer).filter_by(name=body["name"], city=body.get("city")).first():
        raise HTTPException(409, "Dealer with this name + city already exists")
    d = models.Dealer(**{k: body.get(k) for k in
                         ("name", "mobile", "shop_name", "district", "city", "pin_code", "address")
                         if k in body})
    db.add(d)
    db.commit()
    return model_to_dict(d)


@router.put("/dealers/{did}")
def update_dealer(did: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    d = db.query(models.Dealer).filter_by(id=did).first()
    if not d:
        raise HTTPException(404, "Dealer not found")
    for k in ("name", "mobile", "shop_name", "district", "city", "pin_code", "address"):
        if k in body:
            setattr(d, k, body[k])
    db.commit()
    return model_to_dict(d)


# ---------- Warranties ----------
@router.get("/warranties")
def list_warranties(page: int = 1, page_size: int = 20, user: CurrentUser = Staff,
                    db: Session = Depends(get_db)):
    q = db.query(models.Warranty)
    if user.role == "centre_admin":
        # centre sees warranties whose complaints belong to it — approximate: all, scoped by centre complaints
        cids = [c.warranty_id for c in db.query(models.Complaint).filter_by(centre_id=user.centre_id).all() if c.warranty_id]
        q = q.filter(models.Warranty.id.in_(cids)) if cids else q.filter(False)
    return paginate(q.order_by(models.Warranty.id.desc()), page, page_size)


@router.get("/warranties/{wid}")
def get_warranty(wid: int, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    w = db.query(models.Warranty).filter_by(id=wid).first()
    if not w:
        raise HTTPException(404, "Warranty not found")
    d = model_to_dict(w)
    serial = db.query(models.Serial).filter_by(id=w.serial_id).first()
    d["serial_no"] = serial.serial_no if serial else None
    return d


@router.post("/warranties/{wid}/transfer")
def transfer_warranty(wid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    require_reason(body.get("reason"))
    w = db.query(models.Warranty).filter_by(id=wid).first()
    if not w:
        raise HTTPException(404, "Warranty not found")
    new_cust = db.query(models.Customer).filter_by(mobile=body.get("new_mobile")).first()
    if not new_cust:
        new_cust = models.Customer(name=body.get("new_name", "Customer"), mobile=body.get("new_mobile"))
        db.add(new_cust)
        db.flush()
    w.transferred_from_customer_id = w.customer_id
    w.customer_id = new_cust.id
    w.transfer_reason = body["reason"]
    w.transfer_date = date.today()
    # Status stays "active": the transfer_* columns on this same row are the
    # history (one active warranty per serial — UNIQUE serial_id).
    log_activity(db, user.name, user.role, f"Warranty {wid} transferred",
                 related_type="warranty", related_id=wid, new_value=body["reason"])
    return model_to_dict(w)


# ---------- Complaints (owner/staff view) ----------
def _complaint_query(db, user, status=None, centre_id=None, district=None,
                     product_id=None, search=None, date_from=None, date_to=None):
    q = db.query(models.Complaint)
    if user.role == "centre_admin":
        q = q.filter_by(centre_id=user.centre_id)
    elif user.role == "technician":
        q = q.filter_by(technician_id=user.id)
    if status:
        q = q.filter_by(status=status)
    if centre_id:
        assert_centre_access(user, centre_id)
        q = q.filter_by(centre_id=centre_id)
    if district:
        q = q.filter_by(district=district)
    if search:
        q = q.filter(models.Complaint.complaint_no.ilike(f"%{search}%"))
    if date_from:
        q = q.filter(models.Complaint.created_at >= datetime.fromisoformat(date_from))
    if date_to:
        q = q.filter(models.Complaint.created_at <= datetime.fromisoformat(date_to))
    if product_id:
        serial_ids = [s.id for s in db.query(models.Serial).filter_by(model_id=product_id).all()]
        q = q.filter(models.Complaint.serial_id.in_(serial_ids)) if serial_ids else q.filter(False)
    return q.order_by(models.Complaint.created_at.desc())


@router.get("/complaints")
def list_complaints(status: str | None = None, centre_id: int | None = None,
                    district: str | None = None, product_id: int | None = None,
                    search: str | None = None, date_from: str | None = None,
                    date_to: str | None = None, page: int = 1, page_size: int = 20,
                    user: CurrentUser = Staff, db: Session = Depends(get_db)):
    q = _complaint_query(db, user, status, centre_id, district, product_id, search, date_from, date_to)
    total = q.count()
    items = [complaint_to_dict(c, db) for c in q.offset((page - 1) * page_size).limit(page_size).all()]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/complaints/unassigned")
def unassigned_complaints(user: CurrentUser = Owner, db: Session = Depends(get_db)):
    rows = db.query(models.Complaint).filter_by(centre_id=None).filter(
        models.Complaint.status.in_(OPEN_STATUSES)).order_by(models.Complaint.created_at.desc()).all()
    return {"items": [complaint_to_dict(c, db) for c in rows], "total": len(rows)}


@router.get("/complaints/{cid}")
def get_complaint(cid: int, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    if user.role in ("centre_admin", "technician"):
        from ..deps import assert_complaint_access
        assert_complaint_access(user, c)
    return complaint_to_dict(c, db)


@router.post("/complaints/{cid}/assign-technician")
def assign_technician(cid: int, body: dict, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    if user.role == "centre_admin":
        assert_centre_access(user, c.centre_id)
    tech = db.query(models.StaffUser).filter_by(id=body.get("technician_id"), role="technician").first()
    if not tech:
        raise HTTPException(404, "Technician not found")
    if user.role == "centre_admin" and tech.centre_id != user.centre_id:
        raise HTTPException(403, "Technician belongs to another centre")
    c.technician_id = tech.id
    c.status = "technician_assigned"
    db.add(models.ComplaintEvent(complaint_id=c.id, step="Technician Assigned",
                                 note=f"Assigned to {tech.name}", actor_name=user.name))
    db.commit()
    notify_customer(db, c, "Technician Assigned", f"Technician {tech.name} assigned to {c.complaint_no}.")
    return complaint_to_dict(c, db)


@router.post("/complaints/{cid}/reassign")
def reassign_complaint(cid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    require_reason(body.get("reason"))
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    old = c.centre_id
    c.centre_id = body.get("centre_id")
    # SLA timer NOT reset — sla_deadline untouched.
    db.add(models.ComplaintEvent(complaint_id=c.id, step="Centre Assigned",
                                 note=f"Reassigned (reason: {body['reason']})", actor_name=user.name))
    db.commit()
    log_activity(db, user.name, user.role, f"Complaint {c.complaint_no} reassigned",
                 related_type="complaint", related_id=c.id, old_value=str(old), new_value=str(c.centre_id))
    return complaint_to_dict(c, db)


@router.post("/complaints/{cid}/reopen")
def reopen_complaint(cid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    require_reason(body.get("reason"))
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    c.status = "reopened"
    c.reopen_reason = body["reason"]
    c.closed_at = None
    db.add(models.ComplaintEvent(complaint_id=c.id, step="Reopened", note=body["reason"], actor_name=user.name))
    db.commit()
    notify_customer(db, c, "Reopened", f"Your complaint {c.complaint_no} has been reopened.")
    return complaint_to_dict(c, db)


@router.post("/complaints/{cid}/cancel")
def cancel_complaint(cid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    require_reason(body.get("reason"))
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    c.status = "cancelled"
    c.cancel_reason = body["reason"]
    db.add(models.ComplaintEvent(complaint_id=c.id, step="Cancelled", note=body["reason"], actor_name=user.name))
    db.commit()
    return complaint_to_dict(c, db)


@router.post("/complaints/{cid}/delay-reason")
def delay_reason(cid: int, body: dict, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    require_reason(body.get("reason"))
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    if user.role == "centre_admin":
        assert_centre_access(user, c.centre_id)
    c.delay_reason = body["reason"]
    db.commit()
    return complaint_to_dict(c, db)


# ---------- Happy Code (shared verify / owner reset & override) ----------
@router.post("/complaints/{cid}/happy-code/verify")
def happy_code_verify(cid: int, body: dict, user: CurrentUser = Depends(require_role("owner", "centre_admin", "technician")),
                      db: Session = Depends(get_db)):
    from ..complaint_logic import verify_happy_code_and_close
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    if user.role in ("centre_admin", "technician"):
        from ..deps import assert_complaint_access
        assert_complaint_access(user, c)
    complaint, payment = verify_happy_code_and_close(db, c, str(body.get("code", "")), user.name, user.role)
    return {"complaint": complaint_to_dict(complaint, db),
            "payment": model_to_dict(payment) if payment else None}


@router.post("/complaints/{cid}/happy-code/reset")
def happy_code_reset(cid: int, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    hc.generate_for(c, db)
    log_activity(db, user.name, user.role, f"Happy Code reset for {c.complaint_no}",
                 related_type="complaint", related_id=c.id)
    return {"ok": True, "message": "Happy Code reset — new code sent to customer (demo: see portal)"}


@router.post("/complaints/{cid}/happy-code/override")
def happy_code_override(cid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    require_reason(body.get("reason"))
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    c.status = "closed"
    c.closed_at = datetime.utcnow()
    db.add(models.ComplaintEvent(complaint_id=c.id, step="Closed",
                                 note=f"Owner emergency override: {body['reason']}", actor_name=user.name))
    db.commit()
    payment = create_payment_on_closure(db, c)
    log_activity(db, user.name, user.role, f"Happy Code override — complaint {c.complaint_no} closed",
                 related_type="complaint", related_id=c.id, new_value=body["reason"])
    return {"complaint": complaint_to_dict(c, db), "payment": model_to_dict(payment) if payment else None}


# ---------- Replacements ----------
@router.get("/replacements")
def list_replacements(status: str | None = None, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    q = db.query(models.Replacement)
    if user.role == "centre_admin":
        cids = [c.id for c in db.query(models.Complaint).filter_by(centre_id=user.centre_id).all()]
        q = q.filter(models.Replacement.complaint_id.in_(cids)) if cids else q.filter(False)
    if status:
        q = q.filter_by(status=status)
    return {"items": [model_to_dict(r) for r in q.order_by(models.Replacement.id.desc()).all()]}


@router.post("/replacements/{rid}/approve")
def approve_replacement(rid: int, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    r = db.query(models.Replacement).filter_by(id=rid).first()
    if not r:
        raise HTTPException(404, "Replacement not found")
    if r.status != "requested":
        raise HTTPException(409, f"Replacement already {r.status}")
    complaint = db.query(models.Complaint).filter_by(id=r.complaint_id).first()
    old_serial = db.query(models.Serial).filter_by(id=r.old_serial_id).first()
    old_warranty = db.query(models.Warranty).filter_by(serial_id=old_serial.id).first()
    model = db.query(models.Model).filter_by(id=old_serial.model_id).first()
    batch = models.SerialBatch(batch_no="REPLACEMENT-" + next_batch_no(db), model_id=model.id,
                               series=old_serial.series, mfg_date=date.today(), quantity=1,
                               created_by=user.name)
    db.add(batch)
    db.flush()
    new_no = next_serial(db, model, old_serial.series, date.today())
    new_serial = models.Serial(serial_no=new_no, model_id=model.id, series=old_serial.series,
                               batch_id=batch.id, mfg_date=date.today(), status="registered")
    db.add(new_serial)
    db.flush()
    if old_warranty:
        new_w = models.Warranty(serial_id=new_serial.id, customer_id=old_warranty.customer_id,
                                dealer_id=old_warranty.dealer_id, purchase_date=old_warranty.purchase_date,
                                expiry_date=old_warranty.expiry_date,
                                motor_expiry_date=old_warranty.motor_expiry_date,
                                electrical_expiry_date=old_warranty.electrical_expiry_date,
                                photo_product_url=old_warranty.photo_product_url,
                                photo_serial_url=old_warranty.photo_serial_url,
                                photo_card_url=old_warranty.photo_card_url, status="active")
        db.add(new_w)
    r.new_serial_id = new_serial.id
    r.status = "issued"
    r.decided_by = user.name
    db.commit()
    log_activity(db, user.name, user.role, f"Replacement {rid} approved — new serial {new_no}",
                 related_type="replacement", related_id=rid)
    return {"replacement": model_to_dict(r), "new_serial_no": new_no}


@router.post("/replacements/{rid}/reject")
def reject_replacement(rid: int, body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    r = db.query(models.Replacement).filter_by(id=rid).first()
    if not r:
        raise HTTPException(404, "Replacement not found")
    r.status = "rejected"
    r.decided_by = user.name
    db.commit()
    log_activity(db, user.name, user.role, f"Replacement {rid} rejected",
                 related_type="replacement", related_id=rid, new_value=body.get("reason", ""))
    return model_to_dict(r)


# ---------- Activity log / settings / notifications ----------
@router.get("/activity-log")
def activity_log(page: int = 1, page_size: int = 20, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    return paginate(db.query(models.ActivityLog).order_by(models.ActivityLog.id.desc()), page, page_size)


@router.get("/settings")
def get_settings(user: CurrentUser = Owner, db: Session = Depends(get_db)):
    return {r.key: r.value for r in db.query(models.Setting).all()}


@router.put("/settings")
def update_settings(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    for k, v in body.items():
        row = db.query(models.Setting).filter_by(key=k).first()
        if row:
            row.value = str(v)
            row.updated_by = user.name
        else:
            db.add(models.Setting(key=k, value=str(v), updated_by=user.name))
    db.commit()
    return {"ok": True}


@router.get("/notifications")
def list_notifications(page: int = 1, page_size: int = 20, user: CurrentUser = Staff,
                       db: Session = Depends(get_db)):
    return paginate(db.query(models.Notification).order_by(models.Notification.id.desc()), page, page_size)


@router.get("/notifications/log")
def notifications_log(page: int = 1, page_size: int = 20, user: CurrentUser = Staff,
                      db: Session = Depends(get_db)):
    return paginate(db.query(models.Notification).order_by(models.Notification.id.desc()), page, page_size)
