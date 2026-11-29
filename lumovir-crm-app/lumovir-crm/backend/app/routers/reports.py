"""Reports (12) + centre rating. Excel/PDF export is owner-only —
centres/technicians cannot export bulk customer data (403)."""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import func
from sqlalchemy.orm import Session
from .. import models
from ..database import get_db
from ..deps import CurrentUser, require_role
from ..services.exports import to_xlsx, to_pdf
from ..services.rating import centre_rating
from ..utils import model_to_dict

router = APIRouter(prefix="/api/v1/reports", tags=["reports"])
Staff = Depends(require_role("owner", "centre_admin", "technician", "customer_care"))

REPORT_NAMES = ["warranty_registrations", "complaints", "pending_closed", "district_wise",
                "centre_performance", "replacement_requests", "warehouse_stock", "centre_stock",
                "centre_payments", "customer_feedback", "dealer_wise", "technician_activity"]


def _rows(db, name, centre_id=None, district=None, product_id=None, date_from=None, date_to=None):
    """Returns (headers, rows) for a report name."""
    if name == "warranty_registrations":
        q = db.query(models.Warranty)
        return (["id", "serial_id", "customer_id", "purchase_date", "expiry_date", "status"],
                [[w.id, w.serial_id, w.customer_id, str(w.purchase_date), str(w.expiry_date), w.status] for w in q.all()])
    if name == "complaints":
        q = db.query(models.Complaint)
        if centre_id:
            q = q.filter_by(centre_id=centre_id)
        if district:
            q = q.filter_by(district=district)
        return (["complaint_no", "status", "centre_id", "district", "pin_code", "created_at"],
                [[c.complaint_no, c.status, c.centre_id, c.district, c.pin_code, str(c.created_at)] for c in q.all()])
    if name == "pending_closed":
        rows = db.query(models.Complaint.status, func.count()).group_by(models.Complaint.status).all()
        return (["status", "count"], [[s, n] for s, n in rows])
    if name == "district_wise":
        rows = db.query(models.Complaint.district, func.count()).group_by(models.Complaint.district).all()
        return (["district", "count"], [[d or "Unknown", n] for d, n in rows])
    if name == "centre_performance":
        out = []
        for c in db.query(models.Centre).all():
            total = db.query(models.Complaint).filter_by(centre_id=c.id).count()
            closed = db.query(models.Complaint).filter_by(centre_id=c.id, status="closed").count()
            out.append([c.id, c.name, total, closed])
        return (["centre_id", "centre", "total", "closed"], out)
    if name == "replacement_requests":
        return (["id", "complaint_id", "status", "decided_by"],
                [[r.id, r.complaint_id, r.status, r.decided_by or ""] for r in db.query(models.Replacement).all()])
    if name == "warehouse_stock":
        return (["part_id", "good_qty", "defective_qty"],
                [[s.part_id, s.good_qty, s.defective_qty] for s in db.query(models.WarehouseStock).all()])
    if name == "centre_stock":
        q = db.query(models.CentreStock)
        if centre_id:
            q = q.filter_by(centre_id=centre_id)
        return (["centre_id", "part_id", "good_qty", "defective_qty"],
                [[s.centre_id, s.part_id, s.good_qty, s.defective_qty] for s in q.all()])
    if name == "centre_payments":
        q = db.query(models.Payment)
        if centre_id:
            q = q.filter_by(centre_id=centre_id)
        return (["id", "complaint_id", "centre_id", "amount", "status", "mode"],
                [[p.id, p.complaint_id, p.centre_id, p.amount, p.status, p.mode or ""] for p in q.all()])
    if name == "customer_feedback":
        return (["id", "complaint_id", "centre_id", "stars", "source"],
                [[f.id, f.complaint_id, f.centre_id, f.stars, f.source] for f in db.query(models.Feedback).all()])
    if name == "dealer_wise":
        out = []
        for d in db.query(models.Dealer).all():
            w = db.query(models.Warranty).filter_by(dealer_id=d.id).count()
            out.append([d.id, d.name, d.city, w])
        return (["dealer_id", "dealer", "city", "warranties"], out)
    if name == "technician_activity":
        out = []
        for t in db.query(models.StaffUser).filter_by(role="technician").all():
            total = db.query(models.Complaint).filter_by(technician_id=t.id).count()
            closed = db.query(models.Complaint).filter_by(technician_id=t.id, status="closed").count()
            out.append([t.id, t.name, total, closed])
        return (["technician_id", "technician", "assigned", "closed"], out)
    raise HTTPException(404, f"Unknown report: {name}")


@router.get("/centre-rating")
def get_centre_rating(centre_id: int, month: str | None = None,
                      user: CurrentUser = Staff, db: Session = Depends(get_db)):
    if user.role == "centre_admin" and user.centre_id != centre_id:
        raise HTTPException(403, "Cross-centre access is not allowed")
    month = month or datetime.utcnow().strftime("%Y-%m")
    return centre_rating(db, centre_id, month)


@router.get("/{name}")
def get_report(name: str, format: str = "json", centre_id: int | None = None,
               district: str | None = None, product_id: int | None = None,
               date_from: str | None = None, date_to: str | None = None,
               user: CurrentUser = Staff, db: Session = Depends(get_db)):
    if name not in REPORT_NAMES:
        raise HTTPException(404, f"Unknown report: {name}")
    if format in ("xlsx", "pdf") and user.role != "owner":
        raise HTTPException(403, "Only the owner can export bulk reports (customer data protection)")
    headers, rows = _rows(db, name, centre_id, district, product_id, date_from, date_to)
    if format == "xlsx":
        data = to_xlsx(name, headers, rows)
        return StreamingResponse(iter([data]),
                                 media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                 headers={"Content-Disposition": f"attachment; filename={name}.xlsx"})
    if format == "pdf":
        data = to_pdf(name.replace("_", " ").title(), headers, rows)
        return StreamingResponse(iter([data]), media_type="application/pdf",
                                 headers={"Content-Disposition": f"attachment; filename={name}.pdf"})
    return {"report": name, "headers": headers,
            "items": [dict(zip(headers, r)) for r in rows], "total": len(rows)}
