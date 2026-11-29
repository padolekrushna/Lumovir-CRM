"""Centre admin endpoints."""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from .. import models
from ..auth import hash_password
from ..complaint_logic import submit_service_report, OPEN_STATUSES
from ..database import get_db
from ..deps import CurrentUser, require_role, assert_centre_access, assert_complaint_access
from ..services.stock_logic import get_centre_stock, get_warehouse_stock, use_part_on_job
from ..utils import model_to_dict, paginate, log_activity, complaint_to_dict, next_challan_no

router = APIRouter(prefix="/api/v1/centre", tags=["centre"])
Centre = Depends(require_role("centre_admin"))


def _centre(user):
    if not user.centre_id:
        raise HTTPException(400, "Centre admin has no centre assigned")
    return user.centre_id


class ServiceReportIn(BaseModel):
    problem_found: str
    work_done: str
    remarks: str | None = None
    completion_datetime: str | None = None
    parts: list[dict] | None = None


@router.get("/dashboard")
def centre_dashboard(user: CurrentUser = Centre, db: Session = Depends(get_db)):
    cid = _centre(user)
    q = db.query(models.Complaint).filter_by(centre_id=cid)
    return {
        "centre_id": cid,
        "pending_complaints": q.filter(models.Complaint.status.in_(OPEN_STATUSES)).count(),
        "closed_complaints": q.filter_by(status="closed").count(),
        "technicians": db.query(models.StaffUser).filter_by(centre_id=cid, role="technician").count(),
        "pending_payments": db.query(models.Payment).filter_by(centre_id=cid, status="pending").count(),
        "pending_stock_requests": db.query(models.StockRequest).filter_by(centre_id=cid, status="requested").count(),
    }


@router.get("/complaints")
def centre_complaints(status: str | None = None, page: int = 1, page_size: int = 20,
                      user: CurrentUser = Centre, db: Session = Depends(get_db)):
    q = db.query(models.Complaint).filter_by(centre_id=_centre(user))
    if status:
        q = q.filter_by(status=status)
    total = q.count()
    items = [complaint_to_dict(c, db) for c in q.order_by(models.Complaint.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/technicians")
def list_technicians(user: CurrentUser = Centre, db: Session = Depends(get_db)):
    rows = db.query(models.StaffUser).filter_by(centre_id=_centre(user), role="technician").all()
    return {"items": [{**model_to_dict(u), "password_hash": "***"} for u in rows]}


@router.post("/technicians")
def create_technician(body: dict, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    if db.query(models.StaffUser).filter_by(email=body["email"]).first():
        raise HTTPException(409, "Email already exists")
    u = models.StaffUser(name=body["name"], email=body["email"], mobile=body.get("mobile"),
                         password_hash=hash_password(body.get("password", "Demo@1234")),
                         role="technician", centre_id=_centre(user))
    db.add(u)
    db.commit()
    return model_to_dict(u)


@router.put("/technicians/{tid}")
def update_technician(tid: int, body: dict, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    u = db.query(models.StaffUser).filter_by(id=tid, role="technician").first()
    if not u or u.centre_id != _centre(user):
        raise HTTPException(404, "Technician not found")
    for k in ("name", "email", "mobile"):
        if k in body:
            setattr(u, k, body[k])
    db.commit()
    return model_to_dict(u)


@router.post("/technicians/{tid}/deactivate")
def deactivate_technician(tid: int, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    u = db.query(models.StaffUser).filter_by(id=tid, role="technician").first()
    if not u or u.centre_id != _centre(user):
        raise HTTPException(404, "Technician not found")
    u.is_blocked = True
    db.commit()
    return {"ok": True}


@router.post("/complaints/{cid}/assign-technician")
def centre_assign(cid: int, body: dict, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    assert_centre_access(user, c.centre_id)
    tech = db.query(models.StaffUser).filter_by(id=body.get("technician_id"), role="technician").first()
    if not tech or tech.centre_id != _centre(user):
        raise HTTPException(404, "Technician not found in this centre")
    c.technician_id = tech.id
    c.status = "technician_assigned"
    db.add(models.ComplaintEvent(complaint_id=c.id, step="Technician Assigned",
                                 note=f"Assigned to {tech.name}", actor_name=user.name))
    db.commit()
    return complaint_to_dict(c, db)


def _get_centre_complaint(cid, user, db):
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    assert_centre_access(user, c.centre_id)
    return c


@router.post("/complaints/{cid}/service-report")
def centre_service_report(cid: int, body: ServiceReportIn, user: CurrentUser = Centre,
                          db: Session = Depends(get_db)):
    c = _get_centre_complaint(cid, user, db)
    comp, code = submit_service_report(
        db, c, problem_found=body.problem_found, work_done=body.work_done,
        remarks=body.remarks,
        completion_datetime=datetime.fromisoformat(body.completion_datetime) if body.completion_datetime else None,
        entered_by=user.name, entered_by_role="centre_admin", parts=body.parts)
    return {"complaint": complaint_to_dict(comp, db), "happy_code_generated": True,
            "note": "Happy Code is sent to the customer only — never shown to centre/technician"}


@router.post("/complaints/{cid}/use-parts")
def centre_use_parts(cid: int, body: dict, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    c = _get_centre_complaint(cid, user, db)
    use_part_on_job(db, c, body.get("part_id"), body.get("qty", 1), user.name)
    db.commit()
    return {"ok": True}


@router.post("/stock/request")
def stock_request(body: dict, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    part = db.query(models.Part).filter_by(id=body.get("part_id")).first()
    if not part:
        raise HTTPException(404, "Part not found")
    r = models.StockRequest(centre_id=_centre(user), part_id=part.id, qty=body.get("qty", 1),
                            status="requested", created_by=user.name)
    db.add(r)
    db.commit()
    return model_to_dict(r)


@router.post("/stock/return")
def stock_return(body: dict, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    """Return challan: centre Good/Defective stock reduced now; warehouse
    confirms on receipt (POST /stock/challans/{id}/confirm)."""
    cid = _centre(user)
    part_id, qty_good, qty_def = body.get("part_id"), body.get("qty_good", 0), body.get("qty_defective", 0)
    stock = get_centre_stock(db, cid, part_id)
    if stock.good_qty < qty_good or stock.defective_qty < qty_def:
        raise HTTPException(400, "Insufficient centre stock for return")
    stock.good_qty -= qty_good
    stock.defective_qty -= qty_def
    ch = models.Challan(challan_no=next_challan_no(db), type="return", centre_id=cid,
                        part_id=part_id, qty_good=qty_good, qty_defective=qty_def,
                        status="created", created_by=user.name)
    db.add(ch)
    db.commit()
    return model_to_dict(ch)


@router.post("/replacements")
def submit_replacement(body: dict, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    c = _get_centre_complaint(body.get("complaint_id"), user, db)
    old_serial = db.query(models.Serial).filter_by(serial_no=body.get("old_serial_no")).first()
    if not old_serial:
        raise HTTPException(404, "Old serial not found")
    r = models.Replacement(complaint_id=c.id, old_serial_id=old_serial.id,
                           reason=body.get("reason"), photos=body.get("photos"),
                           inspection=body.get("inspection"), status="requested")
    db.add(r)
    db.commit()
    db.add(models.Alert(type="replacement_pending",
                        title=f"Replacement requested for {c.complaint_no}",
                        related_type="replacement", related_id=r.id))
    db.commit()
    return model_to_dict(r)


@router.get("/payments")
def centre_payments(user: CurrentUser = Centre, db: Session = Depends(get_db)):
    rows = db.query(models.Payment).filter_by(centre_id=_centre(user)).order_by(models.Payment.id.desc()).all()
    return {"items": [model_to_dict(p) for p in rows], "total": len(rows)}


@router.get("/statement")
def centre_statement(month: str, user: CurrentUser = Centre, db: Session = Depends(get_db)):
    from fastapi.responses import StreamingResponse
    from ..services.certificates import simple_table_pdf
    cid = _centre(user)
    rows = db.query(models.Payment).filter_by(centre_id=cid).all()
    pdf = simple_table_pdf(f"LUMOVIR Payment Statement — {month}",
                           ["complaint_id", "amount", "status", "mode", "reference"],
                           [[p.complaint_id, p.amount, p.status, p.mode or "", p.reference_id or ""] for p in rows])
    return StreamingResponse(iter([pdf]), media_type="application/pdf",
                             headers={"Content-Disposition": f"attachment; filename=statement-{month}.pdf"})
